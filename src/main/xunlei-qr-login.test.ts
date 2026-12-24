import { afterEach, describe, expect, it, vi } from 'vitest'
import { startXunleiQrLogin, refreshXunleiQrToken, XUNLEI_QR_CLIENT, LEGACY_XUNLEI_QR_CLIENT } from './xunlei-qr-login'

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
afterEach(() => vi.unstubAllGlobals())

const grant = () => Response.json({
  device_code: 'device', expires_in: 120, interval: 2,
  verification_uri_complete: 'https://i.xunlei.com/center/account/personal/qrcode-login/?client_id=' + LEGACY_XUNLEI_QR_CLIENT + '&user_code=test',
})

describe('Xunlei QR login', () => {
  it('handles delays, exchanges SSO token for web pan token via PKCE and retains web client for refresh', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(grant())
      .mockResolvedValueOnce(Response.json({ error: 'authorization_pending' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ error: 'slow_down' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ access_token: 'sso-access', refresh_token: 'sso-refresh', expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json({ code: 'pkce-auth-code' }))
      .mockResolvedValueOnce(Response.json({ access_token: 'pan-access', refresh_token: 'pan-refresh', expires_in: 7200 }))
      .mockResolvedValueOnce(Response.json({ id: 'user-id', name: '迅雷测试' }))
      .mockResolvedValueOnce(Response.json({ access_token: 'next', refresh_token: 'rotated', expires_in: 7200 }))
    vi.stubGlobal('fetch', request)

    const login = await startXunleiQrLogin(new AbortController().signal)
    expect(login.qrCode).toMatch(/^data:image\/png;base64,/)
    expect(await login.poll()).toBe('pending')
    expect(await login.poll()).toBe('slow_down')
    const result = await login.poll()
    if (typeof result === 'string' || 'status' in result) throw new Error('Expected an account')
    expect(result).toMatchObject({
      platform: 'xunlei', nickname: '迅雷测试', loginType: 'oauth',
      credential: { clientId: XUNLEI_QR_CLIENT, accessToken: 'pan-access', refreshToken: 'pan-refresh', userId: 'user-id' },
    })

    // 确认 /v1/user/authorize 与 authorization_code 换票参数正确
    expect(String(request.mock.calls[4][0])).toContain('/v1/user/authorize')
    expect(JSON.parse(String(request.mock.calls[4][1]?.body))).toMatchObject({
      client_id: XUNLEI_QR_CLIENT, response_type: 'code', code_challenge_method: 'S256',
    })
    expect(JSON.parse(String(request.mock.calls[5][1]?.body))).toMatchObject({
      client_id: XUNLEI_QR_CLIENT, grant_type: 'authorization_code', code: 'pkce-auth-code',
    })

    // 确认刷新沿用 XUNLEI_QR_CLIENT
    expect(await refreshXunleiQrToken(result.credential)).toMatchObject({ accessToken: 'next', refreshToken: 'rotated' })
    expect(JSON.parse(String(request.mock.calls[7][1]?.body))).toMatchObject({ client_id: XUNLEI_QR_CLIENT, grant_type: 'refresh_token' })
  })

  it('does not accept a QR URL from an unrelated site', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ device_code: 'code', verification_uri_complete: 'https://example.test/' })))
    await expect(startXunleiQrLogin(new AbortController().signal)).rejects.toThrow('授权地址无效')
  })

  it('rejects a token when the user profile cannot be verified', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(grant())
      .mockResolvedValueOnce(Response.json({ access_token: 'sso-access' }))
      .mockResolvedValueOnce(Response.json({ code: 'pkce-code' }))
      .mockResolvedValueOnce(Response.json({ access_token: 'pan-access' }))
      .mockResolvedValueOnce(Response.json({ error: 'invalid' }, { status: 401 })))
    const login = await startXunleiQrLogin(new AbortController().signal)
    await expect(login.poll()).rejects.toThrow('验证失败')
  })
})
