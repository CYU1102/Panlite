import type Database from 'better-sqlite3'
import { recoverTaskState, transitionTaskState, type TaskTransition, type TaskTransitionResult } from './task-state-machine'
import { publishTaskListChange } from './task-list-events'

export interface DbTask {
  id: string
  account_id: string
  platform: string
  task_type: string
  title: string | null
  payload: string
  status: string
  progress: number
  retry_count: number
  error_message: string | null
  /** Token owned by the worker for the current execution attempt. */
  execution_token: string | null
  created_at: number
  updated_at: number
  finished_at: number | null
}

export interface TaskStatusTransitionOptions {
  progress?: number
  errorMessage?: string | null
  incrementRetry?: boolean
  /** Optional upper bound for an atomic retry increment. */
  maxRetryCount?: number
  /** Value to persist for the worker execution token. */
  executionToken?: string | null
  /** Compare-and-swap guard for the current worker execution token. */
  expectedExecutionToken?: string | null
}

export function createTaskStore(getDb: () => Database.Database) {
  function insertTask(task: DbTask): void {
    const stmt = getDb().prepare(`
      INSERT INTO tasks (id, account_id, platform, task_type, title, payload, status, progress, retry_count, error_message, execution_token, created_at, updated_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    stmt.run(
      task.id,
      task.account_id,
      task.platform,
      task.task_type,
      task.title,
      task.payload,
      task.status,
      task.progress,
      task.retry_count,
      task.error_message,
      task.execution_token,
      task.created_at,
      task.updated_at,
      task.finished_at,
    )
    publishTaskListChange(task.id)
  }

  function getAllTasks(): DbTask[] {
    return getDb().prepare('SELECT * FROM tasks ORDER BY created_at DESC').all() as DbTask[]
  }

  function getTaskById(id: string): DbTask | undefined {
    return getDb().prepare('SELECT * FROM tasks WHERE id = ?').get(id) as DbTask | undefined
  }

  /** Apply a lifecycle event and compare the observed status and ownership atomically. */
  function applyTaskTransition(
    taskId: string,
    event: TaskTransition,
    options: TaskStatusTransitionOptions = {},
    executionToken?: string | null,
  ): TaskTransitionResult | null {
    const current = getTaskById(taskId)
    if (!current) return null

    const currentToken = current.execution_token ?? null
    if ((executionToken !== undefined && currentToken !== executionToken)
      || (options.expectedExecutionToken !== undefined && currentToken !== options.expectedExecutionToken)) {
      return {
        ok: false, from: current.status, to: current.status, state: current.status,
        changed: false, idempotent: false, reason: '任务执行权已转移到新的执行尝试',
      }
    }

    const transition = transitionTaskState(current.status, event)
    if (!transition.ok || !transition.changed) return transition
    if (persistTaskTransition(transition, options, { id: taskId, token: currentToken })) return transition
    return {
      ...transition, ok: false, changed: false, to: current.status, state: current.status,
      reason: '任务状态已被并发操作更新',
    }
  }

  /** With no target, startup recovery updates all interrupted tasks in one statement. */
  function persistTaskTransition(
    transition: TaskTransitionResult,
    options: TaskStatusTransitionOptions,
    target?: { id: string; token: string | null },
  ): number {
    if (!transition.ok || !transition.changed) return 0
    const { from: expectedStatus, to: nextStatus } = transition
    const timestamp = Date.now()
    const isTerminal = nextStatus === 'success'
      || nextStatus === 'partial_success'
      || nextStatus === 'failed'
      || nextStatus === 'cancelled'

    const assignments = [
      'status = ?',
      'updated_at = ?',
      // Every non-terminal transition re-opens the task. This also clears a
      // stale finished_at value when a terminal task is explicitly retried.
      'finished_at = ?',
    ]
    const values: Array<string | number | null> = [nextStatus, timestamp, isTerminal ? timestamp : null]

    if (options.progress !== undefined) {
      assignments.push('progress = ?')
      values.push(options.progress)
    }
    if (options.errorMessage !== undefined) {
      assignments.push('error_message = ?')
      values.push(options.errorMessage)
    }
    if (options.incrementRetry) {
      assignments.push('retry_count = retry_count + 1')
    }

    if (options.executionToken !== undefined) {
      assignments.push('execution_token = ?')
      values.push(options.executionToken)
    }

    const predicates = ['status = ?']
    const predicateValues: Array<string | number | null> = [expectedStatus]
    if (target) {
      predicates.push('id = ?')
      predicateValues.push(target.id)
      if (target.token === null) {
        // SQL NULL is not equal to itself; use IS NULL for legacy/unclaimed rows.
        predicates.push('execution_token IS NULL')
      } else {
        predicates.push('execution_token = ?')
        predicateValues.push(target.token)
      }
    }
    if (options.maxRetryCount !== undefined) {
      // Keep the retry ceiling in the same CAS statement as the increment. A
      // worker that loses the ownership race (or a duplicate failure handler)
      // must not push retry_count beyond the configured limit.
      predicates.push('retry_count < ?')
      predicateValues.push(options.maxRetryCount)
    }

    const result = getDb().prepare(
      `UPDATE tasks SET ${assignments.join(', ')} WHERE ${predicates.join(' AND ')}`,
    ).run(...values, ...predicateValues)
    if (result.changes) publishTaskListChange(target?.id)
    return result.changes
  }

  /**
   * Update progress only for the currently running execution attempt.
   */
  function updateTaskProgressIfOwned(id: string, executionToken: string, progress: number): boolean {
    if (!executionToken) return false
    const result = getDb().prepare(
      `UPDATE tasks
       SET progress = ?, updated_at = ?
       WHERE id = ? AND status = 'running' AND execution_token = ?`,
    ).run(progress, Date.now(), id, executionToken)
    return result.changes > 0
  }

  /** Persist a task payload only when the supplied worker still owns the run. */
  function updateTaskPayloadIfOwned(id: string, executionToken: string, payload: unknown): boolean {
    if (!executionToken) return false
    const result = getDb().prepare(
      `UPDATE tasks
       SET payload = ?, updated_at = ?
       WHERE id = ? AND status = 'running' AND execution_token = ?`,
    ).run(JSON.stringify(payload), Date.now(), id, executionToken)
    return result.changes > 0
  }

  function recoverInterruptedTasks(): number {
    return persistTaskTransition(recoverTaskState('running'), {
      executionToken: null, errorMessage: 'Recovered after application restart',
    })
  }

  function getPendingTasks(): DbTask[] {
    return getDb().prepare("SELECT * FROM tasks WHERE status = 'pending' ORDER BY created_at ASC").all() as DbTask[]
  }

  function getTasksByAccount(accountId: string): DbTask[] {
    // Both endpoints of a migration must stay available while its task is active.
    return getDb().prepare(`
      SELECT * FROM tasks
      WHERE account_id = ? OR (
        task_type IN ('cloud_transfer', 'planned_transfer') AND
        CASE WHEN json_valid(payload) THEN json_extract(payload, '$.targetAccountId') ELSE NULL END = ?
      ) OR (
        task_type = 'planned_transfer' AND
        CASE WHEN json_valid(payload) THEN json_extract(payload, '$.sourceAccountId') ELSE NULL END = ?
      )
      ORDER BY created_at DESC
    `).all(accountId, accountId, accountId) as DbTask[]
  }

  function deleteTaskById(id: string): boolean {
    const database = getDb()
    const deleted = database.transaction(() => {
      database.prepare('DELETE FROM logs WHERE task_id = ?').run(id)
      return database.prepare('DELETE FROM tasks WHERE id = ?').run(id).changes > 0
    })()
    if (deleted) publishTaskListChange(id)
    return deleted
  }

  function deleteTasksByAccount(accountId: string): number {
    const result = getDb().prepare('DELETE FROM tasks WHERE account_id = ?').run(accountId)
    if (result.changes) publishTaskListChange()
    return result.changes
  }

  return {
    insertTask,
    getAllTasks,
    getTaskById,
    applyTaskTransition,
    updateTaskProgressIfOwned,
    updateTaskPayloadIfOwned,
    recoverInterruptedTasks,
    getPendingTasks,
    getTasksByAccount,
    deleteTaskById,
    deleteTasksByAccount,
  }
}
