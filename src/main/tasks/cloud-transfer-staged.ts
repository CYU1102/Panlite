import fs from 'fs'
import path from 'path'
import type { DriveAdapter } from '../../adapters/base'
import { extractSourceHash } from '../../shared/cloud-transfer'
import type { CloudTransferTaskPayload, DriveAccount, FileItem } from '../../shared/types'
import { formatFileSize } from '../../shared/utils'
import { cleanupTempDir } from '../archive'
import { RateLimiter } from '../chunked-download'
import { invalidateFilesCacheParents, type DbTask } from '../db'
import { chooseAvailableName, normalizeRelativePath, resolvePathInside, sanitizeFileName } from '../file-transfer'
import { ResumableSourceChangedError } from '../resumable-download'
import {
  TaskCancelledError,
  downloadTransferFile,
  ensureDownloadedPathInside,
  finishedTransferKeys,
  getTaskController,
  runTaskOperation,
  sanitizeError,
  saveTransferResult,
  taskLog,
  throwIfTaskCancelled,
  updateOwnedTaskPayload,
  updateOwnedTaskProgress,
  type TaskRunOutcome,
} from '../task-execution'
import { uncertainTaskOperation } from '../task-operations'
import { getTransferTempRoot, verifyDownloadedFile } from '../transfer-file-download'
import { getTransferRuntimeSettings } from '../transfer-runtime'

interface ExpandedCloudDirectory {
  relativePath: string
  key: string
}

interface ExpandedCloudFile {
  fileId: string
  fileName: string
  fileSize: number
  relativePath: string
  key: string
  sourceParentId?: string
  hash?: { algorithm: 'md5' | 'sha1'; value: string }
}

function cloudTransferHasSkippedAncestor(relativePath: string, skippedDirectories: Set<string>): boolean {
  let parent = path.dirname(relativePath)
  while (parent && parent !== '.') {
    if (skippedDirectories.has(parent)) return true
    parent = path.dirname(parent)
  }
  return false
}

async function expandCloudTransferFiles(
  task: DbTask,
  payload: CloudTransferTaskPayload,
  sourceAdapter: DriveAdapter,
  sourceAccount: DriveAccount,
): Promise<{ directories: ExpandedCloudDirectory[]; files: ExpandedCloudFile[] }> {
  const directories: ExpandedCloudDirectory[] = []
  const files: ExpandedCloudFile[] = []
  let discovered = 0

  const walkDirectory = async (directoryId: string, relativePath: string, ancestors: Set<string>): Promise<void> => {
    throwIfTaskCancelled(task)
    if (ancestors.has(directoryId)) throw new Error('云端目录结构包含循环引用')
    if (++discovered > 10_000) throw new Error('单次迁移最多包含 10000 个项目')
    directories.push({ relativePath, key: `dir:${relativePath}` })
    const listing = await sourceAdapter.listFiles(sourceAccount, directoryId)
    throwIfTaskCancelled(task)
    if (listing.hasMore !== false) throw new Error('源目录未完整列出，无法安全执行迁移')
    const entries = listing.files
    const allocated = new Set<string>()
    const nextAncestors = new Set(ancestors).add(directoryId)
    for (const entry of entries) {
      const safeName = chooseAvailableName(sanitizeFileName(entry.name), entry.isDir, (candidate) => allocated.has(candidate))
      allocated.add(safeName)
      const childPath = path.join(relativePath, safeName)
      if (entry.isDir) {
        await walkDirectory(entry.id, childPath, nextAncestors)
      } else {
        if (++discovered > 10_000) throw new Error('单次迁移最多包含 10000 个项目')
        files.push({
          fileId: entry.id,
          fileName: entry.name,
          fileSize: Math.max(0, Number(entry.size) || 0),
          relativePath: childPath,
          key: `file:${entry.id}:${childPath}`,
          hash: extractSourceHash(sourceAccount.platform, entry.raw),
          sourceParentId: directoryId,
        })
      }
    }
  }

  for (const item of payload.files) {
    throwIfTaskCancelled(task)
    const rootName = sanitizeFileName(item.fileName)
    if (item.isDir) {
      await walkDirectory(item.fileId, rootName, new Set())
    } else {
      if (++discovered > 10_000) throw new Error('单次迁移最多包含 10000 个项目')
      files.push({
        fileId: item.fileId,
        fileName: item.fileName,
        fileSize: Math.max(0, Number(item.fileSize) || 0),
        relativePath: rootName,
        key: `file:${item.fileId}:${rootName}`,
        hash: item.hash ?? extractSourceHash(sourceAccount.platform, (item as { raw?: unknown }).raw),
      })
    }
  }

  return { directories, files }
}

