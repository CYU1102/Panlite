import fs from 'fs'
import path from 'path'
import type { DownloadTaskPayload } from '../../shared/types'
import { formatFileSize } from '../../shared/utils'
import type { DbTask } from '../db'
import { assertSafeDownloadTarget, prepareSafeDownloadRoot } from '../download-target'
import { calculateTransferProgress, chooseAvailableName, normalizeConflictPolicy, resolvePathInside, sanitizeFileName } from '../file-transfer'
import {
  assertTaskDispatchAllowed, dbTaskToAccount, downloadTransferFile, finishedTransferKeys, getAdapter,
  getTaskController, isTaskCancelled, sanitizeError, saveTransferResult, TaskCancelledError, taskLog,
  throwIfTaskCancelled, updateOwnedTaskPayload, updateOwnedTaskProgress, type TaskRunOutcome,
} from '../task-execution'
import { guardTaskAdapterMutations } from '../task-operations'

export async function runDownloadTask(task: DbTask): Promise<TaskRunOutcome> {
  const payload: DownloadTaskPayload = JSON.parse(task.payload)
  const account = dbTaskToAccount(task)
  if (!account) throw new Error('账号不存在')

  const adapter = guardTaskAdapterMutations(getAdapter(task.platform))
  if (!adapter.download) {
    throw new Error(`${task.platform} 暂不支持下载功能`)
  }

  const conflictPolicy = normalizeConflictPolicy(payload.conflictPolicy, payload.overwrite)
  prepareSafeDownloadRoot(payload.targetDirPath)
  const expandedFiles: Array<{ fileId: string; fileName: string; fileSize: number; relativePath: string; key: string; sourceParentId?: string }> = []
  const resolvedRoots = payload.resolvedRoots ||= {}
  let discovered = 0

  const allocateTopRoot = (file: DownloadTaskPayload['files'][number]): string | null => {
    const persisted = resolvedRoots[file.fileId]
    if (persisted) return persisted
    const safeName = sanitizeFileName(file.fileName)
    const requestedPath = resolvePathInside(payload.targetDirPath, safeName)
    assertSafeDownloadTarget(payload.targetDirPath, requestedPath)
    let outputName = safeName
    if (fs.existsSync(requestedPath)) {
      if (conflictPolicy === 'skip') return null
      if (conflictPolicy === 'rename') {
        outputName = chooseAvailableName(safeName, file.isDir, (candidate) => fs.existsSync(resolvePathInside(payload.targetDirPath, candidate)))
      } else if (file.isDir && !fs.statSync(requestedPath).isDirectory()) {
        throw new Error(`无法用目录安全覆盖本地文件，请先更名: ${safeName}`)
      } else if (!file.isDir && fs.statSync(requestedPath).isDirectory()) {
        throw new Error(`无法用文件覆盖本地目录: ${safeName}`)
      }
    }
    resolvedRoots[file.fileId] = outputName
    updateOwnedTaskPayload(task, payload)
    return outputName
  }

  const walkDirectory = async (directoryId: string, relativeDir: string, ancestors: Set<string>): Promise<void> => {
    throwIfTaskCancelled(task)
    if (ancestors.has(directoryId)) throw new Error('云端目录结构包含循环引用')
    const nextAncestors = new Set(ancestors).add(directoryId)
    const localDir = resolvePathInside(payload.targetDirPath, relativeDir)
    assertSafeDownloadTarget(payload.targetDirPath, localDir)
    if (fs.existsSync(localDir) && !fs.statSync(localDir).isDirectory()) {
      throw new Error(`本地目录路径已被文件占用，请先更名: ${relativeDir}`)
    }
    fs.mkdirSync(localDir, { recursive: true })
    assertSafeDownloadTarget(payload.targetDirPath, localDir)
    const entries = (await adapter.listFiles(account, directoryId)).files
    throwIfTaskCancelled(task)
    const allocated = new Set<string>()
    for (const entry of entries) {
      if (++discovered > 10_000) throw new Error('单次目录下载最多包含 10000 个项目')
      let safeName = sanitizeFileName(entry.name)
      safeName = chooseAvailableName(safeName, entry.isDir, (candidate) => allocated.has(candidate))
      allocated.add(safeName)
      const childRelative = path.join(relativeDir, safeName)
      if (entry.isDir) {
        await walkDirectory(entry.id, childRelative, nextAncestors)
      } else {
        expandedFiles.push({ fileId: entry.id, fileName: entry.name, fileSize: entry.size || 0, relativePath: childRelative, key: `${entry.id}:${childRelative}`, sourceParentId: directoryId })
      }
    }
  }

  for (const file of payload.files) {
    throwIfTaskCancelled(task)
    const relativeRoot = allocateTopRoot(file)
    if (!relativeRoot) {
      saveTransferResult(task, payload, { key: file.fileId, name: file.fileName, status: 'skipped' })
      continue
    }
    if (file.isDir) {
      await walkDirectory(file.fileId, relativeRoot, new Set())
    } else {
      expandedFiles.push({ ...file, relativePath: relativeRoot, key: `${file.fileId}:${relativeRoot}` })
    }
  }

  const totalFiles = expandedFiles.length
  const totalSize = expandedFiles.reduce((sum, f) => sum + f.fileSize, 0)
  const finishedKeys = finishedTransferKeys(payload)
  let completedFiles = expandedFiles.filter((file) => finishedKeys.has(file.key)).length
  let completedSize = expandedFiles.filter((file) => finishedKeys.has(file.key)).reduce((sum, file) => sum + file.fileSize, 0)
  let failedCount = 0
  let lastError: Error | null = null

  taskLog('info', task.id, task.account_id, task.platform, `开始下载 ${totalFiles} 个文件，总大小: ${formatFileSize(totalSize)}`)

  for (const file of expandedFiles) {
    assertTaskDispatchAllowed(task)
    throwIfTaskCancelled(task)
    if (finishedKeys.has(file.key)) continue
    try {
      let localPath = resolvePathInside(payload.targetDirPath, file.relativePath)
      assertSafeDownloadTarget(payload.targetDirPath, localPath)
      if (fs.existsSync(localPath)) {
        if (conflictPolicy === 'skip') {
          completedFiles++
          completedSize += file.fileSize
          saveTransferResult(task, payload, { key: file.key, name: file.fileName, status: 'skipped', outputPath: localPath })
          continue
        }
        if (conflictPolicy === 'rename') {
          const parentDir = path.dirname(localPath)
          const renamed = chooseAvailableName(path.basename(localPath), false, (candidate) => fs.existsSync(path.join(parentDir, candidate)))
          localPath = resolvePathInside(payload.targetDirPath, path.join(path.dirname(file.relativePath), renamed))
        } else if (fs.statSync(localPath).isDirectory()) {
          throw new Error(`无法用文件覆盖本地目录: ${file.relativePath}`)
        }
      }
      fs.mkdirSync(path.dirname(localPath), { recursive: true })
      assertSafeDownloadTarget(payload.targetDirPath, localPath)
      taskLog('info', task.id, task.account_id, task.platform, `正在下载: ${file.relativePath} (${formatFileSize(file.fileSize)})`)

      const downloadSignal = getTaskController(task)?.signal
      const downloadProgress = (progress: { loaded: number; percent: number }) => {
        if (isTaskCancelled(task)) return
        const totalProgress = calculateTransferProgress({
          completedBytes: completedSize,
          currentLoaded: Math.min(progress.loaded, file.fileSize),
          totalBytes: totalSize,
          completedFiles,
          currentPercent: progress.percent,
          totalFiles,
        })

        updateOwnedTaskProgress(task, totalProgress, `正在下载: ${file.fileName} (${progress.percent}%)`)
      }

      await downloadTransferFile({
        task,
        account,
        adapter,
        fileId: file.fileId,
        localPath,
        fileSize: file.fileSize,
        targetRoot: payload.targetDirPath,
        overwrite: conflictPolicy === 'overwrite',
        sourceParentId: file.sourceParentId,
        signal: downloadSignal,
        onProgress: (progress) => downloadProgress({ loaded: progress.loaded, percent: progress.percent }),
      })
      throwIfTaskCancelled(task)

      completedFiles++
      completedSize += file.fileSize
      saveTransferResult(task, payload, { key: file.key, name: file.fileName, status: 'success', outputPath: localPath })
      taskLog('info', task.id, task.account_id, task.platform, `下载成功: ${file.fileName} -> ${localPath}`)
    } catch (err) {
      if (err instanceof TaskCancelledError) throw err
      failedCount++
      lastError = err instanceof Error ? err : new Error(String(err))
      saveTransferResult(task, payload, { key: file.key, name: file.fileName, status: 'failed', error: sanitizeError(err) })
      taskLog('error', task.id, task.account_id, task.platform, `下载异常: ${file.fileName} - ${sanitizeError(err)}`)
      // 继续处理其他文件，不中断
    }
  }

  // 更新最终进度
  updateOwnedTaskProgress(task, 100, `下载完成: ${completedFiles}/${totalFiles} 个文件`)

  if (failedCount > 0 && completedFiles === 0) {
    // 全部失败
    throw lastError || new Error(`全部 ${failedCount} 个文件下载失败`)
  }

  if (failedCount > 0) {
    taskLog('warn', task.id, task.account_id, task.platform, `批量下载部分完成: ${completedFiles} 成功, ${failedCount} 失败`)
    return { partial: true, summary: `${completedFiles} 成功/跳过，${failedCount} 失败` }
  }

  taskLog('info', task.id, task.account_id, task.platform, `下载任务完成: ${completedFiles}/${totalFiles} 个文件`)
  return {}
}
