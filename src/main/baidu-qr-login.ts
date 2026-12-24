import { randomUUID } from 'node:crypto'
import { WebContentsView, type WebContents } from 'electron'
import { QrError, type QrChallenge } from './qr-login'

const home = 'https://pan.baidu.com/'
const imageUrl = 'https://passport.baidu.com/v2/api/qrcode'

// 扫码和手动网页登录共用同一项网盘验证，只保存对网盘站点有效的 Cookie。
export async function readBaiduWebLogin(page: WebContents, signal?: AbortSignal) {
  const ses = page.session
  const auth = { url: home, name: 'BDUSS' }
  if (!(await ses.cookies.get(auth)).some(c => c.value)) return null
  const response = await ses.fetch(home + 'rest/2.0/xpan/nas?method=uinfo', {
    credentials: 'include', redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]),
  })
  if (!response.ok) throw new QrError('百度网盘验证失败，请重试')
  const info = await response.json() as { errno?: number; netdisk_name?: string; baidu_name?: string; uk?: number | string }
  const nickname = info.netdisk_name?.trim() || info.baidu_name?.trim()
  if ((info.errno != null && info.errno !== 0) || (!nickname && !Number(info.uk))) {
    throw new QrError('未能验证百度网盘账号，请重新登录')
  }
  const cookies = await ses.cookies.get({ url: home })
  if (!cookies.some(c => c.name === 'BDUSS' && c.value)) return null
  return {
    nickname: nickname || '百度用户', userAgent: page.getUserAgent(),
    cookies: cookies.map(c => c.name + '=' + c.value).join('; '),
  }
}

// 官网负责生成二维码、等待手机确认并建立会话。登录页不挂载到窗口，也不加载应用的 preload。
export async function startBaiduQrLogin(signal: AbortSignal): Promise<QrChallenge> {
  signal.throwIfAborted()
  const view = new WebContentsView({ webPreferences: {
    partition: 'baidu-qr-' + randomUUID(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
  } })
  const page = view.webContents
  const ses = page.session
  const close = () => {
    signal.removeEventListener('abort', close)
    if (!view.webContents.isDestroyed()) page.close({ waitForBeforeUnload: false })
    void ses.clearData().catch(() => {})
  }
  signal.addEventListener('abort', close, { once: true })
  view.setBounds({ x: 0, y: 0, width: 600, height: 800 })
  page.setWindowOpenHandler(() => ({ action: 'deny' }))
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  const guard = (event: Electron.Event, url: string) => {
    if (!url.startsWith(home) && !url.startsWith('https://passport.baidu.com/')) event.preventDefault()
  }
  page.on('will-navigate', guard)
  page.on('will-redirect', guard)

  const timeout = AbortSignal.timeout(20_000)
  timeout.addEventListener('abort', close, { once: true })
  try {
    await page.loadURL(home)
    const src: string = await page.executeJavaScript(`(async () => {
      if (location.origin !== 'https://pan.baidu.com') return ''
      let clicked = false
      for (let i = 0; i < 100; i++) {
        const image = document.querySelector('img[src^="${imageUrl}?"]')
        if (image?.naturalWidth && image.offsetWidth) return image.src
        const button = Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === '去登录')
        if (!clicked && button) { button.click(); clicked = true }
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      return ''
    })()`)
    if (!src.startsWith(imageUrl + '?') || !new URL(src).searchParams.get('sign')) throw new QrError('未找到百度网盘登录二维码')
    const image = await ses.fetch(src, { redirect: 'error', signal: AbortSignal.any([signal, timeout]) })
    if (!image.ok || image.headers.get('content-type') !== 'image/png') throw new QrError('无法获取百度二维码，请刷新')
    const qrCode = 'data:image/png;base64,' + Buffer.from(await image.arrayBuffer()).toString('base64')
    return {
      qrCode, expiresIn: 120, interval: 2,
      async poll() {
        const account = await readBaiduWebLogin(page, signal)
        if (account) {
          const { nickname, userAgent, cookies } = account
          return { platform: 'baidu', loginType: 'cookie', nickname, userAgent, credential: { cookies } }
        }
        if (page.isLoadingMainFrame()) return 'pending'
        const state = await page.executeJavaScript(`(() => {
          const text = document.body.innerText
          if (/已取消登录|登录已取消|已拒绝登录/.test(text)) return 'denied'
          if (/二维码已(过期|失效)|二维码失效/.test(text)) return 'expired'
          return document.querySelector('img[src^="${imageUrl}?"]')?.src
        })()`)
        if (state === 'denied') return { status: 'denied', error: '手机端已取消登录' }
        if (state && state !== src) return { status: 'expired', error: '百度二维码已失效，请刷新' }
        return 'pending'
      },
    }
  } catch (err) {
    if (!timeout.aborted && !signal.aborted) close()
    throw err instanceof QrError ? err : new QrError('百度二维码加载失败，请刷新或选择网页登录')
  } finally {
    timeout.removeEventListener('abort', close)
  }
}
