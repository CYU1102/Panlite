import crypto from 'node:crypto'
import log from 'electron-log'
import { isPermanentError } from '../adapters/errors'
import { CONCURRENCY, MAX_RETRY_COUNT } from '../shared/constants'
import { generateId, now } from '../shared/utils'
import { taskPayloadWithAutomationOrigin } from './automation-origin'
import { applyTaskTransition, getTaskById, getPendingTasks, recoverInterruptedTasks, insertTask, type DbTask } from './db'
import { ResumableDownloadBusyError, ResumableSourceChangedError } from './resumable-download'
import { notifyTaskTerminal } from './runtime-services'
import { TaskAdmissionQueue } from './task-admission'
import {
  abortTaskController,
  isTaskCancelled, isTaskExecutionOwner, registerTaskController, releaseTaskController, runTaskOperation, sanitizeError,
  TaskCancelledError, TaskPausedError, TaskScheduleDeferredError, taskLog, throwIfTaskCancelled,
  updateOwnedTaskProgress, type TaskRunOutcome,
} from './task-execution'
import { getTaskExtension } from './task-extensions'
import { clearTaskResumeCache } from './task-resumable-download'
import { taskScheduleInfo } from './task-scheduling'
import { runArchiveCompressTask, runArchiveExtractTask } from './tasks/archive'
import { runCloudTransferTask } from './tasks/cloud-transfer'
import { runDownloadTask } from './tasks/download'
import { runDeleteTask, runMoveTask, runRenameTask } from './tasks/file-mutations'
import { runShareTask } from './tasks/share'
import { runTransferTask } from './tasks/transfer'
import { runUploadTask } from './tasks/upload'

export { downloadTransferFile } from './task-execution'
export { getTransferTempRoot } from './transfer-file-download'

type ScheduledTask = DbTask & { createdAt: number }
const admission = new TaskAdmissionQueue<ScheduledTask>({
  getTask(id) { const task = getTaskById(id); return task ? { ...task, createdAt: task.created_at } : undefined },
  decide(task) { const schedule = taskScheduleInfo(task); return { eligible: !schedule.waitReason, schedule } },
  capacity: platform => CONCURRENCY[platform] || 1,
  run: task => runTask(task),
  onError: error => log.error('Task admission failed:', sanitizeError(error)),
})
function notifyTaskTerminalOwned(
  task: DbTask,
  status: 'success' | 'partial_success' | 'failed',
  options: { summary?: string; errorMessage?: string } = {},
): void {
  const token = task.execution_token
  const current = getTaskById(task.id)
  // Terminal transitions retain the token as an ownership proof. Retry,
  // pause, cancel, and recovery clear it to invalidate stale workers.
  if (!token || current?.status !== status || current.execution_token !== token) return
  notifyTaskTerminal({
    id: task.id,
    title: task.title || task.task_type,
    status,
    ...options,
  })
}

// ── Task execution ──

