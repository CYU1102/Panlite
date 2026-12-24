import { IPC_CHANNELS } from '../../shared/constants'
import { matchesFileSearchFilters, type FileListResponse, type FileSearchOptions, type FileSearchResponse } from '../../shared/file-search'
import { getAccountById, fileCache, invalidateFilesCacheParents, getCachedParentIdsForFiles, getCachedSearchResults, setCachedSearchResults, getSearchHistory, addSearchHistory, clearSearchHistory, clearSearchCacheByAccount } from '../db'
import { getAdapter } from '../../adapters/registry'
import { createAndEnqueueTask } from '../task-runner'
import log from 'electron-log'
import { FilePreviewService, registerFilePreviewIpc } from '../file-preview'
import { downloadPreviewSource } from '../preview-download'
import type { IpcRegistrar } from './types'
import { dbAccountToDriveAccount } from './account-mapping'
import { handlePreviewCors } from '../preview-cors'

const filePreviewService = new FilePreviewService()

export function getFilePreviewService(): FilePreviewService { return filePreviewService }

export function cleanupFileIpc(): void {
  filePreviewService.cleanupAll()
}

export function handleFilePreviewRequest(request: Request): Promise<Response> {
  return handlePreviewCors(request, value => filePreviewService.handleRequest(value))
}

