import { DEFAULT_BANNED_KEYWORDS, SETTINGS_KEYS, TRANSFER_DELAY_MS } from '../../shared/constants'
import type { DriveAccount, ShareTaskPayload, TransferTaskPayload } from '../../shared/types'
import { generateId, now } from '../../shared/utils'
import {
  getSetting, insertShareLink, insertTransferRecord, invalidateFilesCacheParents, markShareSubscriptionSynced,
  markTransferRecordFailed, markTransferRecordSuccess, type DbTask,
} from '../db'
import {
  assertTaskDispatchAllowed, dbTaskToAccount, getAdapter, runTaskOperation, sanitizeError, TaskCancelledError,
  TaskScheduleDeferredError, taskLog, throwIfTaskCancelled, updateOwnedTaskPayload, updateOwnedTaskProgress,
  type TaskRunOutcome,
} from '../task-execution'
import { guardTaskAdapterMutations } from '../task-operations'

// ── Ad filtering ──

/** 检查文件名是否包含广告关键词 */
function containsAdKeyword(filename: string, keywords: string[]): boolean {
  const lower = filename.toLowerCase()
  return keywords.some((kw) => lower.includes(kw.toLowerCase()))
}

/** 获取已启用的广告关键词列表 */
function getBannedKeywords(): string[] {
  const enabled = getSetting(SETTINGS_KEYS.AD_FILTER_ENABLED)
  // 默认启用
  if (enabled && enabled.value === 'false') return []
  const setting = getSetting(SETTINGS_KEYS.BANNED_KEYWORDS)
  const raw = setting?.value || DEFAULT_BANNED_KEYWORDS
  return raw.split(',').map((s) => s.trim()).filter(Boolean)
}

/**
 * 广告文件过滤（参考 xinyue-search QuarkPan/BaiduPan）
 * 转存后扫描文件名，匹配黑名单则删除
 * 返回过滤后的文件 ID 列表，如果全部是广告则返回 null
 */
async function filterAdFiles(
  account: DriveAccount,
  savedFileIds: string[],
  savedFileNames: string[],
  targetDirId: string,
  task: DbTask,
  savedFilePaths?: string[],
): Promise<string[] | null> {
  // Filtering is a destructive post-processing step.  Check ownership before
  // every provider call so an old worker cannot delete files created by a
  // newer retry attempt after pause/resume or recovery.
  throwIfTaskCancelled(task)
  const keywords = getBannedKeywords()
  if (keywords.length === 0 || savedFileIds.length === 0) return savedFileIds

  const adapter = guardTaskAdapterMutations(getAdapter(account.platform))
  const adIndices: number[] = []
  const cleanIndices: number[] = []
  // Keep every name/path aligned with the provider-confirmed destination IDs.
  // A directory listing may supply metadata, but must never expand this set.
  const alignedPaths = savedFilePaths?.length === savedFileIds.length ? savedFilePaths : undefined
  const deleteTargets = savedFileIds.map((id, i) => account.platform === 'baidu'
    ? alignedPaths?.[i] || (id.startsWith('/') ? id : undefined)
    : id)

  // 如果有文件名列表且长度匹配，直接用文件名匹配
  if (savedFileNames.length === savedFileIds.length && savedFileNames.every(name => name.length > 0)) {
    for (let i = 0; i < savedFileNames.length; i++) {
      const name = savedFileNames[i] || ''
      if (containsAdKeyword(name, keywords) && deleteTargets[i]) {
        adIndices.push(i)
      } else {
        cleanIndices.push(i)
      }
    }
  } else {
    // 没有文件名列表时，尝试列出目标目录获取文件名
    try {
      throwIfTaskCancelled(task)
      // Each adapter normalizes its own root directory identifier.
      const listResult = await adapter.listFiles(account, targetDirId)
      throwIfTaskCancelled(task)
      const filesById = new Map(listResult.files.map(file => [file.id, file]))
      if (account.platform === 'baidu') {
        for (const file of listResult.files) {
          if (file.raw?.fs_id != null) filesById.set(String(file.raw.fs_id), file)
        }
      }
      for (let i = 0; i < savedFileIds.length; i++) {
        const file = filesById.get(savedFileIds[i])
        if (file && account.platform === 'baidu') {
          deleteTargets[i] = file.path || (file.id.startsWith('/') ? file.id : undefined)
        }
        // Missing/late metadata is not evidence that an existing file belongs
        // to this transfer. Leave unmatched saved IDs untouched.
        if (file && containsAdKeyword(file.name, keywords) && deleteTargets[i]) {
          adIndices.push(i)
        } else {
          cleanIndices.push(i)
        }
      }
    } catch (err) {
      if (err instanceof TaskCancelledError) throw err
      // 列出文件失败，跳过广告过滤
      return savedFileIds
    }
  }

  if (adIndices.length === 0) {
    return savedFileIds // 没有广告文件
  }

  // 构建要删除的文件 ID 列表
  // 百度需要用文件路径删除，夸克用 fid 删除
  const adFileIdsToDelete = adIndices.map((i) => deleteTargets[i]!)

  // 尝试删除广告文件
  try {
    throwIfTaskCancelled(task)
    await adapter.delete(account, adFileIdsToDelete)
    throwIfTaskCancelled(task)
    taskLog('info', task.id, task.account_id, task.platform,
      `广告过滤: 删除了 ${adIndices.length} 个广告文件`)
  } catch (err) {
    if (err instanceof TaskCancelledError) throw err
    taskLog('warn', task.id, task.account_id, task.platform,
      `广告过滤: 删除广告文件失败 — ${sanitizeError(err)}`)
    // 删除失败不阻断流程，返回原始列表
    return savedFileIds
  }

  // 如果所有文件都是广告
  if (cleanIndices.length === 0) {
    throwIfTaskCancelled(task)
    taskLog('warn', task.id, task.account_id, task.platform,
      `广告过滤: 所有文件都包含广告关键词，已全部删除`)
    return null
  }

  // 返回过滤后的文件 ID 列表
  return cleanIndices.map((i) => savedFileIds[i])
}

