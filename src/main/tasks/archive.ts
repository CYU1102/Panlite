import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ArchiveCompressTaskPayload, ArchiveExtractTaskPayload } from '../../shared/types'
import { cleanupTempDir, createArchive, extractArchive } from '../archive'
import { invalidateFilesCacheParents, type DbTask } from '../db'
import { chooseAvailableName, normalizeRelativePath, resolvePathInside, sanitizeFileName } from '../file-transfer'
import {
  dbTaskToAccount, ensureDownloadedPathInside, getAdapter, getTaskController, isTaskCancelled, runTaskOperation,
  sanitizeError, TaskCancelledError, taskLog, throwIfTaskCancelled, updateOwnedTaskProgress, type TaskRunOutcome,
} from '../task-execution'
import { guardTaskAdapterMutations } from '../task-operations'

function updateArchiveStage(task: DbTask, progress: number, message: string): void {
  throwIfTaskCancelled(task)
  const bounded = Math.max(0, Math.min(100, Math.round(progress)))
  updateOwnedTaskProgress(task, bounded, message)
}

export async function runArchiveExtractTask(task: DbTask): Promise<TaskRunOutcome> {
  const payload: ArchiveExtractTaskPayload = JSON.parse(task.payload)
  const account = dbTaskToAccount(task)
  if (!account) throw new Error('账号不存在')

  const adapter = guardTaskAdapterMutations(getAdapter(task.platform))
  if (!adapter.download) throw new Error(`${task.platform} 暂不支持下载压缩包`)

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panlite-archive-extract-'))
  const signal = getTaskController(task)?.signal
  try {
    updateArchiveStage(task, 0, '准备下载压缩包')
    const downloadResult = await adapter.download(account, payload.fileId, tempDir, {
      signal,
      fileName: sanitizeFileName(payload.fileName),
      onProgress: (progress) => {
        if (!signal?.aborted) updateArchiveStage(task, progress.percent * 0.4, `下载压缩包 (${progress.percent}%)`)
      },
    })
    throwIfTaskCancelled(task)
    if (!downloadResult.success || !downloadResult.localPath) {
      throw new Error(downloadResult.error || '压缩包下载失败')
    }

    const archivePath = ensureDownloadedPathInside(tempDir, downloadResult.localPath)
    updateArchiveStage(task, 40, '正在验证并解压')
    await extractArchive(
      archivePath,
      payload.options.targetDir,
      payload.options.password,
      payload.options.files,
      {
        signal,
        onProgress: (completed, total) => {
          const percent = total > 0 ? completed / total : Math.min(completed / 100, 0.95)
          updateArchiveStage(task, 40 + percent * 60, `正在解压 (${completed}${total > 0 ? `/${total}` : ''})`)
        },
      },
    )
    throwIfTaskCancelled(task)
    updateArchiveStage(task, 100, '解压完成')
    taskLog('info', task.id, task.account_id, task.platform, `解压完成: ${payload.fileName}`)
    return {}
  } finally {
    cleanupTempDir(tempDir)
  }
}

