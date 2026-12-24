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

export async function runNativeCloudCopyTask(
  task: DbTask,
  payload: CloudTransferTaskPayload,
  sourceAccount: DriveAccount,
  sourceAdapter: DriveAdapter,
): Promise<TaskRunOutcome> {
  if (!sourceAdapter.copy) throw new Error('当前平台不支持云端复制')
  throwIfTaskCancelled(task)
  const finishedKeys = finishedTransferKeys(payload)
  let completed = payload.files.filter((item) => finishedKeys.has(item.fileId)).length
  let failedCount = 0
  let lastError: Error | null = null

  for (const item of payload.files) {
    throwIfTaskCancelled(task)
    if (finishedKeys.has(item.fileId)) continue
    try {
      await runTaskOperation(task, '云端复制', item.fileId, async () => {
        throwIfTaskCancelled(task)
        const listing = await sourceAdapter.listFiles(sourceAccount, payload.targetDirId)
        throwIfTaskCancelled(task)
        if (listing.hasMore !== false) throw new Error('目标目录未完整列出，无法安全执行迁移')
        const existing = listing.files.find(entry => entry.name === item.fileName)
        if (existing && payload.conflictPolicy === 'skip') {
          saveTransferResult(task, payload, { key: item.fileId, name: item.fileName, status: 'skipped' })
          completed++
          return
        }
        if (existing && payload.conflictPolicy === 'overwrite') {
          if (existing.id === item.fileId) throw new Error('不能在原目录中覆盖迁移源文件')
          throw new Error('此迁移入口无法安全覆盖已有文件，请选择自动重命名、跳过或使用迁移计划')
        }
        if (existing && payload.conflictPolicy === 'rename') {
          throw new Error('云端复制无法安全处理同名文件，请使用迁移计划或选择跳过')
        }
        throwIfTaskCancelled(task)
        await sourceAdapter.copy!(sourceAccount, [item.fileId], payload.targetDirId)
        throwIfTaskCancelled(task)
        const after = await sourceAdapter.listFiles(sourceAccount, payload.targetDirId)
        throwIfTaskCancelled(task)
        const previousIds = new Set(listing.files.map(entry => entry.id))
        const candidates = after.files.filter(entry => !previousIds.has(entry.id) && entry.name === item.fileName && entry.isDir === Boolean(item.isDir))
        if (after.hasMore !== false || candidates.length !== 1) throw uncertainTaskOperation('云端复制：无法唯一确认目标对象')
        // The adapter's copy contract returns no target ID. A subsequent
        // same-name listing cannot distinguish our copy from a concurrent write.
        throw uncertainTaskOperation('云端复制：平台未返回可核对的新文件标识')
      })
    } catch (err) {
      if (err instanceof TaskCancelledError) throw err
      failedCount++
      lastError = err instanceof Error ? err : new Error(String(err))
      saveTransferResult(task, payload, { key: item.fileId, name: item.fileName, status: 'failed', error: sanitizeError(err) })
      taskLog('error', task.id, task.account_id, task.platform, `云端复制失败: ${item.fileName} — ${sanitizeError(err)}`)
    }
    updateOwnedTaskProgress(task, Math.round(((completed + failedCount) / payload.files.length) * 100))
  }

  throwIfTaskCancelled(task)
  invalidateFilesCacheParents(payload.targetAccountId, [payload.targetDirId])
  if (failedCount > 0 && completed === 0) throw lastError || new Error('云端复制失败')
  if (failedCount > 0) return { partial: true, summary: `${completed} 成功/跳过，${failedCount} 失败` }
  return {}
}
