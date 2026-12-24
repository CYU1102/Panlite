import fs from 'fs'
import path from 'path'
import os from 'os'
import crypto from 'node:crypto'
import type { DriveAdapter } from '../adapters/base'
import type { DriveAccount, LogLevel } from '../shared/types'
import { extractSourceHash } from '../shared/cloud-transfer'
import { formatFileSize } from '../shared/utils'
import { accountRequestBudget } from './account-request-budget'
import { CHUNK_THRESHOLD_BYTES } from './chunked-download'
import { getTaskById, type DbTask } from './db'
import { downloadTaskResumable } from './task-resumable-download'
import { ResumableSourceChangedError } from './resumable-download'
import { isTaskStatus } from './task-state-machine'
import { getTransferRuntimeSettings } from './transfer-runtime'
import { assertSafeDownloadTarget } from './download-target'

interface DownloaderDependencies {
  assertActive: (task: DbTask) => void
  taskLog: (level: LogLevel, taskId: string, accountId: string, platform: string, message: string, detail?: string) => void
}

/** Persistent parts use trustworthy content evidence; complete fallback publishes atomically. */
export async function downloadTransferFile(options: {
  task: DbTask
  account: DriveAccount
  adapter: DriveAdapter
  fileId: string
  localPath: string
  fileSize: number
  sourceParentId?: string
  expectedHash?: { algorithm: 'md5' | 'sha1' | 'sha256'; value: string }
  targetRoot?: string
  overwrite?: boolean
  signal?: AbortSignal
  onProgress: (progress: { loaded: number; percent: number; speed: number }) => void
  limiter?: import('./chunked-download').RateLimiter
}, dependencies: DownloaderDependencies): Promise<void> {
  const { task, account, adapter, fileId, localPath, fileSize, signal, onProgress, limiter } = options
  const assertTarget = (): void => assertSafeDownloadTarget(options.targetRoot ?? path.parse(path.resolve(localPath)).root, localPath)
  assertTarget()
  if (!adapter.download) throw new Error(`${account.platform} 暂不支持下载功能`)
  const downloadFile = adapter.download.bind(adapter)
  const settings = getTransferRuntimeSettings()
  const eligible = fileSize > 0
    && (typeof adapter.getDownloadSource === 'function' || typeof adapter.getDownloadUrl === 'function')
    && (fileSize >= CHUNK_THRESHOLD_BYTES || settings.speedLimitBps > 0)
  await accountRequestBudget.run(account.id, 'interactive', async () => {
    dependencies.assertActive(task)
    if (eligible) {
      const outcome = await downloadTaskResumable({
        taskId: task.id, account, adapter, fileId, targetPath: localPath, overwrite: options.overwrite, expectedHash: options.expectedHash, expectedSize: fileSize,
        assertActive: () => { dependencies.assertActive(task); assertTarget() }, getStatus: () => { const status = getTaskById(task.id)?.status; return isTaskStatus(status) ? status : undefined },
        getFreshFile: options.sourceParentId !== undefined ? async ({ signal: sourceSignal }) => {
          sourceSignal.throwIfAborted()
          const listing = await adapter.listFiles(account, options.sourceParentId!)
          dependencies.assertActive(task)
          if (listing.hasMore !== false) throw new Error('源目录未完整列出，无法核对续传内容')
          const matches = listing.files.filter(file => file.id === fileId && file.accountId === account.id)
          const fresh = matches[0]
          if (matches.length !== 1 || fresh.isDir || fresh.size !== fileSize) throw new ResumableSourceChangedError()
          const hash = extractSourceHash(account.platform, fresh.raw)
          if (options.expectedHash && hash && hash.algorithm === options.expectedHash.algorithm && hash.value.toLowerCase() !== options.expectedHash.value.toLowerCase()) throw new ResumableSourceChangedError()
          return fresh
        } : undefined,
        connections: settings.parallelChunks,
        chunkSize: fileSize < 16 * 1024 * 1024 ? 2 * 1024 * 1024 : fileSize < 64 * 1024 * 1024 ? 4 * 1024 * 1024 : 8 * 1024 * 1024,
        speedLimitBps: settings.speedLimitBps, limiter, signal, onProgress,
      })
      if (outcome.kind === 'downloaded') {
        if (outcome.reusedBytes) dependencies.taskLog('info', task.id, task.account_id, task.platform, `已复用校验通过的续传分块：${formatFileSize(outcome.reusedBytes)}`)
        return
      }
      dependencies.taskLog('info', task.id, task.account_id, task.platform, outcome.reason === 'identity-unavailable'
        ? '源缺少可信版本证据，改用完整下载' : '服务端不支持 Range，改用完整下载')
    }
    // Adapter downloads can truncate their target before failing. Give them an
    // owned staging directory, and publish only a verified successful result.
    fs.mkdirSync(path.dirname(localPath), { recursive: true })
    assertTarget()
    const staging = fs.mkdtempSync(path.join(path.dirname(localPath), '.panlite-download-'))
    const stagedFile = path.join(staging, path.basename(localPath))
    try {
      const result = await downloadFile(account, fileId, staging, {
        signal, fileName: path.basename(localPath),
        onProgress: progress => onProgress({ loaded: progress.loaded, percent: progress.percent, speed: progress.speed }),
      })
      dependencies.assertActive(task)
      assertTarget()
      if (!result.success || !result.localPath || path.resolve(result.localPath) !== path.resolve(stagedFile)) throw new Error('下载未完成或返回了目标范围外的文件')
      const stagedStat = fs.lstatSync(stagedFile)
      if (!stagedStat.isFile() || stagedStat.isSymbolicLink()) throw new Error('下载产物不是普通文件')
      await verifyDownloadedFile(stagedFile, fileSize, options.expectedHash)
      dependencies.assertActive(task)
      assertTarget()
      if (options.overwrite) {
        if (fs.existsSync(localPath)) {
          const target = fs.lstatSync(localPath)
          if (!target.isFile() || target.isSymbolicLink()) throw new Error('下载目标不是普通文件')
        }
        fs.renameSync(stagedFile, localPath)
      } else fs.linkSync(stagedFile, localPath)
    } finally {
      const absolute = path.resolve(staging)
      if (path.dirname(absolute) === path.resolve(path.dirname(localPath)) && path.basename(absolute).startsWith('.panlite-download-')) {
        try {
          assertSafeDownloadTarget(options.targetRoot ?? path.parse(absolute).root, absolute)
          fs.rmSync(absolute, { recursive: true, force: true })
        } catch {
          dependencies.taskLog('warn', task.id, task.account_id, task.platform, '下载临时路径发生变化或无法安全清理，已保留缓存，请核对目录')
        }
      }
    }
  }, signal)
}

function hashFileInStream(filePath: string, algorithm: 'md5' | 'sha1' | 'sha256'): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algorithm)
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

/** 校验下载产物：大小 + 官方哈希（若源端提供）。不匹配抛错由调用方决定重试 */
export async function verifyDownloadedFile(localPath: string, expectedSize: number, hash?: { algorithm: 'md5' | 'sha1' | 'sha256'; value: string }): Promise<void> {
  const stat = fs.statSync(localPath)
  if (expectedSize > 0 && stat.size !== expectedSize) {
    throw new Error(`下载内容大小不匹配（期望 ${expectedSize} 字节，实际 ${stat.size} 字节）`)
  }
  if (hash?.value) {
    const actual = await hashFileInStream(localPath, hash.algorithm)
    if (actual.toLowerCase() !== hash.value.toLowerCase()) {
      throw new Error(`下载内容哈希不匹配（${hash.algorithm}）`)
    }
  }
}

/** 传输临时目录：设置里可指定盘符/目录，默认系统临时目录 */
export function getTransferTempRoot(): string {
  const configured = getTransferRuntimeSettings().tempDir
  if (configured) {
    fs.mkdirSync(configured, { recursive: true })
    return configured
  }
  return os.tmpdir()
}