/** Resolve cancellation after an already dispatched share request, including a lost journal owner. */
async function runTask(task: DbTask): Promise<void> {
  const current = getTaskById(task.id)
  if (!current || current.status !== 'pending') return
  // Settings may have changed after admission but before this microtask ran.
  if (taskScheduleInfo(current).waitReason) { admission.enqueue(task.id); return }
  const executionToken = crypto.randomUUID()
  // Claim the pending row atomically. If pause/cancel/retry won the race,
  // this worker must not start or later overwrite that decision.
  const started = applyTaskTransition(task.id, 'start', {
    executionToken,
    expectedExecutionToken: current.execution_token ?? null,
  })
  // A queue duplicate may observe an already-claimed `running` row. The
  // state machine reports that replay as idempotent, but it must not start a
  // second worker; only the actor that changed pending → running owns it.
  if (!started?.ok || !started.changed) return
  // Keep the claimed token on the task snapshot passed to every worker helper.
  // Never let helpers look it up from the mutable controller map.
  task.execution_token = executionToken
  const controller = registerTaskController(task.id, executionToken)
  if (!isTaskExecutionOwner(task)) {
    controller.abort()
    // A pause/cancel can win between the DB claim and controller setup.  Do
    // not leave an orphaned controller that could be mistaken for a later
    // execution attempt.
    releaseTaskController(task.id, executionToken)
    if (getTaskById(task.id)?.status === 'cancelled') {
      await clearTaskResumeCache(task.id).catch(error => {
        if (!(error instanceof ResumableDownloadBusyError)) taskLog('warn', task.id, task.account_id, task.platform, '任务已取消，部分续传缓存暂未清理')
      })
    }
    return
  }
  taskLog('info', task.id, task.account_id, task.platform, `Task started: ${task.task_type}`)

  try {
    let outcome: TaskRunOutcome | void = undefined
    switch (task.task_type) {
      case 'rename':
        await runRenameTask(task)
        break
      case 'move':
        await runMoveTask(task)
        break
      case 'delete':
        await runDeleteTask(task)
        break
      case 'share':
      case 'batch_share':
        outcome = await runShareTask(task)
        break
      case 'transfer':
      case 'batch_transfer':
        outcome = await runTransferTask(task)
        break
      case 'cloud_transfer':
        outcome = await runCloudTransferTask(task)
        break
      case 'upload':
        outcome = await runUploadTask(task)
        break
      case 'download':
        outcome = await runDownloadTask(task)
        break
      case 'archive_extract':
        outcome = await runArchiveExtractTask(task)
        break
      case 'archive_compress':
        outcome = await runArchiveCompressTask(task)
        break
      default: {
        const execute = getTaskExtension(task.task_type)
        if (!execute) throw new Error(`Unknown task type: ${task.task_type}`)
        outcome = await execute({
          task,
          signal: controller.signal,
          assertActive: () => throwIfTaskCancelled(task),
          operation: (kind, item, operation) => runTaskOperation(task, kind, item, operation),
          progress: (percent, summary) => {
            throwIfTaskCancelled(task)
            const progress = Math.min(99, Math.max(0, Math.round(percent)))
            updateOwnedTaskProgress(task, progress, summary)
          },
          log: (level, message) => taskLog(level === 'debug' ? 'info' : level, task.id, task.account_id, task.platform, message),
        })
        break
      }
    }

    throwIfTaskCancelled(task)
    if (outcome?.partial) {
      const completed = applyTaskTransition(task.id, 'partial_success', {
        progress: 100,
        errorMessage: outcome.summary || '任务部分完成',
        executionToken,
        expectedExecutionToken: executionToken,
      }, executionToken)
      if (!completed?.ok || !completed.changed) return
      taskLog('warn', task.id, task.account_id, task.platform, `Task partially completed: ${outcome.summary || ''}`)
      notifyTaskTerminalOwned(task, 'partial_success', { summary: outcome.summary })
      return
    }
    const completed = applyTaskTransition(task.id, 'success', {
      progress: 100,
      errorMessage: null,
      executionToken,
      expectedExecutionToken: executionToken,
    }, executionToken)
    if (!completed?.ok || !completed.changed) return
    taskLog('info', task.id, task.account_id, task.platform, 'Task completed successfully')
    notifyTaskTerminalOwned(task, 'success')
  } catch (err) {
    if (err instanceof TaskScheduleDeferredError && isTaskExecutionOwner(task)) {
      const deferred = applyTaskTransition(task.id, 'retry', {
        executionToken: null, expectedExecutionToken: executionToken, errorMessage: null,
      }, executionToken)
      if (deferred?.ok && deferred.changed) {
        taskLog('info', task.id, task.account_id, task.platform, err.message)
        admission.enqueue(task.id)
      }
      return
    }
    if (err instanceof TaskPausedError || getTaskById(task.id)?.status === 'paused') {
      taskLog('info', task.id, task.account_id, task.platform, 'Task paused by user')
      return
    }
    if (err instanceof TaskCancelledError || isTaskCancelled(task)) {
      taskLog('info', task.id, task.account_id, task.platform, 'Task stopped after cancellation')
      return
    }
    const errorMsg = sanitizeError(err)

    // 永久性错误不重试（登录失效、链接失效、容量不足等）
    if (isPermanentError(err) || err instanceof ResumableSourceChangedError || (err as { code?: string })?.code === 'STALE_PREVIEW') {
      const failed = applyTaskTransition(task.id, 'fail', {
        errorMessage: errorMsg,
        executionToken,
        expectedExecutionToken: executionToken,
      }, executionToken)
      if (!failed?.ok || !failed.changed) return
      taskLog('error', task.id, task.account_id, task.platform, `Task failed permanently (non-retryable): ${errorMsg}`)
      notifyTaskTerminalOwned(task, 'failed', { errorMessage: errorMsg })
      return
    }

    const latest = getTaskById(task.id)
    if (latest && latest.status === 'running'
      && latest.execution_token === executionToken
      && latest.retry_count < MAX_RETRY_COUNT) {
      const retry = applyTaskTransition(task.id, 'retry', {
        incrementRetry: true,
        maxRetryCount: MAX_RETRY_COUNT,
        errorMessage: null,
        executionToken: null,
        expectedExecutionToken: executionToken,
      }, executionToken)
      if (!retry?.ok || !retry.changed) {
        // A duplicate failure handler may have consumed the final retry slot
        // between the snapshot above and our CAS.  Re-check ownership and
        // close the row as failed instead of leaving it permanently running.
        const afterRace = getTaskById(task.id)
        if (afterRace?.status === 'running'
          && afterRace.execution_token === executionToken
          && afterRace.retry_count >= MAX_RETRY_COUNT) {
          const failedAfterRace = applyTaskTransition(task.id, 'fail', {
            errorMessage: errorMsg,
            executionToken,
            expectedExecutionToken: executionToken,
          }, executionToken)
          if (failedAfterRace?.ok && failedAfterRace.changed) {
            taskLog('error', task.id, task.account_id, task.platform,
              `Task failed permanently after ${MAX_RETRY_COUNT} retries: ${errorMsg}`)
            notifyTaskTerminalOwned(task, 'failed', { errorMessage: errorMsg })
          }
        }
        return
      }
      const retryCount = (getTaskById(task.id)?.retry_count ?? latest.retry_count + 1)
      taskLog('warn', task.id, task.account_id, task.platform, `Task failed, will retry (${retryCount}/${MAX_RETRY_COUNT}): ${errorMsg}`)
      // Re-enqueue with delay
      const retryDelay = Math.min(2000 * retryCount, 10000)
      admission.enqueue(task.id, retryDelay)
    } else {
      const failed = applyTaskTransition(task.id, 'fail', {
        errorMessage: errorMsg,
        executionToken,
        expectedExecutionToken: executionToken,
      }, executionToken)
      if (!failed?.ok || !failed.changed) return
      taskLog('error', task.id, task.account_id, task.platform, `Task failed permanently after ${MAX_RETRY_COUNT} retries: ${errorMsg}`)
      notifyTaskTerminalOwned(task, 'failed', { errorMessage: errorMsg })
    }
  } finally {
    releaseTaskController(task.id, executionToken)
    if (getTaskById(task.id)?.status === 'cancelled') {
      await clearTaskResumeCache(task.id).catch(error => {
        if (!(error instanceof ResumableDownloadBusyError)) taskLog('warn', task.id, task.account_id, task.platform, '任务已取消，部分续传缓存暂未清理')
      })
    }
  }
}