export async function runStagedCloudTransferTask(
  task: DbTask,
  payload: CloudTransferTaskPayload,
  sourceAccount: DriveAccount,
  targetAccount: DriveAccount,
  sourceAdapter: DriveAdapter,
  targetAdapter: DriveAdapter,
): Promise<TaskRunOutcome> {
  if (!sourceAdapter.download) throw new Error(`${sourceAccount.platform} 暂不支持下载功能`)
  if (!targetAdapter.upload) throw new Error(`${targetAccount.platform} 暂不支持上传功能`)
  const uploadToTarget = targetAdapter.upload.bind(targetAdapter)

  const expanded = await expandCloudTransferFiles(task, payload, sourceAdapter, sourceAccount)
  // 临时目录可配置；按最大单文件预估占用，空间不足直接报错而不是传一半失败
  const tempRoot = getTransferTempRoot()
  const peakFileBytes = expanded.files.reduce((max, item) => Math.max(max, item.fileSize), 0)
  if (peakFileBytes > 0) {
    try {
      const stats = fs.statfsSync(tempRoot)
      const freeBytes = stats.bsize * stats.bavail
      if (freeBytes < peakFileBytes * 1.2) {
        throw new Error(`临时目录空间不足（${tempRoot}）：迁移最大单文件需约 ${formatFileSize(peakFileBytes)}，剩余仅 ${formatFileSize(freeBytes)}。可在设置中更换传输临时目录`)
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('临时目录空间不足')) throw error
      // statfs 在部分文件系统上不可用时跳过预检
    }
  }
  const tempDir = fs.mkdtempSync(path.join(tempRoot, 'panlite-cloud-transfer-'))
  const allWork = [...expanded.directories.map((item) => item.key), ...expanded.files.map((item) => item.key)]
  const finishedKeys = finishedTransferKeys(payload)
  let completedWork = allWork.filter((key) => finishedKeys.has(key)).length
  let completedBytes = expanded.files
    .filter((item) => finishedKeys.has(item.key))
    .reduce((sum, item) => sum + item.fileSize, 0)
  const totalBytes = expanded.files.reduce((sum, item) => sum + item.fileSize, 0)
  let failedCount = 0
  let lastError: Error | null = null
  const skippedDirectories = new Set<string>()
  const targetEntries = new Map<string, FileItem[]>()
  const directoryIds = new Map<string, string>(Object.entries(payload.remoteDirectoryIds || {}))

  const getTargetEntries = async (parentId: string): Promise<FileItem[]> => {
    throwIfTaskCancelled(task)
    let entries = targetEntries.get(parentId)
    if (!entries) {
      const listing = await targetAdapter.listFiles(targetAccount, parentId)
      throwIfTaskCancelled(task)
      if (listing.hasMore !== false) throw new Error('目标目录未完整列出，无法安全执行迁移')
      entries = listing.files
      targetEntries.set(parentId, entries)
    }
    return entries
  }

  const ensureTargetDirectory = async (relativeDir: string): Promise<string | null> => {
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
        const entries = await getTargetEntries(parentId)
        throwIfTaskCancelled(task)
        let actualName = segment
        const existing = entries.find((entry) => entry.name === actualName)
        if (existing?.isDir) {
          if (payload.conflictPolicy === 'rename') {
            actualName = chooseAvailableName(actualName, true, (candidate) => entries.some((entry) => entry.name === candidate))
            throwIfTaskCancelled(task)
            const created = await targetAdapter.mkdir(targetAccount, parentId, actualName)
            throwIfTaskCancelled(task)
            entries.push(created)
            parentId = created.id
          } else {
            parentId = existing.id
          }
        } else {
          if (existing && payload.conflictPolicy === 'skip') return null
          if (existing && payload.conflictPolicy === 'overwrite') {
            throw new Error(`无法用目录安全覆盖远端文件，请选择自动重命名或跳过: ${requestedPath}`)
          } else if (existing || payload.conflictPolicy === 'rename') {
            actualName = chooseAvailableName(actualName, true, (candidate) => entries.some((entry) => entry.name === candidate))
          }
          throwIfTaskCancelled(task)
          const created = await targetAdapter.mkdir(targetAccount, parentId, actualName)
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

  const updateProgress = (file: ExpandedCloudFile, phase: 'download' | 'upload', percent: number, speed = 0): void => {
    const fraction = phase === 'download' ? percent / 200 : 0.5 + percent / 200
    if (!totalBytes && !allWork.length) return
    const ratio = totalBytes > 0 ? (completedBytes + file.fileSize * fraction) / totalBytes : (completedWork + fraction) / allWork.length
    const speedText = speed > 0 ? ` · ${formatFileSize(speed)}/s` : ''
    updateOwnedTaskProgress(task, Math.min(99, Math.round(ratio * 100)), `${phase === 'download' ? '官方下载' : '官方上传'}: ${file.fileName} (${Math.round(percent)}%${speedText})`)
  }

  try {
    taskLog('info', task.id, task.account_id, task.platform,
      `开始迁移: ${sourceAccount.nickname} → ${targetAccount.nickname}，${expanded.files.length} 个文件`)

    for (const directory of expanded.directories) {
      throwIfTaskCancelled(task)
      if (finishedKeys.has(directory.key)) continue
      if (cloudTransferHasSkippedAncestor(directory.relativePath, skippedDirectories)) {
        skippedDirectories.add(directory.relativePath)
        saveTransferResult(task, payload, { key: directory.key, name: path.basename(directory.relativePath), status: 'skipped' })
        completedWork++
        continue
      }
      try {
        await runTaskOperation(task, '迁移目录', directory.key, async () => {
          const targetId = await ensureTargetDirectory(directory.relativePath)
          if (!targetId) skippedDirectories.add(directory.relativePath)
          saveTransferResult(task, payload, { key: directory.key, name: path.basename(directory.relativePath), status: targetId ? 'success' : 'skipped' })
          completedWork++
        })
      } catch (err) {
        if (err instanceof TaskCancelledError) throw err
        failedCount++
        lastError = err instanceof Error ? err : new Error(String(err))
        saveTransferResult(task, payload, { key: directory.key, name: path.basename(directory.relativePath), status: 'failed', error: sanitizeError(err) })
        taskLog('error', task.id, task.account_id, task.platform, `创建目标目录失败: ${directory.relativePath} — ${sanitizeError(err)}`)
      }
      updateOwnedTaskProgress(task, Math.min(99, Math.round((completedWork / allWork.length) * 100)))
    }

    // 多文件并发：每个 worker 从队列取文件；同一目标目录的"建目录/冲突处理"串行化避免竞态
    const settings = getTransferRuntimeSettings()
    const fileQueue = [...expanded.files]
    const dirLocks = new Map<string, Promise<unknown>>()
    const withDirLock = async <T>(dirKey: string, fn: () => Promise<T>): Promise<T> => {
      const previous = dirLocks.get(dirKey) ?? Promise.resolve()
      // Keep the rejection visible to the worker. Swallowing it here turns a
      // real mkdir/conflict error into an undefined result and hides the cause.
      const run = previous.then(fn, fn)
      dirLocks.set(dirKey, run)
      return run
    }
    const sharedLimiter = settings.speedLimitBps > 0 ? new RateLimiter(settings.speedLimitBps) : undefined
    let queueCursor = 0

    const runStagedWorker = async (): Promise<void> => {
      while (true) {
        throwIfTaskCancelled(task)
        const cursor = queueCursor++
        if (cursor >= fileQueue.length) return
        const file = fileQueue[cursor]
        if (finishedKeys.has(file.key)) continue
        if (cloudTransferHasSkippedAncestor(file.relativePath, skippedDirectories)) {
          saveTransferResult(task, payload, { key: file.key, name: file.fileName, status: 'skipped' })
          completedWork++
          completedBytes += file.fileSize
          continue
        }

        const localPath = resolvePathInside(tempDir, file.relativePath)
        let downloadedPath = localPath
        try {
          await runTaskOperation(task, '迁移文件', file.key, async () => {
            const relativeDir = path.dirname(file.relativePath)
            // 同目录的建目录/冲突处理串行化；名字先登记占位，避免并发 worker 取到同名
            const resolved = await withDirLock(relativeDir, async () => {
              throwIfTaskCancelled(task)
              const targetDirId = await ensureTargetDirectory(relativeDir)
              if (!targetDirId) return { skip: true as const }
              const entries = await getTargetEntries(targetDirId)
              let uploadName = sanitizeFileName(path.basename(file.relativePath))
              const existing = entries.find((entry) => entry.name === uploadName)
              if (existing) {
                if (payload.conflictPolicy === 'skip') return { skip: true as const }
                if (payload.conflictPolicy === 'overwrite') {
                  if (existing.isDir) throw new Error(`无法用文件覆盖远端目录: ${file.relativePath}`)
                  if (sourceAccount.id === targetAccount.id && existing.id === file.fileId) {
                    throw new Error('不能在原目录中覆盖迁移源文件')
                  }
                  throw new Error('此迁移入口无法安全覆盖已有文件，请选择自动重命名、跳过或使用迁移计划')
                } else {
                  uploadName = chooseAvailableName(uploadName, false, (candidate) => entries.some((entry) => entry.name === candidate))
                }
              }
              const beforeIds = new Set(entries.map(entry => entry.id))
              entries.push({ id: `pending:${file.key}`, parentId: targetDirId, name: uploadName, isDir: false, size: file.fileSize, createdAt: Date.now(), updatedAt: Date.now(), platform: targetAccount.platform, accountId: targetAccount.id })
              return { skip: false as const, targetDirId, uploadName, beforeIds }
            })
            if (resolved.skip) {
              saveTransferResult(task, payload, { key: file.key, name: file.fileName, status: 'skipped' })
              completedWork++
              completedBytes += file.fileSize
              return
            }
            const { targetDirId, uploadName, beforeIds } = resolved

            throwIfTaskCancelled(task)
            fs.mkdirSync(path.dirname(localPath), { recursive: true })
            taskLog('info', task.id, task.account_id, task.platform, `调用 ${sourceAccount.platform} 官方下载接口: ${file.relativePath}`)
            // 下载 + 内容校验；校验失败（截断/损坏）自动重下一次，仍失败才判该文件失败
            for (let attempt = 1; attempt <= 2; attempt++) {
              try {
                await downloadTransferFile({
                  task,
                  account: sourceAccount,
                  adapter: sourceAdapter,
                  fileId: file.fileId,
                  localPath,
                  fileSize: file.fileSize,
                  sourceParentId: file.sourceParentId,
                  expectedHash: file.hash,
                  signal: getTaskController(task)?.signal,
                  limiter: sharedLimiter,
                  onProgress: (progress) => {
                    const percent = progress.percent > 0
                      ? progress.percent
                      : file.fileSize > 0 ? progress.loaded / file.fileSize * 100 : 0
                    updateProgress(file, 'download', Math.min(100, percent), progress.speed)
                  },
                })
                downloadedPath = ensureDownloadedPathInside(tempDir, localPath)
                await verifyDownloadedFile(downloadedPath, file.fileSize, file.hash)
                break
              } catch (error) {
                if (error instanceof TaskCancelledError || error instanceof ResumableSourceChangedError) throw error
                try { fs.rmSync(localPath, { force: true }) } catch { /* ignore */ }
                downloadedPath = localPath
                if (attempt === 2) throw error
                taskLog('warn', task.id, task.account_id, task.platform, `下载校验失败，自动重试: ${file.relativePath} — ${sanitizeError(error)}`)
              }
            }
            throwIfTaskCancelled(task)
            const uploadResult = await uploadToTarget(targetAccount, downloadedPath, targetDirId, {
              signal: getTaskController(task)?.signal,
              fileName: uploadName,
              overwrite: false,
              onProgress: (progress) => {
                const percent = progress.percent > 0
                  ? progress.percent
                  : file.fileSize > 0 ? progress.loaded / file.fileSize * 100 : 0
                updateProgress(file, 'upload', Math.min(100, percent), progress.speed)
              },
            })
            throwIfTaskCancelled(task)
            if (!uploadResult.success) throw new Error(uploadResult.error || '上传失败')

            if (!uploadResult.fileId || beforeIds.has(uploadResult.fileId)) throw uncertainTaskOperation('迁移上传：平台未返回可确认的新文件标识')
            // 部分网盘（如 UC/夸克秒传）在返回 fileId 后目录索引存在短暂最终一致性延迟，短退避回读核对避免误判失败
            const verifyDelays = process.env.VITEST ? [10, 20, 30] : [250, 500, 1000, 1500]
            let confirmed = await targetAdapter.listFiles(targetAccount, targetDirId)
            throwIfTaskCancelled(task)
            for (const delay of verifyDelays) {
              if (confirmed.hasMore !== false || confirmed.files.some(entry => entry.name === uploadName)) break
              await new Promise(resolve => setTimeout(resolve, delay))
              throwIfTaskCancelled(task)
              confirmed = await targetAdapter.listFiles(targetAccount, targetDirId)
              throwIfTaskCancelled(task)
            }
            if (confirmed.hasMore !== false) throw uncertainTaskOperation('迁移上传：目标目录未完整列出')
            const matches = confirmed.files.filter(entry => entry.id === uploadResult.fileId && entry.name === uploadName && !entry.isDir && entry.size === file.fileSize)
            if (matches.length !== 1 || confirmed.files.filter(entry => entry.name === uploadName).length !== 1) throw uncertainTaskOperation('迁移上传：无法确认目标文件身份')
            const verified = matches[0]
            const targetHash = extractSourceHash(targetAccount.platform, verified.raw)
            if (file.hash && targetHash && file.hash.algorithm === targetHash.algorithm && file.hash.value.toLowerCase() !== targetHash.value.toLowerCase()) {
              throw uncertainTaskOperation('迁移上传：目标内容哈希不一致')
            }
            if (!file.hash || !targetHash || file.hash.algorithm !== targetHash.algorithm) {
              taskLog('warn', task.id, task.account_id, task.platform, `目标文件缺少可比较的内容哈希，需人工核对: ${file.relativePath}`)
            }
            const entries = await getTargetEntries(targetDirId)
            throwIfTaskCancelled(task)
            const pendingId = `pending:${file.key}`
            const placeholderIndex = entries.findIndex((entry) => entry.id === pendingId)
            if (placeholderIndex >= 0) entries.splice(placeholderIndex, 1, verified)
            else entries.push(verified)
            saveTransferResult(task, payload, { key: file.key, name: file.fileName, status: 'success', outputPath: path.join(relativeDir, uploadName) })
            completedWork++
            completedBytes += file.fileSize
            taskLog('info', task.id, task.account_id, task.platform, `迁移成功: ${file.relativePath}`)
          })
        } catch (err) {
          if (err instanceof TaskCancelledError) throw err
          failedCount++
          lastError = err instanceof Error ? err : new Error(String(err))
          saveTransferResult(task, payload, { key: file.key, name: file.fileName, status: 'failed', error: sanitizeError(err) })
          taskLog('error', task.id, task.account_id, task.platform, `迁移失败: ${file.relativePath} — ${sanitizeError(err)}`)
        } finally {
          try {
            if (fs.existsSync(downloadedPath) && fs.statSync(downloadedPath).isFile()) fs.unlinkSync(downloadedPath)
          } catch { /* ignore temporary file cleanup errors */ }
        }
      }
    }

    const workerCount = Math.max(1, Math.min(settings.parallelFiles, Math.max(1, fileQueue.length)))
    taskLog('info', task.id, task.account_id, task.platform, `并发迁移：${workerCount} 个文件并行`)
    // allSettled is intentional: when cancellation/ownership loss rejects one
    // worker, sibling workers may still be inside provider I/O.  Waiting for
    // every worker before the finally block prevents cleanupTempDir from
    // deleting files while another worker is still reading or writing them.
    const workerResults = await Promise.allSettled(
      Array.from({ length: workerCount }, () => runStagedWorker()),
    )
    const rejectedWorker = workerResults.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    )
    if (rejectedWorker) throw rejectedWorker.reason

    throwIfTaskCancelled(task)
    invalidateFilesCacheParents(payload.targetAccountId, [payload.targetDirId])
    if (failedCount > 0 && completedWork === 0) throw lastError || new Error('迁移失败')
    if (failedCount > 0) return { partial: true, summary: `${completedWork} 项成功/跳过，${failedCount} 项失败` }
    return {}
  } finally {
    cleanupTempDir(tempDir)
  }
}