export function registerFilesIpcHandlers(ipcMain: IpcRegistrar): void {
  registerFilePreviewIpc(ipcMain, filePreviewService, async (request, context) => {
    const row = getAccountById(request.accountId)
    if (!row) return { success: false, error: '账号不存在' }
    const account = dbAccountToDriveAccount(row)
    const adapter = getAdapter(account.platform)
    if (adapter.getDownloadSource) {
      try {
        return await downloadPreviewSource(await adapter.getDownloadSource(account, request.fileId), context)
      } catch {
        return { success: false, error: '无法获取预览文件，请检查网络或重新登录账号' }
      }
    }
    if (!adapter.download) return { success: false, error: `${account.platform} 暂不支持下载预览` }
    return adapter.download(account, request.fileId, context.directory, { fileName: context.fileName })
  }, async (request) => {
    const row = getAccountById(request.accountId)
    if (!row) throw new Error('账号不存在')
    const account = dbAccountToDriveAccount(row)
    const adapter = getAdapter(account.platform)
    if (!adapter.getDownloadSource) return undefined
    try {
      return await adapter.getDownloadSource(account, request.fileId)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (/OAuth 授权|9019|重新扫码登录|已过期|已失效/.test(msg)) throw new Error(msg)
      throw new Error('无法获取在线预览地址，请检查网络或重新登录账号')
    }
  })

  // ---- File handlers (unified via adapter registry) ----

  ipcMain.handle(IPC_CHANNELS.FILE_LIST, async (_event, accountId: string, parentId: string, useCache?: boolean): Promise<FileListResponse> => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)

      // Explicit cache mode is useful for instant navigation and works for an
      // empty directory because snapshots have their own metadata row.
      if (useCache) {
        const cached = fileCache.read(account, parentId)
        if (cached) return cached
      }

      try {
        const adapter = getAdapter(account.platform)
        const result = await fileCache.refresh(account, parentId, () => adapter.listFiles(account, parentId))
        return { success: true, ...result, cached: false }
      } catch (onlineErr) {
        const reason = onlineErr instanceof Error ? onlineErr.message : String(onlineErr)
        const cached = fileCache.read(account, parentId, reason)
        if (cached) {
          log.warn(`File list failed for ${accountId}/${parentId}; using offline cache:`, reason)
          return cached
        }
        throw onlineErr
      }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.FILE_SEARCH, async (_event, accountId: string, keyword: string, options?: FileSearchOptions): Promise<FileSearchResponse> => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)
      const cached = options?.useCache !== false ? getCachedSearchResults(accountId, keyword) : null
      const found = cached ?? await getAdapter(account.platform).searchFiles(account, keyword)
      if (!cached) setCachedSearchResults(accountId, keyword, found)

      const files = options ? found.filter(file => matchesFileSearchFilters(file, options)) : found
      addSearchHistory(accountId, keyword, files.length)
      return { success: true, files, keyword, hasMore: false, fromCache: cached !== null }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  // 搜索历史
  ipcMain.handle(IPC_CHANNELS.SEARCH_HISTORY, async (_event, accountId: string) => {
    try {
      const history = getSearchHistory(accountId, 10)
      return { success: true, history }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.SEARCH_CLEAR_HISTORY, async (_event, accountId: string) => {
    try {
      clearSearchHistory(accountId)
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.FILE_MKDIR, async (_event, accountId: string, parentId: string, name: string) => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)
      const adapter = getAdapter(account.platform)
      const folder = await adapter.mkdir(account, parentId, name)
      invalidateFilesCacheParents(accountId, [parentId])
      return { success: true, file: folder }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.FILE_RENAME, async (_event, accountId: string, fileId: string, newName: string) => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)
      const adapter = getAdapter(account.platform)
      const sourceParents = getCachedParentIdsForFiles(accountId, [fileId])
      await adapter.rename(account, fileId, newName)
      invalidateFilesCacheParents(accountId, sourceParents)
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.FILE_MOVE, async (_event, accountId: string, fileIds: string[], targetDirId: string) => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)
      const adapter = getAdapter(account.platform)
      const sourceParents = getCachedParentIdsForFiles(accountId, fileIds)
      await adapter.move(account, fileIds, targetDirId)
      invalidateFilesCacheParents(accountId, [...sourceParents, targetDirId])
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.FILE_DELETE, async (_event, accountId: string, fileIds: string[], listedParentIds: string[] = []) => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)
      const adapter = getAdapter(account.platform)
      const sourceParents = getCachedParentIdsForFiles(accountId, fileIds)
      try {
        await adapter.delete(account, fileIds)
      } finally {
        // Providers can apply some deletions before returning an error.
        invalidateFilesCacheParents(accountId, [...sourceParents, ...listedParentIds])
        clearSearchCacheByAccount(accountId)
      }
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })


  // ---- Batch operations (create tasks) ----

  ipcMain.handle(IPC_CHANNELS.BATCH_RENAME, async (_event, accountId: string, items: { fileId: string; path?: string; newName: string }[]) => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)
      const title = `批量重命名 ${items.length} 个文件`
      const taskId = createAndEnqueueTask(accountId, account.platform, 'rename', title, { items })
      return { success: true, taskId }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.BATCH_MOVE, async (_event, accountId: string, items: { fileId: string; path?: string }[], targetDirId: string, targetPath?: string) => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)
      const title = `批量移动 ${items.length} 个文件`
      const taskId = createAndEnqueueTask(accountId, account.platform, 'move', title, { items, targetDirId, targetPath })
      return { success: true, taskId }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  // ---- File preview and copy ----

  ipcMain.handle(IPC_CHANNELS.FILE_GET_LINK, async (_event, accountId: string, fileId: string) => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)
      const adapter = getAdapter(account.platform)

      if (!adapter.getDownloadUrl) {
        return { success: false, error: `${account.platform} 暂不支持获取链接` }
      }

      const url = await adapter.getDownloadUrl(account, fileId)
      return { success: true, url }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.FILE_COPY, async (_event, accountId: string, fileIds: string[], targetDirId: string) => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)
      const adapter = getAdapter(account.platform)

      if (!adapter.copy) {
        return { success: false, error: `${account.platform} 暂不支持复制功能` }
      }

      await adapter.copy(account, fileIds, targetDirId)
      invalidateFilesCacheParents(accountId, [targetDirId])
      return { success: true }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.BATCH_DELETE, async (_event, accountId: string, items: { fileId: string; path?: string }[]) => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: '账号不存在' }

      const account = dbAccountToDriveAccount(row)
      const title = `批量删除 ${items.length} 个文件`
      const taskId = createAndEnqueueTask(accountId, account.platform, 'delete', title, { items })
      return { success: true, taskId }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })


  // ---- Export ----

  ipcMain.handle(IPC_CHANNELS.EXPORT_CSV, async (_event, accountId: string, parentId: string) => {
    try {
      const row = getAccountById(accountId)
      if (!row) return { success: false, error: 'Account not found' }

      const account = dbAccountToDriveAccount(row)
      const adapter = getAdapter(account.platform)
      const result = await adapter.listFiles(account, parentId)

      const { escapeCsvField } = await import('../../shared/utils')
      const header = 'name,path,size,isDir,createdAt,updatedAt,platform,accountId'
      const rows = result.files.map((f) =>
        [f.name, f.path || '', String(f.size), f.isDir ? '1' : '0', String(f.createdAt), String(f.updatedAt), account.platform, accountId]
          .map(escapeCsvField).join(',')
      )
      const csv = [header, ...rows].join('\n')
      return { success: true, csv }
    } catch (err) {
      return { success: false, error: String(err) }
    }
  })

}