// ── Public API ──

/** Enqueue a task for execution. */
export function enqueueTask(taskId: string): void {
  const task = getTaskById(taskId)
  if (!task) {
    log.warn('TaskRunner: task not found:', taskId)
    return
  }

  admission.enqueue(taskId)
}

/** Reconsider pending work immediately after a user changes timing or priority. */
export function refreshTaskScheduling(): void { admission.refresh() }

/** Create a new task and enqueue it. Returns the task ID. */
export function createAndEnqueueTask(
  accountId: string,
  platform: string,
  taskType: string,
  title: string,
  payload: Record<string, unknown>,
): string {
  const id = generateId()
  const ts = now()

  insertTask({
    id,
    account_id: accountId,
    platform,
    task_type: taskType,
    title,
    payload: JSON.stringify(taskPayloadWithAutomationOrigin(taskType, payload)),
    status: 'pending',
    progress: 0,
    retry_count: 0,
    error_message: null,
    execution_token: null,
    created_at: ts,
    updated_at: ts,
    finished_at: null,
  })

  taskLog('info', id, accountId, platform, `Task created: ${taskType} — ${title}`)

  enqueueTask(id)
  return id
}

/** Retry a failed task. */
export function retryTask(taskId: string): boolean {
  const task = getTaskById(taskId)
  if (!task) return false
  if (task.status !== 'failed' && task.status !== 'partial_success' && task.status !== 'cancelled') return false

  // Transition and retry-count increment happen in one conditional UPDATE,
  // so duplicate UI submissions can enqueue at most one retry.
  const retry = applyTaskTransition(taskId, 'retry', {
    incrementRetry: true,
    progress: 0,
    errorMessage: null,
    executionToken: null,
    expectedExecutionToken: task.execution_token ?? null,
  })
  if (!retry?.ok || !retry.changed) return false
  enqueueTask(taskId)
  taskLog('info', taskId, task.account_id, task.platform, 'Task retry requested')
  return true
}

