import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../shared/constants'
const runtime = vi.hoisted(() => ({ packaged: true, policy: {} as any, feed: '', updater: null as any,
  read: vi.fn(), send: vi.fn(), externalSend: vi.fn(), checkRelease: vi.fn() }))
vi.mock('electron', () => ({ app: { get isPackaged() { return runtime.packaged }, getAppPath: () => '/fixture', getVersion: () => '0.2.3', getPath: () => '/fixture/temp' },
  BrowserWindow: { getAllWindows: () => [
    { isDestroyed: () => false, webContents: { isDestroyed: () => false, getURL: () => 'file:///fixture/index.html', send: runtime.send } },
    { isDestroyed: () => false, webContents: { isDestroyed: () => false, getURL: () => 'https://example.test/', send: runtime.externalSend } },
  ] },
  dialog: { showMessageBox: vi.fn() }, session: { fromPartition: () => ({ webRequest: { onBeforeRequest: vi.fn() } }) } }))
vi.mock('node:fs', () => ({ readFileSync: (path: string) => path.endsWith('package.json')
  ? JSON.stringify({ panliteUpdates: runtime.policy }) : runtime.feed }))
vi.mock('electron-log', () => ({ default: { error: vi.fn() } }))
vi.mock('../db', () => ({ getDb: () => ({ prepare: () => ({ get: () => undefined }) }) }))
vi.mock('electron-updater', () => ({ default: { get autoUpdater() { runtime.read(); return runtime.updater } } }))
vi.mock('../ipc-security', () => ({ isTrustedRendererUrl: (url: string) => url === 'file:///fixture/index.html' }))
vi.mock('../app-update-release', () => ({ checkPublicWindowsRelease: runtime.checkRelease }))
import { registerAppUpdateIpcHandlers } from './app-update'

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('process', { ...process, platform: 'win32', resourcesPath: '/fixture/resources' })
  runtime.packaged = true
  runtime.policy = { enabled: true, provider: 'github', owner: 'CYU1102', repo: 'Panlite', publisher: 'Fixture' }
  runtime.feed = 'provider: github\nowner: CYU1102\nrepo: Panlite\npublisherName: Fixture\n'
  runtime.updater = Object.assign(new EventEmitter(), { checkForUpdates: vi.fn(async () => {
    runtime.updater.emit('update-not-available'); return {}
  }) })
})

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

async function call(channel: string) {
  const handlers = new Map<string, (...args: any[]) => any>()
  const stop = registerAppUpdateIpcHandlers({ handle: (name, handler) => { handlers.set(name, handler) } })
  try { return await handlers.get(channel)!() } finally { stop() }
}

it('initializes the CommonJS default export with manual download and installation', async () => {
  const result = await call(IPC_CHANNELS.APP_UPDATE_CHECK)
  expect(result.state.phase).toBe('current')
  expect(runtime.updater.autoDownload).toBe(false)
  expect(runtime.updater.autoInstallOnAppQuit).toBe(false)
  expect(runtime.updater.allowDowngrade).toBe(false)
  expect(runtime.updater.disableWebInstaller).toBe(true)
})
it('never initializes the updater for ordinary smoke builds', async () => {
  runtime.policy.enabled = false
  expect((await call(IPC_CHANNELS.APP_UPDATE_STATUS)).phase).toBe('disabled')
  expect(runtime.read).not.toHaveBeenCalled()
})
it('never initializes the updater when publisher verification is missing', async () => {
  runtime.feed = 'provider: github\nowner: CYU1102\nrepo: Panlite\n'
  expect((await call(IPC_CHANNELS.APP_UPDATE_STATUS)).phase).toBe('disabled')
  expect(runtime.read).not.toHaveBeenCalled()
})

it('pushes public releases only to trusted renderers without loading the signed engine', async () => {
  vi.useFakeTimers()
  runtime.policy = undefined
  const release = { version: '0.3.0', releaseUrl: 'https://github.com/CYU1102/Panlite/releases/tag/v0.3.0' }
  runtime.checkRelease.mockResolvedValue(release)
  const stop = registerAppUpdateIpcHandlers({ handle: () => {} })
  try {
    await vi.advanceTimersByTimeAsync(4_999)
    expect(runtime.checkRelease).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(runtime.checkRelease).toHaveBeenCalledWith('0.2.3', expect.any(Function))
    expect(runtime.send).toHaveBeenLastCalledWith(IPC_CHANNELS.APP_UPDATE_CHANGED, expect.objectContaining({ phase: 'available', ...release }))
    expect(runtime.externalSend).not.toHaveBeenCalled()
    expect(runtime.read).not.toHaveBeenCalled()
    runtime.send.mockClear()
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000)
    expect(runtime.checkRelease).toHaveBeenCalledTimes(2)
    expect(runtime.send).not.toHaveBeenCalled()
    runtime.checkRelease.mockRejectedValueOnce(new Error('offline'))
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000)
    expect(runtime.send).not.toHaveBeenCalled()
    const newerRelease = { version: '0.3.1', releaseUrl: 'https://github.com/CYU1102/Panlite/releases/tag/v0.3.1' }
    runtime.checkRelease.mockResolvedValue(newerRelease)
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000)
    expect(runtime.send).toHaveBeenLastCalledWith(IPC_CHANNELS.APP_UPDATE_CHANGED, expect.objectContaining({ phase: 'available', ...newerRelease }))
  } finally { stop() }
})

it('polls again after a current result and stops checking on shutdown', async () => {
  vi.useFakeTimers()
  const stop = registerAppUpdateIpcHandlers({ handle: () => {} })
  await vi.advanceTimersByTimeAsync(5_000)
  expect(runtime.updater.checkForUpdates).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(6 * 60 * 60_000)
  expect(runtime.updater.checkForUpdates).toHaveBeenCalledTimes(2)
  stop()
  await vi.advanceTimersByTimeAsync(6 * 60 * 60_000)
  expect(runtime.updater.checkForUpdates).toHaveBeenCalledTimes(2)
})
