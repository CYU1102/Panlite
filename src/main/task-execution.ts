import path from 'path'
import log from 'electron-log'
import { getAdapter as getRawAdapter } from '../adapters/registry'
import type { DriveAccount, LogLevel, TransferItemResult } from '../shared/types'
import { generateId, now } from '../shared/utils'
import { budgetDriveAdapter } from './account-request-budget'
import { decryptCredential } from './crypto'
import { getAccountById, getTaskById, insertLog, updateTaskPayloadIfOwned, updateTaskProgressIfOwned, type DbAccount, type DbTask } from './db'
import { publishTaskListProgress } from './task-list-events'
import { runTaskOperation as journalTaskOperation, isWithinTaskOperation } from './task-operations'
import { assertTaskOperationSchedule, TaskWindowClosedError } from './task-scheduling'
import { downloadTransferFile as downloadTransferFileImpl } from './transfer-file-download'

export const getAdapter = (platform: string): ReturnType<typeof getRawAdapter> => budgetDriveAdapter(getRawAdapter(platform))
interface ActiveTaskController {
  token: string
  controller: AbortController
}

/** Pair controllers with the execution token to prevent ABA races. */
const activeTaskControllers = new Map<string, ActiveTaskController>()

export class TaskCancelledError extends Error {
  constructor() {
    super('Task cancelled by user')
    this.name = 'TaskCancelledError'
  }
}

export class TaskPausedError extends TaskCancelledError {
  constructor() {
    super()
    this.message = 'Task paused by user'
    this.name = 'TaskPausedError'
  }
}

export class TaskScheduleDeferredError extends TaskCancelledError {
  readonly code = 'TASK_SCHEDULE_DEFERRED'
  constructor() { super(); this.name = 'TaskScheduleDeferredError'; this.message = '传输时段已结束，已保存进度并等待下一时段' }
}

export function assertTaskDispatchAllowed(task: DbTask): void {
  try { assertTaskOperationSchedule(task) } catch (error) {
    if (error instanceof TaskWindowClosedError) throw new TaskScheduleDeferredError()
    throw error
  }
}

class TaskSupersededError extends TaskCancelledError {
  constructor() {
    super()
    this.message = 'Task execution superseded by a newer attempt'
    this.name = 'TaskSupersededError'
  }
}

export function isTaskExecutionOwner(task: DbTask): boolean {
  const token = task.execution_token
  if (!token) return false
  const current = getTaskById(task.id)
  return current?.status === 'running' && current.execution_token === token
}

export function isTaskCancelled(task: DbTask): boolean {
  const current = getTaskById(task.id)
  return current?.status === 'cancelled'
    || (!!current && current.execution_token !== (task.execution_token ?? null))
}

export function throwIfTaskCancelled(task: DbTask): void {
  const current = getTaskById(task.id)
  if (!current || current.execution_token !== (task.execution_token ?? null)) throw new TaskSupersededError()
  const status = current.status
  if (status === 'paused') throw new TaskPausedError()
  if (status === 'cancelled') throw new TaskCancelledError()
  if (status !== 'running') throw new TaskSupersededError()
}

export function getTaskController(task: DbTask): AbortController | undefined {
  const active = activeTaskControllers.get(task.id)
  if (!active || active.token !== task.execution_token) return undefined
  return active.controller
}

/** Abort only the controller that belonged to the pre-transition attempt. */
export function abortTaskController(taskId: string, token: string | null): void {
  const active = activeTaskControllers.get(taskId)
  if (!active) return
  // A null token means the row was pending/unclaimed; any controller for this
  // task is stale and safe to abort. Otherwise preserve a newer controller.
  if (token === null || active.token === token) active.controller.abort()
}

export function updateOwnedTaskProgress(task: DbTask, progress: number, message?: string): boolean {
  const token = task.execution_token
  if (!token || !updateTaskProgressIfOwned(task.id, token, progress)) {
    // Treat a rejected checkpoint as loss of execution ownership.  This stops
    // long-running provider loops promptly instead of allowing a stale worker
    // to continue issuing remote mutations after a replacement attempt wins.
    throw new TaskSupersededError()
  }
  publishTaskListProgress(task.id, progress, message)
  return true
}