/** Cancel a task. */
export function cancelTask(taskId: string): boolean {
  const task = getTaskById(taskId)
  if (!task) return false
  if (task.status === 'success' || task.status === 'partial_success' || task.status === 'failed' || task.status === 'cancelled') return false

  const cancelled = applyTaskTransition(taskId, 'cancel', {
    errorMessage: 'Cancelled by user',
    executionToken: null,
    expectedExecutionToken: task.execution_token ?? null,
  })
  if (!cancelled?.ok || !cancelled.changed) return false
  admission.remove(taskId)
  abortTaskController(taskId, task.execution_token ?? null)
  void clearTaskResumeCache(taskId).catch(error => {
    if (!(error instanceof ResumableDownloadBusyError)) taskLog('warn', taskId, task.account_id, task.platform, '续传缓存暂未清理，已保留供后续清理')
  })
  taskLog('info', taskId, task.account_id, task.platform, 'Task cancelled by user')
  return true
}

export function pauseTask(taskId: string): boolean {
  const task = getTaskById(taskId)
  if (!task || (task.status !== 'pending' && task.status !== 'running')) return false
  const paused = applyTaskTransition(taskId, 'pause', {
    executionToken: null,
    expectedExecutionToken: task.execution_token ?? null,
  })
  if (!paused?.ok || !paused.changed) return false
  admission.remove(taskId)
  abortTaskController(taskId, task.execution_token ?? null)
  taskLog('info', taskId, task.account_id, task.platform, 'Task pause requested')
  return true
}

export function resumeTask(taskId: string): boolean {
  const task = getTaskById(taskId)
  if (!task || task.status !== 'paused') return false
  const resumed = applyTaskTransition(taskId, 'resume', {
    executionToken: null,
    expectedExecutionToken: task.execution_token ?? null,
  })
  if (!resumed?.ok || !resumed.changed) return false
  enqueueTask(taskId)
  taskLog('info', taskId, task.account_id, task.platform, 'Task resumed')
  return true
}

/** Get queue status for all platforms. */
export function getQueueStatus(): Record<string, { pending: number; running: number; size: number }> {
  return admission.status()
}

/** On startup, re-enqueue any pending tasks. */
export function resumePendingTasks(): void {
  const recovered = recoverInterruptedTasks()
  if (recovered > 0) log.info(`TaskRunner: recovered ${recovered} interrupted tasks`)
  const pending = getPendingTasks()
  for (const task of pending) {
    enqueueTask(task.id)
  }
  if (pending.length > 0) {
    log.info(`TaskRunner: re-enqueued ${pending.length} pending tasks`)
  }
}
