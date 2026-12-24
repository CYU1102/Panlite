import { afterEach, describe, expect, it, vi } from 'vitest'
import { startCloudQrLogin } from './cloud-qr-login'

afterEach(() => vi.unstubAllGlobals())

const json = (value: unknown, cookie = '', status = 200) =>
  Response.json(value, { status, headers: cookie ? { 'Set-Cookie': cookie } : {} })
const token = () => json({ status: 2000000, data: { members: { token: 'fixture' } } })
const ticket = () => json({ status: 2000000, data: { members: { service_ticket: 'ticket' } } })
const account = () => json({ success: true, data: { nickname: '测试账号' } },
  'ctoken=abc; Expires=Wed, 12 Apr 2034 10:00:00 GMT, __pus=two==; Path=/')

describe.each(['quark', 'uc'] as const)('%s QR login', platform => {
  it('polls until confirmed and preserves updated drive cookies', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(token()).mockResolvedValueOnce(json({ status: 50004001 }))
      .mockResolvedValueOnce(ticket()).mockResolvedValueOnce(account())
      .mockResolvedValueOnce(json({ code: 0, status: 200 }, 'ctoken=rotated; Path=/, __puus=three; Path=/'))
    vi.stubGlobal('fetch', request)
    const login = await startCloudQrLogin(platform, new AbortController().signal)
    expect(login.qrCode).toMatch(/^data:image\/png;base64,/)
    expect(await login.poll()).toBe('pending')
    expect(await login.poll()).toMatchObject({
      platform, loginType: 'cookie', nickname: '测试账号',
      credential: { cookies: 'ctoken=rotated; __pus=two==; __puus=three' },
    })
    const [url, options] = request.mock.calls[1]
    expect(String(options?.body || url)).toContain('token=fixture')
    expect(new URL(String(url)).hostname).toBe(platform === 'quark' ? 'uop.quark.cn' : 'api.open.uc.cn')
    expect(request.mock.calls[4][1]?.headers).toMatchObject({ Cookie: 'ctoken=abc; __pus=two==' })
  })

  it.each([401, 200])('rejects a guest response even with an account cookie (HTTP %i)', async status => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(token()).mockResolvedValueOnce(ticket())
      .mockResolvedValueOnce(account()).mockResolvedValueOnce(json({ code: 31001 }, '', status)))
    const login = await startCloudQrLogin(platform, new AbortController().signal)
    await expect(login.poll()).rejects.toThrow('登录验证')
  })

  it('stops when the provider expires the QR code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(token()).mockResolvedValueOnce(json({ status: 50004002 })))
    const login = await startCloudQrLogin(platform, new AbortController().signal)
    expect(await login.poll()).toMatchObject({ status: 'expired' })
  })
})
