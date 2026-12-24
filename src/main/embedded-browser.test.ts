import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pathToFileURL } from 'node:url'
import { getRendererIndexPath } from './ipc-security'
import { registerEmbeddedBrowserHandlers } from './embedded-browser'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => unknown>(),
  events: new Map<string, (...args: any[]) => unknown>(),
  windows: vi.fn(),
  destroy: vi.fn(),
  loadURL: vi.fn().mockResolvedValue(undefined),
  setWindowOpenHandler: vi.fn(),
  setPermissionCheckHandler: vi.fn(),
  setPermissionRequestHandler: vi.fn(),
  executeJavaScript: vi.fn(),
  openExternal: vi.fn(),
}))

vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents = {
      on: (event: string, listener: (...args: any[]) => unknown) => mocks.events.set(event, listener),
      setWindowOpenHandler: mocks.setWindowOpenHandler,
      session: {
        setPermissionCheckHandler: mocks.setPermissionCheckHandler,
        setPermissionRequestHandler: mocks.setPermissionRequestHandler,
      },
      executeJavaScript: mocks.executeJavaScript,
    }
    constructor(options: unknown) { mocks.windows(options) }
    isDestroyed() { return false }
    destroy() { mocks.destroy(); mocks.events.get('closed')!() }
    once(event: string, listener: () => void) { mocks.events.set(event, listener) }
    loadURL = mocks.loadURL
  },
  ipcMain: { handle: (channel: string, listener: (...args: any[]) => unknown) => mocks.handlers.set(channel, listener) },
  shell: { openExternal: mocks.openExternal },
}))

const trusted = { senderFrame: { url: pathToFileURL(getRendererIndexPath()).href } }
const invoke = (channel: string, ...args: unknown[]) => mocks.handlers.get(channel)!(trusted, ...args)
const open = (url: string) => invoke('embedded-browser:open', url)

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('VITE_DEV_SERVER_URL', '')
  mocks.events.clear()
  registerEmbeddedBrowserHandlers()
})
afterEach(() => { vi.unstubAllEnvs() })

describe('embedded browser security boundary', () => {
  it.each(['file:///C:/secret', 'javascript:alert(1)', 'invalid'])('rejects %s before creating a window', async url => {
    expect(await open(url)).toEqual({ success: false, error: '仅允许打开 HTTP(S) 链接' })
    expect(mocks.windows).not.toHaveBeenCalled()
  })

  it('isolates permissions and blocks non-HTTP navigation, redirects and popups', async () => {
    expect(await open('https://example.test/search')).toEqual({ success: true })
    expect(mocks.windows).toHaveBeenCalledWith(expect.objectContaining({ webPreferences: expect.objectContaining({
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      allowRunningInsecureContent: false, partition: 'panlite-embedded-browser',
    }) }))
    expect(mocks.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false)
    const reply = vi.fn()
    mocks.setPermissionRequestHandler.mock.calls[0][0]({}, 'media', reply)
    expect(reply).toHaveBeenCalledWith(false)
    for (const name of ['will-navigate', 'will-redirect']) {
      const event = { preventDefault: vi.fn() }
      mocks.events.get(name)!(event, 'http://example.test/page')
      expect(event.preventDefault).not.toHaveBeenCalled()
      mocks.events.get(name)!(event, 'file:///C:/secret')
      expect(event.preventDefault).toHaveBeenCalledOnce()
    }
    const popup = mocks.setWindowOpenHandler.mock.calls[0][0]
    expect(popup({ url: 'javascript:alert(1)' })).toEqual({ action: 'deny' })
    expect(mocks.loadURL).toHaveBeenCalledOnce()
    expect(popup({ url: 'https://popup.example.test' })).toEqual({ action: 'deny' })
    expect(mocks.loadURL).toHaveBeenLastCalledWith('https://popup.example.test/')
    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it('only extracts links from open search windows', async () => {
    const extract = () => invoke('embedded-browser:extract')
    expect(await extract()).toEqual({ success: true, links: [] })
    await open('https://example.test')
    mocks.executeJavaScript.mockResolvedValue('<a href="https://pan.quark.cn/s/123">分享</a>')
    expect(await extract()).toMatchObject({ success: true, links: [{ url: 'https://pan.quark.cn/s/123' }] })
    mocks.events.get('closed')!()
    expect(await extract()).toEqual({ success: true, links: [] })
    expect(mocks.executeJavaScript).toHaveBeenCalledOnce()
  })

  it('reports asynchronous load errors and rejects untrusted IPC callers', async () => {
    mocks.loadURL.mockRejectedValueOnce(new Error('offline'))
    expect(await open('https://example.test')).toMatchObject({ success: false, error: 'Error: offline' })
    expect(mocks.destroy).toHaveBeenCalledOnce()
    expect(await invoke('embedded-browser:extract')).toEqual({ success: true, links: [] })
    await expect(mocks.handlers.get('shell:openExternal')!({ senderFrame: { url: 'https://example.test' } }, 'https://example.test')).rejects.toThrow('未经授权')
    expect(mocks.openExternal).not.toHaveBeenCalled()
  })
})