// ── Auto-share after transfer ──

/** 转存后自动分享（参考 xinyue-search 转存→分享一体化流程） */
async function autoShareAfterTransfer(
  account: DriveAccount,
  task: DbTask,
  fileIds: string[],
  shareOptions?: ShareTaskPayload['options'],
  savedFilePaths?: string[],
  targetDirId?: string,
): Promise<void> {
  // Auto-share is a separate remote mutation.  Do not let a superseded
  // transfer attempt create or persist a share for the replacement attempt.
  throwIfTaskCancelled(task)
  const adapter = guardTaskAdapterMutations(getAdapter(account.platform))
  if (!adapter.createShare) {
    taskLog('warn', task.id, task.account_id, account.platform,
      '自动分享: 当前平台不支持分享功能')
    return
  }

  // 百度按路径列目录，但分享使用 fs_id；两者必须仍属于过滤后保留的目标文件。
  let shareFileIds = fileIds
  if (account.platform === 'baidu' && savedFilePaths && savedFilePaths.length > 0) {
    // 通过列出目标目录获取转存后的文件 fs_id
    try {
      const listDir = targetDirId && targetDirId !== '0' ? targetDirId : '/'
      const dirList = await adapter.listFiles(account, listDir)
      throwIfTaskCancelled(task)
      const pathSet = new Set(savedFilePaths)
      const idSet = new Set(fileIds)
      const matchedFiles = dirList.files.filter((f) => pathSet.has(f.path || f.id)
        && idSet.has(f.raw?.fs_id != null ? String(f.raw.fs_id) : f.id))
      if (matchedFiles.length > 0) {
        const matchedIds = new Set(matchedFiles.map((f) => f.raw?.fs_id != null ? String(f.raw.fs_id) : f.id))
        shareFileIds = fileIds.filter(id => matchedIds.has(id))
        taskLog('info', task.id, task.account_id, account.platform,
          `自动分享: 通过目录列表匹配到 ${matchedFiles.length} 个文件的 fs_id`)
      } else {
        taskLog('warn', task.id, task.account_id, account.platform,
          '自动分享: 无法确认转存后的文件 fs_id，已跳过分享')
        return
      }
    } catch (err) {
      if (err instanceof TaskCancelledError) throw err
      taskLog('warn', task.id, task.account_id, account.platform,
        `自动分享: 获取转存后 fs_id 失败 — ${sanitizeError(err)}，已跳过分享`)
      return
    }
  }

  // 构建分享项目列表
  const items = shareFileIds.map((fid) => ({
    fileId: fid,
    name: '',
    raw: account.platform === 'baidu' ? { fs_id: fid } : undefined,
  }))

  const options = shareOptions || { expireDays: 0 } // 默认永久

  let createdShareId: string | undefined
  let persistedShare = false
  try {
    throwIfTaskCancelled(task)
    taskLog('info', task.id, task.account_id, account.platform,
      `自动分享: 开始分享 ${shareFileIds.length} 个文件`)

    const shareInfo = await adapter.createShare!(account, items, options)
    createdShareId = shareInfo.id
    throwIfTaskCancelled(task)

    // 保存分享链接到数据库
    insertShareLink({
      id: shareInfo.id,
      account_id: task.account_id,
      platform: account.platform,
      share_url: shareInfo.shareUrl,
      password: shareInfo.password || null,
      title: shareInfo.title || null,
      file_ids: JSON.stringify(shareInfo.fileIds),
      expired_at: shareInfo.expiredAt || null,
      status: 'active',
      created_at: now(),
      updated_at: now(),
    })
    persistedShare = true

    taskLog('info', task.id, task.account_id, account.platform,
      `自动分享成功: ${shareInfo.shareUrl}${shareInfo.password ? ` (密码: ${shareInfo.password})` : ''}`)
  } catch (err) {
    // If ownership is lost after the provider has created a share but before
    // it is persisted locally, revoke that share so a cancelled/superseded
    // attempt cannot leave an orphaned public link behind.
    if (!persistedShare && createdShareId && adapter.cancelShare) {
      try {
        await adapter.cancelShare(account, createdShareId)
      } catch (cleanupError) {
        taskLog('warn', task.id, task.account_id, account.platform,
          `自动分享: 清理孤立分享失败 — ${sanitizeError(cleanupError)}`)
      }
    }
    if (err instanceof TaskCancelledError) throw err
    taskLog('error', task.id, task.account_id, account.platform,
      `自动分享失败: ${sanitizeError(err)}`)
    // 分享失败不阻断转存流程
  }
}