export function updateOwnedTaskPayload(task: DbTask, payload: unknown): boolean {
  const token = task.execution_token
  if (!token || !updateTaskPayloadIfOwned(task.id, token, payload)) {
    // Payload checkpoints (transfer results, resolved directories, etc.) are
    // part of the attempt's recovery record.  Silently dropping one after a
    // token race would let a stale worker continue with an inconsistent
    // checkpoint, so fail the attempt immediately.
    throw new TaskSupersededError()
  }
  return true
}

export function registerTaskController(taskId: string, token: string): AbortController {
  const controller = new AbortController()
  activeTaskControllers.set(taskId, { token, controller })
  return controller
}

export function releaseTaskController(taskId: string, token: string): void {
  if (activeTaskControllers.get(taskId)?.token === token) activeTaskControllers.delete(taskId)
}

export async function runTaskOperation<T>(task: DbTask, kind: string, item: string, execute: () => Promise<T>): Promise<T> {
  // Check before starting an operation, never between a remote commit and its journal receipt.
  if (!isWithinTaskOperation(task)) assertTaskDispatchAllowed(task)
  return journalTaskOperation(task, kind, item, execute)
}

export function dbRowToAccount(row: DbAccount): DriveAccount {
  let credential: DriveAccount['credential'] = {}
  try {
    credential = JSON.parse(decryptCredential(row.encrypted_credential))
  } catch {
    // credential unavailable
  }

  return {
    id: row.id,
    platform: row.platform as DriveAccount['platform'],
    nickname: row.nickname || '',
    loginType: row.login_type as DriveAccount['loginType'],
    credential,
    userAgent: row.user_agent || undefined,
    status: row.status as DriveAccount['status'],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastCheckAt: row.last_check_at || undefined,
  }
}

export function dbTaskToAccount(task: DbTask): DriveAccount | null {
  const row = getAccountById(task.account_id)
  return row ? dbRowToAccount(row) : null
}

export function taskLog(level: LogLevel, taskId: string, accountId: string, platform: string, message: string, detail?: string): void {
  insertLog({
    id: generateId(),
    level,
    module: 'task-runner',
    message,
    detail: detail || null,
    created_at: now(),
    account_id: accountId,
    task_id: taskId,
  })
  log[level](`[Task ${taskId}] ${message}`)
}

/** Sanitize error message — remove any potential credential leaks. */
export function sanitizeError(err: unknown): string {
  let msg = String(err instanceof Error ? err.message : err)
  // Remove anything that looks like a token, cookie, or secret
  msg = msg.replace(/access_token=[^&\s]+/gi, 'access_token=***')
  msg = msg.replace(/refresh_token=[^&\s]+/gi, 'refresh_token=***')
  msg = msg.replace(/client_secret=[^&\s]+/gi, 'client_secret=***')
  msg = msg.replace(/Cookie:[^\n]+/gi, 'Cookie:***')
  msg = msg.replace(/BDUSS=[^;\s]+/gi, 'BDUSS=***')
  msg = msg.replace(/BDCLND=[^;\s]+/gi, 'BDCLND=***')
  // Truncate to reasonable length
  if (msg.length > 500) msg = msg.substring(0, 500) + '...'
  return msg
}

export interface TaskRunOutcome {
  partial?: boolean
  summary?: string
}

export function saveTransferResult(
  task: DbTask,
  payload: { results?: TransferItemResult[] },
  result: TransferItemResult,
): void {
  payload.results ||= []
  const index = payload.results.findIndex((item) => item.key === result.key)
  if (index >= 0) payload.results[index] = result
  else payload.results.push(result)
  updateOwnedTaskPayload(task, payload)
}

export function finishedTransferKeys(payload: { results?: TransferItemResult[] }): Set<string> {
  return new Set((payload.results || [])
    .filter((item) => item.status === 'success' || item.status === 'skipped')
    .map((item) => item.key))
}

export function ensureDownloadedPathInside(tempDir: string, localPath: string): string {
  const root = path.resolve(tempDir)
  const resolved = path.resolve(localPath)
  const rootWithSeparator = root.endsWith(path.sep) ? root : `${root}${path.sep}`
  if (resolved !== root && !resolved.toLowerCase().startsWith(rootWithSeparator.toLowerCase())) {
    throw new Error('下载返回了非法的本地路径')
  }
  return resolved
}

export function downloadTransferFile(options: Parameters<typeof downloadTransferFileImpl>[0]): Promise<void> {
  return downloadTransferFileImpl(options, { assertActive: throwIfTaskCancelled, taskLog })
}
