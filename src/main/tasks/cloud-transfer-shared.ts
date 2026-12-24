import type { DriveAdapter } from '../../adapters/base'
import type { CloudTransferTaskPayload, DriveAccount } from '../../shared/types'
import { invalidateFilesCacheParents, type DbTask } from '../db'
import {
  TaskCancelledError,
  finishedTransferKeys,
  runTaskOperation,
  sanitizeError,
  saveTransferResult,
  taskLog,
  throwIfTaskCancelled,
  updateOwnedTaskProgress,
  type TaskRunOutcome,
} from '../task-execution'
import { uncertainTaskOperation } from '../task-operations'

export async function runSharedCloudTransferTask(
  task: DbTask,
  payload: CloudTransferTaskPayload,
  sourceAccount: DriveAccount,
  targetAccount: DriveAccount,
  sourceAdapter: DriveAdapter,
  targetAdapter: DriveAdapter,
): Promise<TaskRunOutcome> {
  if (!sourceAdapter.createShare || !targetAdapter.saveSharedFiles) throw new Error('当前平台不支持云端迁移')
  throwIfTaskCancelled(task)
  const targetListing = await targetAdapter.listFiles(targetAccount, payload.targetDirId)
  throwIfTaskCancelled(task)
  if (targetListing.hasMore !== false) throw new Error('目标目录未完整列出，无法安全执行迁移')
  const entries = targetListing.files
  const finishedKeys = finishedTransferKeys(payload)
  let completed = payload.files.filter((item) => finishedKeys.has(item.fileId)).length
  let failedCount = 0
  let lastError: Error | null = null

  for (const item of payload.files) {
    throwIfTaskCancelled(task)
    if (finishedKeys.has(item.fileId)) continue
    const existing = entries.find((entry) => entry.name === item.fileName)
    let temporaryShareId: string | undefined
    try {
      await runTaskOperation(task, '云端转存', item.fileId, async () => {
        throwIfTaskCancelled(task)
        if (existing && payload.conflictPolicy === 'skip') {
          saveTransferResult(task, payload, { key: item.fileId, name: item.fileName, status: 'skipped' })
          completed++
          return
        }
        if (existing && payload.conflictPolicy === 'rename') {
          throw new Error('云端转存无法安全处理同名文件，请使用迁移计划或选择跳过')
        }
        if (existing && payload.conflictPolicy === 'overwrite') {
          if (sourceAccount.id === targetAccount.id && existing.id === item.fileId) {
            throw new Error('不能在原目录中覆盖迁移源文件')
          }
          throw new Error('此迁移入口无法安全覆盖已有文件，请选择自动重命名、跳过或使用迁移计划')
        }
        throwIfTaskCancelled(task)
        const share = await sourceAdapter.createShare!(sourceAccount, [{
          fileId: item.fileId,
          name: item.fileName,
          isDir: item.isDir,
          path: item.path,
        }], { title: item.fileName })
        temporaryShareId = share.id
        throwIfTaskCancelled(task)
        const result = await targetAdapter.saveSharedFiles!(targetAccount, { url: share.shareUrl, password: share.password }, payload.targetDirId)
        throwIfTaskCancelled(task)
        if (!result.success) throw new Error(result.error || '云端转存失败')
        // 转存用的临时分享完成使命后立即失效，避免内容以公开链接形式残留
        const cancelShare = sourceAdapter.cancelShare
        if (temporaryShareId && cancelShare) {
          try {
            await cancelShare(sourceAccount, temporaryShareId)
          } catch (error) {
            taskLog('warn', task.id, task.account_id, task.platform, `迁移后取消临时分享失败（不影响迁移结果）: ${sanitizeError(error)}`)
          } finally {
            temporaryShareId = undefined
          }
        }
        throwIfTaskCancelled(task)
        const listing = await targetAdapter.listFiles(targetAccount, payload.targetDirId)
        throwIfTaskCancelled(task)
        if (listing.hasMore !== false) throw uncertainTaskOperation('云端转存：目标目录未完整列出')
        const savedIds = new Set((result.savedFileIds || []).map((id) => String(id)))
        const savedPaths = new Set(result.savedFilePaths || [])
        const oldIds = new Set(entries.map(entry => String(entry.id)))
        const candidates = listing.files.filter(entry => !oldIds.has(String(entry.id)) &&
          (savedIds.has(String(entry.id)) || (entry.path !== undefined && savedPaths.has(entry.path))))
        if (candidates.length !== 1 || candidates[0].name !== item.fileName || candidates[0].isDir !== Boolean(item.isDir)) {
          throw uncertainTaskOperation('云端转存：无法唯一确认新文件')
        }
        entries.splice(0, entries.length, ...listing.files)
        saveTransferResult(task, payload, { key: item.fileId, name: item.fileName, status: 'success' })
        completed++
        taskLog('info', task.id, task.account_id, task.platform, `云端迁移成功: ${item.fileName}`)
      })
    } catch (err) {
      // Cleanup belongs to this attempt's own temporary share and is safe even
      // after ownership is lost.  It also prevents a failed/cancelled transfer
      // from leaving an unintended public link behind.
      if (temporaryShareId && sourceAdapter.cancelShare) {
        try {
          await sourceAdapter.cancelShare(sourceAccount, temporaryShareId)
        } catch (cleanupError) {
          taskLog('warn', task.id, task.account_id, task.platform, `迁移失败后取消临时分享失败: ${sanitizeError(cleanupError)}`)
        }
      }
      if (err instanceof TaskCancelledError) throw err
      failedCount++
      lastError = err instanceof Error ? err : new Error(String(err))
      saveTransferResult(task, payload, { key: item.fileId, name: item.fileName, status: 'failed', error: sanitizeError(err) })
      taskLog('error', task.id, task.account_id, task.platform, `云端迁移失败: ${item.fileName} — ${sanitizeError(err)}`)
    }
    updateOwnedTaskProgress(task, Math.round(((completed + failedCount) / payload.files.length) * 100))
  }

  throwIfTaskCancelled(task)
  invalidateFilesCacheParents(payload.targetAccountId, [payload.targetDirId])
  if (failedCount > 0 && completed === 0) throw lastError || new Error('云端迁移失败')
  if (failedCount > 0) return { partial: true, summary: `${completed} 成功/跳过，${failedCount} 失败` }
  return {}
}
