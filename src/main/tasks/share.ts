import type { DriveAccount, ShareInfo, ShareTaskPayload } from '../../shared/types'
import { now } from '../../shared/utils'
import { getTaskById, getShareLinkById, insertShareLink, type DbTask } from '../db'
import {
  dbTaskToAccount, getAdapter, runTaskOperation, sanitizeError, TaskCancelledError, taskLog,
  throwIfTaskCancelled, updateOwnedTaskProgress, type TaskRunOutcome,
} from '../task-execution'
import { guardTaskAdapterMutations, invalidateTaskOperationResult } from '../task-operations'

async function createShareForTask(task: DbTask, account: DriveAccount, adapter: ReturnType<typeof getAdapter>,
  items: ShareTaskPayload['items'], options: ShareTaskPayload['options'], operationItem: string): Promise<ShareInfo> {
  let created: ShareInfo | undefined
  try {
    const share = await runTaskOperation(task, '创建分享', operationItem, async () => {
      created = await adapter.createShare!(account, items, options)
      return created
    })
    created = share
    throwIfTaskCancelled(task)
    return share
  } catch (error) {
    const latest = getTaskById(task.id)
    if (created && (!latest || latest.status === 'cancelled')) {
      // Seal the receipt before revocation. A crash or a later Retry cannot reuse
      // a potentially revoked link, even if its local share record is removed.
      invalidateTaskOperationResult(task, '创建分享', operationItem)
      let revoked = false
      if (adapter.cancelShare) {
        try { await adapter.cancelShare(account, created.id); revoked = true } catch (cleanupError) {
          taskLog('warn', task.id, task.account_id, task.platform, `任务取消后撤销已创建分享失败：${sanitizeError(cleanupError)}`)
        }
      }
      try {
        if (!getShareLinkById(created.id)) insertShareLink({
          id: created.id, account_id: task.account_id, platform: task.platform, share_url: created.shareUrl,
          password: created.password || null, title: created.title || null, file_ids: JSON.stringify(created.fileIds),
          expired_at: created.expiredAt || null, status: revoked ? 'cancelled' : 'active', created_at: now(), updated_at: now(),
        })
        taskLog(revoked ? 'info' : 'warn', task.id, task.account_id, task.platform, revoked
          ? '已撤销任务取消后返回的分享链接'
          : `任务已取消，但网盘未确认撤销分享；链接已保留到分享管理，请及时处理：${created.shareUrl}`)
      } catch (persistError) {
        taskLog('error', task.id, task.account_id, task.platform,
          `取消后的分享记录保存失败；${revoked ? '远端已撤销' : `请在网盘处理链接 ${created.shareUrl}`}：${sanitizeError(persistError)}`)
      }
    }
    throw error
  }
}

export async function runShareTask(task: DbTask): Promise<TaskRunOutcome> {
  const account = dbTaskToAccount(task)
  if (!account) throw new Error('Account not found for task')
  throwIfTaskCancelled(task)

  const adapter = guardTaskAdapterMutations(getAdapter(task.platform))
  if (!adapter.createShare) {
    throw new Error(`${task.platform} 不支持分享功能`)
  }

  const payload = JSON.parse(task.payload) as ShareTaskPayload
  const total = payload.items.length

  taskLog('info', task.id, task.account_id, task.platform, `开始分享 ${total} 个文件`)

  // 一次性分享所有文件（夸克、UC等支持多文件分享）
  const shareInfo = await createShareForTask(task, account, adapter, payload.items, payload.options, JSON.stringify(payload.items.map(item => item.fileId)))
  throwIfTaskCancelled(task)

  // Save share link to DB
  try {
    throwIfTaskCancelled(task)
    insertShareLink({
      id: shareInfo.id,
      account_id: task.account_id,
      platform: task.platform,
      share_url: shareInfo.shareUrl,
      password: shareInfo.password || null,
      title: shareInfo.title || null,
      file_ids: JSON.stringify(shareInfo.fileIds),
      expired_at: shareInfo.expiredAt || null,
      status: 'active',
      created_at: now(),
      updated_at: now(),
    })
    throwIfTaskCancelled(task)
    taskLog('info', task.id, task.account_id, task.platform, `分享记录已保存`)
  } catch (dbErr) {
    if (dbErr instanceof TaskCancelledError) throw dbErr
    taskLog('error', task.id, task.account_id, task.platform, `保存分享记录失败: ${String(dbErr)}`)
  }

  updateOwnedTaskProgress(task, 100)
  taskLog('info', task.id, task.account_id, task.platform,
    `分享成功: ${shareInfo.shareUrl}${shareInfo.password ? ` (密码: ${shareInfo.password})` : ''}`)
  return {}
}
