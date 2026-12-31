import { app, BrowserWindow, dialog, session, shell } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { load } from 'js-yaml'
import log from 'electron-log'
import { IPC_CHANNELS } from '../../shared/constants'
import { updatesEnabled, validUpdateFeed } from '../../shared/app-update'
import { AppUpdateController, type UpdateEngine } from '../app-update-controller'
import { isUpdateRequestUrl } from '../app-update-release'
import { PublicWindowsUpdater } from '../public-windows-updater'
import { getDb } from '../db'
import { isTrustedRendererUrl } from '../ipc-security'
import type { IpcRegistrar } from './types'

const INITIAL_CHECK_DELAY_MS = 5_000
const CHECK_INTERVAL_MS = 6 * 60 * 60_000

export function registerAppUpdateIpcHandlers(ipcMain: IpcRegistrar): () => void {
  const allowChecking = app.isPackaged && process.platform === 'win32' && !process.argv.includes('--benchmark-startup')
  let controller: Promise<AppUpdateController> | undefined
  const getController = () => controller ??= (async () => {
    let policy: unknown = null
    try { policy = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')).panliteUpdates }
    catch { /* Missing policy keeps updates disabled. */ }
    let engine: UpdateEngine | null = null
    if (allowChecking && updatesEnabled(app.isPackaged, process.platform, policy)) {
      const publisher = (policy as { publisher: string }).publisher
      let feed: unknown
      try { feed = load(readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8')) }
      catch { /* Invalid or missing feed must never bypass publisher verification. */ }
      if (!validUpdateFeed(feed, publisher)) {
        log.error('Application update feed or publisher does not match the signed-build policy')
        return new AppUpdateController(null, () => {}, () => true, async () => false)
      }
      // electron-updater exposes autoUpdater through a CommonJS getter; Node's
      // ESM namespace does not synthesize a named export for that getter.
      const { default: updaterModule } = await import('electron-updater')
      const { autoUpdater } = updaterModule
      autoUpdater.autoDownload = false
      autoUpdater.autoInstallOnAppQuit = false
      autoUpdater.allowDowngrade = false
      autoUpdater.allowPrerelease = false
      autoUpdater.disableWebInstaller = true
      autoUpdater.logger = log
      engine = autoUpdater
    } else if (allowChecking && policy === undefined) {
      const updateSession = session.fromPartition('panlite-app-update')
      updateSession.webRequest.onBeforeRequest(({ url }, callback) => callback({ cancel: !isUpdateRequestUrl(url) }))
      engine = new PublicWindowsUpdater(app.getVersion(), app.getPath('temp'), async installer => {
        const error = await shell.openPath(installer)
        if (error) throw new Error(error)
        app.quit()
      }, (url, options) => updateSession.fetch(url, { ...options, credentials: 'omit' }))
    }
    return new AppUpdateController(engine, state => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed()) continue
        const contents = window.webContents
        if (!contents.isDestroyed() && isTrustedRendererUrl(contents.getURL())) contents.send(IPC_CHANNELS.APP_UPDATE_CHANGED, state)
      }
    }, () => !!getDb().prepare("SELECT 1 FROM tasks WHERE status = 'running' LIMIT 1").get(), async () => {
      const result = await dialog.showMessageBox({ type: 'question', title: '安装更新',
        message: '安装更新将退出 PanLite，完成后重新打开。', buttons: ['取消', '安装并重启'], defaultId: 0, cancelId: 0 })
      return result.response === 1
    }, error => log.error('Application update failed:', error))
  })()
  ipcMain.handle(IPC_CHANNELS.APP_UPDATE_STATUS, async () => (await getController()).getState())
  ipcMain.handle(IPC_CHANNELS.APP_UPDATE_CHECK, async () => (await getController()).check())
  ipcMain.handle(IPC_CHANNELS.APP_UPDATE_DOWNLOAD, async () => (await getController()).download())
  ipcMain.handle(IPC_CHANNELS.APP_UPDATE_INSTALL, async () => (await getController()).install())

  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function schedule(delay: number) {
    timer = setTimeout(() => { void checkInBackground() }, delay)
    timer.unref()
  }
  async function checkInBackground() {
    try {
      const updater = await getController()
      if (stopped || updater.getState().phase === 'disabled') return
      await updater.checkInBackground()
      if (!stopped) schedule(CHECK_INTERVAL_MS)
    } catch (error) {
      log.error('Could not initialize background application updates:', error)
    }
  }
  if (allowChecking) schedule(INITIAL_CHECK_DELAY_MS)
  return () => { stopped = true; clearTimeout(timer) }
}
