import path from 'path'
import type { FileItem, UploadTaskPayload } from '../../shared/types'
import { formatFileSize } from '../../shared/utils'
import { invalidateFilesCacheParents, type DbTask } from '../db'
import { calculateTransferProgress, chooseAvailableName, normalizeConflictPolicy, normalizeRelativePath } from '../file-transfer'
import {
  dbTaskToAccount, finishedTransferKeys, getAdapter, getTaskController, isTaskCancelled,
  runTaskOperation, sanitizeError, saveTransferResult, TaskCancelledError, taskLog,
  throwIfTaskCancelled, updateOwnedTaskPayload, updateOwnedTaskProgress, type TaskRunOutcome,
} from '../task-execution'
import { guardTaskAdapterMutations } from '../task-operations'
import { uploadPreservingExisting, withUploadReplacementLock } from '../upload-replacement'

export async function runUploadTask(task: DbTask): Promise<TaskRunOutcome> {
  const payload: UploadTaskPayload = JSON.parse(task.payload)
  const account = dbTaskToAccount(task)
  if (!account) throw new Error('账号不存在')

  const adapter = guardTaskAdapterMutations(getAdapter(task.platform))
  if (!adapter.upload) {
    throw new Error(`${task.platform} 暂不支持上传功能`)
  }

  const totalFiles = payload.files.length
  const totalSize = payload.files.reduce((sum, f) => sum + f.fileSize, 0)
  const finishedKeys = finishedTransferKeys(payload)
  let completedFiles = payload.files.filter((file) => finishedKeys.has(file.localPath)).length
  let completedSize = payload.files.filter((file) => finishedKeys.has(file.localPath)).reduce((sum, file) => sum + file.fileSize, 0)
  let failedCount = 0
  let lastError: Error | null = null
  const conflictPolicy = normalizeConflictPolicy(payload.conflictPolicy, payload.overwrite)
  const directoryIds = new Map<string, string>(Object.entries(payload.remoteDirectoryIds || {}))
  const remoteEntries = new Map<string, FileItem[]>()

  const getEntries = async (parentId: string): Promise<FileItem[]> => {
    throwIfTaskCancelled(task)
    let entries = remoteEntries.get(parentId)
    if (!entries) {
      entries = (await adapter.listFiles(account, parentId)).files
      throwIfTaskCancelled(task)
      remoteEntries.set(parentId, entries)
    }
    return entries
  }

  const ensureDirectory = async (relativeDir: string): Promise<string | null> => {
    if (!relativeDir || relativeDir === '.') return payload.targetDirId
    const normalized = normalizeRelativePath(relativeDir)
    const parts = normalized.split(path.sep)
    let parentId = payload.targetDirId
    let requestedPath = ''
    for (const segment of parts) {
      requestedPath = requestedPath ? path.join(requestedPath, segment) : segment
      const cachedId = directoryIds.get(requestedPath)
      if (cachedId) {
        parentId = cachedId
        continue
      }

      const resolvedParent = await runTaskOperation(task, '创建目录', requestedPath, async () => {
        const entries = await getEntries(parentId)
        throwIfTaskCancelled(task)
        let actualName = segment
        const existing = entries.find((entry) => entry.name === actualName)
        if (existing?.isDir) {
          if (conflictPolicy === 'rename') {
            actualName = chooseAvailableName(actualName, true, (candidate) => entries.some((entry) => entry.name === candidate))
            throwIfTaskCancelled(task)
            const created = await adapter.mkdir(account, parentId, actualName)
            throwIfTaskCancelled(task)
            entries.push(created)
            parentId = created.id
          } else {
            parentId = existing.id
          }
        } else {
          if (existing && conflictPolicy === 'skip') return null
          if (existing && conflictPolicy === 'overwrite') {
            throw new Error(`无法用目录安全覆盖远端文件，请先更名或选择重命名上传: ${requestedPath}`)
          } else if (existing || conflictPolicy === 'rename') {
            actualName = chooseAvailableName(actualName, true, (candidate) => entries.some((entry) => entry.name === candidate))
          }
          throwIfTaskCancelled(task)
          const created = await adapter.mkdir(account, parentId, actualName)
          throwIfTaskCancelled(task)
          entries.push(created)
          parentId = created.id
        }
        return parentId
      })
      if (!resolvedParent) return null
      parentId = resolvedParent
      directoryIds.set(requestedPath, parentId)
      payload.remoteDirectoryIds = Object.fromEntries(directoryIds)
      updateOwnedTaskPayload(task, payload)
    }
    return parentId
  }

  taskLog('info', task.id, task.account_id, task.platform, `开始上传 ${totalFiles} 个文件，总大小: ${formatFileSize(totalSize)}`)

  for (const file of payload.files) {
    throwIfTaskCancelled(task)
    const key = file.localPath
    if (finishedKeys.has(key)) continue
    try {
      await runTaskOperation(task, '上传文件', key, async () => {
        const relativePath = normalizeRelativePath(file.relativePath || file.fileName)
        const remoteDirId = await ensureDirectory(path.dirname(relativePath))
        if (!remoteDirId) {
          completedFiles++
          completedSize += file.fileSize
          saveTransferResult(task, payload, { key, name: file.fileName, status: 'skipped' })
          taskLog('warn', task.id, task.account_id, task.platform, `跳过上传（目录冲突）: ${relativePath}`)
          return
        }

        const entries = await getEntries(remoteDirId)
        let uploadName = path.basename(relativePath)
        const existing = entries.find((entry) => entry.name === uploadName)
        if (existing) {
          if (conflictPolicy === 'skip') {
            completedFiles++
            completedSize += file.fileSize
            saveTransferResult(task, payload, { key, name: file.fileName, status: 'skipped' })
            taskLog('warn', task.id, task.account_id, task.platform, `跳过同名文件: ${relativePath}`)
            return
          }
          if (conflictPolicy === 'overwrite') {
            if (existing.isDir) throw new Error(`无法用文件覆盖远端目录: ${relativePath}`)
          } else {
            uploadName = chooseAvailableName(uploadName, false, (candidate) => entries.some((entry) => entry.name === candidate))
          }
        }

        taskLog('info', task.id, task.account_id, task.platform, `正在上传: ${relativePath} (${formatFileSize(file.fileSize)})`)

        const uploadOptions = {
          signal: getTaskController(task)?.signal,
          fileName: uploadName,
          overwrite: false,
          onProgress: (progress: { loaded: number; percent: number; speed: number }) => {
            if (isTaskCancelled(task)) return
            const totalProgress = calculateTransferProgress({
              completedBytes: completedSize,
              currentLoaded: Math.min(progress.loaded, file.fileSize),
              totalBytes: totalSize,
              completedFiles,
              currentPercent: progress.percent,
              totalFiles,
            })

            updateOwnedTaskProgress(task, totalProgress, `正在上传: ${file.fileName} (${progress.percent}%)`)
          },
        }
        const result = existing && conflictPolicy === 'overwrite'
          ? await withUploadReplacementLock(JSON.stringify([account.id, remoteDirId, uploadName]), () => uploadPreservingExisting({
            adapter, account, localPath: file.localPath, parentId: remoteDirId, existing, expectedSize: file.fileSize, uploadOptions,
            assertActive: () => throwIfTaskCancelled(task),
            onPreserved: (backupName, temporaryName) => taskLog('info', task.id, task.account_id, task.platform,
              `安全替换预留名称：原内容保留名 ${backupName}，临时上传名 ${temporaryName}；中断时请核对这些文件`),
            onCleanupError: backupName => taskLog('warn', task.id, task.account_id, task.platform,
              `新文件已确认发布；原文件保留副本 ${backupName} 未清理，请核对后手动处理`),
            onUnverified: backupName => taskLog('warn', task.id, task.account_id, task.platform,
              `缺少可比较的内容哈希，原文件保留副本 ${backupName} 已保留，请核对后手动处理`),
          }))
          : await adapter.upload!(account, file.localPath, remoteDirId, uploadOptions)
        throwIfTaskCancelled(task)

        if (result.success) {
          completedFiles++
          completedSize += file.fileSize
          if (existing && conflictPolicy === 'overwrite') entries.splice(entries.indexOf(existing), 1)
          entries.push({ id: result.fileId || `uploaded:${key}`, parentId: remoteDirId, name: uploadName, isDir: false, size: file.fileSize, createdAt: Date.now(), updatedAt: Date.now(), platform: account.platform, accountId: account.id })
          saveTransferResult(task, payload, { key, name: file.fileName, status: 'success', outputPath: path.join(path.dirname(relativePath), uploadName) })
          taskLog('info', task.id, task.account_id, task.platform, `上传成功: ${relativePath} -> ${result.fileId || 'unknown'}`)
        } else {
          throw new Error(result.error || '上传失败')
        }
      })
    } catch (err) {
      if (err instanceof TaskCancelledError) throw err
      failedCount++
      lastError = err instanceof Error ? err : new Error(String(err))
      saveTransferResult(task, payload, { key, name: file.fileName, status: 'failed', error: sanitizeError(err) })
      taskLog('error', task.id, task.account_id, task.platform, `上传异常: ${file.fileName} - ${sanitizeError(err)}`)
      // 继续处理其他文件，不中断
    }
  }

  // 更新最终进度
  throwIfTaskCancelled(task)
  invalidateFilesCacheParents(task.account_id, [payload.targetDirId])
  updateOwnedTaskProgress(task, 100, `上传完成: ${completedFiles}/${totalFiles} 个文件`)

  if (failedCount > 0 && completedFiles === 0) {
    // 全部失败
    throw lastError || new Error(`全部 ${failedCount} 个文件上传失败`)
  }

  if (failedCount > 0) {
    taskLog('warn', task.id, task.account_id, task.platform, `批量上传部分完成: ${completedFiles} 成功, ${failedCount} 失败`)
    return { partial: true, summary: `${completedFiles} 成功/跳过，${failedCount} 失败` }
  }

  taskLog('info', task.id, task.account_id, task.platform, `上传任务完成: ${completedFiles}/${totalFiles} 个文件`)
  return {}
}
