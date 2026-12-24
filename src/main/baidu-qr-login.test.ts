import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startBaiduQrLogin } from './baidu-qr-login'

const page = vi.hoisted(() => ({
  session: {
    cookies: { get: vi.fn() }, fetch: vi.fn(), clearData: vi.fn().mockResolvedValue(undefined),
    setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn(),
  },
  setWindowOpenHandler: vi.fn(), on: vi.fn(), loadURL: vi.fn(), executeJavaScript: vi.fn(),
  isLoadingMainFrame: () => false, isDestroyed: () => false, close: vi.fn(), getUserAgent: () => 'test-agent',
}))
vi.mock('electron', () => ({
  WebContentsView: class { webContents = page; setBounds() {} },
}))

const src = 'https://passport.baidu.com/v2/api/qrcode?sign=fixture'
const loginCookie = { name: 'BDUSS', value: 'test-session' }
let controller: AbortController
beforeEach(() => {
  vi.clearAllMocks()
  controller = new AbortController()
  page.executeJavaScript.mockReset().mockResolvedValue(src)
  page.session.cookies.get.mockReset().mockResolvedValue([])
  page.session.fetch.mockReset().mockResolvedValueOnce(new Response('image', { headers: { 'Content-Type': 'image/png' } }))
})
afterEach(() => controller.abort())

describe('百度网盘网页登录扫码', () => {
  it('loads the official QR without keys, waits and verifies the session before saving', async () => {
    const login = await startBaiduQrLogin(controller.signal)
    expect(page.loadURL).toHaveBeenCalledWith('https://pan.baidu.com/')
    expect(page.session.fetch).toHaveBeenCalledWith(src, expect.objectContaining({ redirect: 'error' }))
    expect(login.qrCode).toMatch(/^data:image\/png;base64,/)
    expect(await login.poll()).toBe('pending')
    expect(page.session.fetch).toHaveBeenCalledOnce()
    page.session.cookies.get.mockResolvedValueOnce([loginCookie]).mockResolvedValue([{ ...loginCookie, value: 'rotated' }])
    page.session.fetch.mockResolvedValueOnce(Response.json({ errno: 0, netdisk_name: '百度测试' }))
    expect(await login.poll()).toEqual({
      platform: 'baidu', nickname: '百度测试', userAgent: 'test-agent',
      loginType: 'cookie', credential: { cookies: 'BDUSS=rotated' },
    })
    expect(page.session.fetch).toHaveBeenLastCalledWith('https://pan.baidu.com/rest/2.0/xpan/nas?method=uinfo',
      expect.objectContaining({ credentials: 'include', redirect: 'error' }))
    expect(page.session.cookies.get).toHaveBeenLastCalledWith({ url: 'https://pan.baidu.com/' })
    controller.abort()
    expect(page.close).toHaveBeenCalledOnce()
    expect(page.session.clearData).toHaveBeenCalledOnce()
  })

  it.each(['https://example.org/?sign=fixture', 'https://passport.baidu.com/v2/api/qrcode?x=1', ''])('rejects an invalid QR source %s', async url => {
    page.executeJavaScript.mockResolvedValueOnce(url)
    await expect(startBaiduQrLogin(controller.signal)).rejects.toThrow('未找到')
    expect(page.session.fetch).not.toHaveBeenCalled()
    expect(page.close).toHaveBeenCalledOnce()
  })

  it.each([['denied', 'denied'], ['expired', 'expired'], [src + '2', 'expired']])('invalidates the displayed code on %s', async (state, status) => {
    const login = await startBaiduQrLogin(controller.signal)
    page.executeJavaScript.mockResolvedValueOnce(state)
    expect(await login.poll()).toMatchObject({ status })
  })

  it.each([{ errno: -6, baidu_name: '旧账号' }, { errno: 0 }, {}])('requires a verified netdisk identity %j', async result => {
    const login = await startBaiduQrLogin(controller.signal)
    page.session.cookies.get.mockResolvedValue([loginCookie])
    page.session.fetch.mockResolvedValueOnce(Response.json(result))
    await expect(login.poll()).rejects.toThrow('未能验证')
  })
})