export async function runArchiveCompressTask(task: DbTask): Promise<TaskRunOutcome> {
  const payload: ArchiveCompressTaskPayload = JSON.parse(task.payload)
  const account = dbTaskToAccount(task)
  if (!account) throw new Error('账号不存在')

  const adapter = guardTaskAdapterMutations(getAdapter(task.platform))
  if (!adapter.download) throw new Error(`${task.platform} 暂不支持下载文件`)
  if (!adapter.upload) throw new Error(`${task.platform} 暂不支持上传压缩包`)
  if (!payload.files.length) throw new Error('没有可压缩的文件')

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panlite-archive-compress-'))
  const downloadDir = path.join(tempDir, 'files')
  fs.mkdirSync(downloadDir, { recursive: true })
  const signal = getTaskController(task)?.signal
  const totalBytes = payload.files.reduce((sum, file) => sum + Math.max(file.fileSize, 0), 0)
  let completedBytes = 0
  let downloadedCount = 0
  let failedCount = 0
  const failedNames: string[] = []
  const downloadedFiles: Array<{ relativePath: string; fullPath: string }> = []
  const allocatedPaths = new Set<string>()

  try {
    for (const file of payload.files) {
      throwIfTaskCancelled(task)
      const normalizedRelativePath = normalizeRelativePath(file.relativePath || file.fileName)
      const safeParts = normalizedRelativePath.split(/[\\/]/).filter(Boolean).map(sanitizeFileName)
      const relativeDirectory = safeParts.slice(0, -1).join('/')
      const baseName = safeParts[safeParts.length - 1] || sanitizeFileName(file.fileName)
      const safeName = chooseAvailableName(baseName, false, (candidate) => {
        const candidatePath = relativeDirectory ? `${relativeDirectory}/${candidate}` : candidate
        return allocatedPaths.has(candidatePath)
      })
      const archiveRelativePath = relativeDirectory ? `${relativeDirectory}/${safeName}` : safeName
      allocatedPaths.add(archiveRelativePath)
      const localTargetDir = relativeDirectory
        ? resolvePathInside(downloadDir, relativeDirectory)
        : downloadDir
      fs.mkdirSync(localTargetDir, { recursive: true })
      try {
        const result = await adapter.download!(account, file.downloadId, localTargetDir, {
          signal,
          fileName: safeName,
          onProgress: (progress) => {
            if (signal?.aborted) return
            const fileWeight = totalBytes > 0
              ? (completedBytes + Math.min(progress.loaded, Math.max(file.fileSize, 0))) / totalBytes
              : (downloadedCount + progress.percent / 100) / payload.files.length
            updateArchiveStage(task, fileWeight * 50, `下载待压缩文件: ${file.fileName} (${progress.percent}%)`)
          },
        })
        throwIfTaskCancelled(task)
        if (!result.success || !result.localPath) throw new Error(result.error || '下载失败')
        const localPath = ensureDownloadedPathInside(downloadDir, result.localPath)
        downloadedFiles.push({ relativePath: archiveRelativePath, fullPath: localPath })
        downloadedCount++
        completedBytes += Math.max(file.fileSize, 0)
        updateArchiveStage(task, totalBytes > 0 ? completedBytes / totalBytes * 50 : downloadedCount / payload.files.length * 50, `已下载 ${downloadedCount}/${payload.files.length} 个文件`)
      } catch (error) {
        if (error instanceof TaskCancelledError || signal?.aborted || isTaskCancelled(task)) throw error
        failedCount++
        failedNames.push(file.fileName)
        taskLog('error', task.id, task.account_id, task.platform, `压缩前下载失败: ${file.fileName} - ${sanitizeError(error)}`)
      }
    }

    if (downloadedFiles.length === 0) {
      throw new Error(`待压缩文件全部下载失败 (${failedCount}/${payload.files.length})`)
    }

    const extension = payload.format === 'tar' ? '.tar.gz' : '.zip'
    const archiveFileName = `${sanitizeFileName(payload.archiveName)}${extension}`
    const archivePath = path.join(tempDir, archiveFileName)
    updateArchiveStage(task, 50, `正在创建 ${payload.format.toUpperCase()} 压缩包`)
    await createArchive(downloadDir, archivePath, payload.format, downloadedFiles, {
      signal,
      onProgress: (completed, total) => {
        const ratio = total > 0 ? completed / total : Math.min(completed / downloadedFiles.length, 1)
        updateArchiveStage(task, 50 + ratio * 30, `正在压缩 (${completed}${total > 0 ? `/${total}` : ''})`)
      },
    })
    throwIfTaskCancelled(task)

    updateArchiveStage(task, 80, '正在上传压缩包')
    await runTaskOperation(task, '上传压缩包', payload.targetDirId, async () => {
      const uploadResult = await adapter.upload!(account, archivePath, payload.targetDirId, {
        signal,
        fileName: archiveFileName,
        onProgress: (progress) => {
          if (!signal?.aborted) updateArchiveStage(task, 80 + progress.percent * 0.2, `正在上传压缩包 (${progress.percent}%)`)
        },
      })
      throwIfTaskCancelled(task)
      if (!uploadResult.success) throw new Error(uploadResult.error || '压缩包上传失败')
    })

    invalidateFilesCacheParents(task.account_id, [payload.targetDirId])
    updateArchiveStage(task, 100, '压缩包已创建并上传')
    if (failedCount > 0) {
      const summary = `${downloadedCount} 个文件已压缩，${failedCount} 个下载失败: ${failedNames.slice(0, 5).join('、')}`
      taskLog('warn', task.id, task.account_id, task.platform, summary)
      return { partial: true, summary }
    }

    taskLog('info', task.id, task.account_id, task.platform, `压缩包创建完成: ${archiveFileName}`)
    return {}
  } finally {
    cleanupTempDir(tempDir)
  }
}