export async function runTransferTask(task: DbTask): Promise<TaskRunOutcome> {
  const account = dbTaskToAccount(task)
  if (!account) throw new Error('Account not found for task')

  const adapter = guardTaskAdapterMutations(getAdapter(task.platform))
  if (!adapter.saveSharedFiles) {
    throw new Error(`${task.platform} 不支持转存功能`)
  }

  const payload = JSON.parse(task.payload) as TransferTaskPayload & { transferRecordIds?: Record<string, string> }
  const total = payload.links.length
  let completed = 0

  taskLog('info', task.id, task.account_id, task.platform, `开始转存 ${total} 个分享链接`)

  let failedCount = 0
  let lastError: unknown = null

  for (const link of payload.links) {
    throwIfTaskCancelled(task)
    assertTaskDispatchAllowed(task)
    const existingRecordId = payload.transferRecordIds?.[link.url]
    const recordId = existingRecordId || generateId()
    const ts = now()

    // Reuse the receipt row when a scheduled task resumes its post-processing.
    if (!existingRecordId) {
      insertTransferRecord({
        id: recordId,
        account_id: task.account_id,
        platform: task.platform,
        source_url: link.url,
        password: link.password || null,
        target_dir_id: payload.targetDirId || null,
        target_path: payload.targetPath || null,
        saved_count: 0,
        status: 'running',
        error_message: null,
        created_at: ts,
        updated_at: ts,
        finished_at: null,
      })
      payload.transferRecordIds = { ...payload.transferRecordIds, [link.url]: recordId }
      updateOwnedTaskPayload(task, payload)
    }

    try {
      taskLog('info', task.id, task.account_id, task.platform, `转存: ${link.url}`)
      const result = await runTaskOperation(task, '分享转存', link.url, async () => {
        const saved = await adapter.saveSharedFiles!(account, link, payload.targetDirId || '0')
        if (!saved.success) throw new Error(saved.error || '转存失败')
        // Older durable results may contain source share IDs. Stamp only a
        // fresh adapter result; never upgrade a replay or resend the save.
        return { ...saved, postprocessTargetIdsVersion: 1 as const }
      })
      throwIfTaskCancelled(task)
      markTransferRecordSuccess(recordId, result.savedCount || 0)

      // ── 广告过滤（参考 xinyue-search 转存后扫描删除广告文件） ──
      let finalFileIds = result.postprocessTargetIdsVersion === 1 ? result.savedFileIds || [] : []
      if (result.postprocessTargetIdsVersion !== 1) {
        taskLog('warn', task.id, task.account_id, task.platform,
          '转存后处理: 旧任务结果无法确认目标文件 ID，已跳过广告过滤和自动分享')
      }
      if (finalFileIds.length > 0) {
        const filtered = await runTaskOperation(task, '转存广告过滤', link.url, () => filterAdFiles(
          account, finalFileIds, result.savedFileNames || [],
          payload.targetDirId || '0', task, result.savedFilePaths,
        ))
        if (filtered === null) {
          // 所有文件都是广告，标记转存失败
          throwIfTaskCancelled(task)
          markTransferRecordFailed(recordId, '所有文件都包含广告关键词，已全部删除')
          failedCount++
          continue
        }
        finalFileIds = filtered
      }

      throwIfTaskCancelled(task)
      markTransferRecordSuccess(recordId, result.savedCount || 0)
      throwIfTaskCancelled(task)

      // ── 转存后自动分享（参考 xinyue-search 转存→分享一体化流程） ──
      if (payload.autoShare && finalFileIds.length > 0) {
        const retainedIds = new Set(finalFileIds)
        const finalFilePaths = result.savedFilePaths?.length === result.savedFileIds?.length
          ? result.savedFilePaths?.filter((_, i) => retainedIds.has(result.savedFileIds![i]))
          : undefined
        await runTaskOperation(task, '自动分享', link.url, () =>
          autoShareAfterTransfer(account, task, finalFileIds, payload.shareOptions, finalFilePaths, payload.targetDirId))
      } else if (payload.autoShare && finalFileIds.length === 0 && result.postprocessTargetIdsVersion === 1) {
        taskLog('warn', task.id, task.account_id, task.platform,
          '自动分享: 转存接口未返回已确认的目标文件 ID，已跳过分享')
      }
      completed++
      const progress = Math.round((completed / total) * 100)
      updateOwnedTaskProgress(task, progress, `转存成功: ${completed}/${total}`)
      taskLog('info', task.id, task.account_id, task.platform, `转存成功: ${link.url} (${result.savedCount || 0} 个文件)`)
    } catch (err) {
      if (err instanceof TaskScheduleDeferredError) throw err
      if (err instanceof TaskCancelledError) {
        markTransferRecordFailed(recordId, 'Task cancelled by user')
        throw err
      }
      const errorMsg = sanitizeError(err)
      markTransferRecordFailed(recordId, errorMsg)
      taskLog('error', task.id, task.account_id, task.platform, `转存失败: ${link.url} — ${errorMsg}`)
      failedCount++
      lastError = err
      // Continue processing remaining links — don't abort the batch
    }

    // 每个链接之间添加延迟，避免请求过于频繁（参考 BaiduPanFilesTransfers DELAY_SECONDS）
    if (completed + failedCount < total) {
      await new Promise((r) => setTimeout(r, TRANSFER_DELAY_MS))
    }
  }

  // After processing all links
  if (completed > 0) {
    throwIfTaskCancelled(task)
    invalidateFilesCacheParents(task.account_id, [payload.targetDirId || '0'])
  }
  if (failedCount > 0 && completed === 0) {
    // All links failed — throw to trigger retry or permanent failure
    throw lastError || new Error(`全部 ${failedCount} 个链接转存失败`)
  }
  if (failedCount > 0) {
    taskLog('warn', task.id, task.account_id, task.platform, `批量转存部分完成: ${completed} 成功, ${failedCount} 失败`)
    return { partial: true, summary: `${completed} 成功，${failedCount} 失败` }
  }
  if (payload.subscriptionSync) {
    markShareSubscriptionSynced(
      payload.subscriptionSync.subscriptionId,
      payload.subscriptionSync.signature,
      payload.subscriptionSync.seenFileIds,
    )
  }
  return {}
}
