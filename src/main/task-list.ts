import { DEFAULT_TASK_PAGE_SIZE, type TaskListCounts, type TaskListQuery, type TaskListResult } from '../shared/task-list'
import type { Task } from '../shared/types'
import { getDb, getSetting, type DbTask } from './db'
import { decodeTaskSchedule } from './task-scheduling-store'
import { describeTaskSchedule } from './task-scheduling'
import { isTaskStatus } from './task-state-machine'

interface TaskListRow extends DbTask {
  priority: string | null
  transfer_window: string | null
  not_before: number | null
}

function normalizeQuery(value: unknown): Required<Pick<TaskListQuery, 'page' | 'pageSize'>> & TaskListQuery {
  const query = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const taskId = typeof query.taskId === 'string' ? query.taskId : undefined
  if (taskId && taskId.length > 200) throw new Error('任务标识无效')
  const page = typeof query.page === 'number' && Number.isSafeInteger(query.page) ? Math.max(1, query.page) : 1
  const pageSize = typeof query.pageSize === 'number' && Number.isSafeInteger(query.pageSize)
    ? Math.max(1, Math.min(100, query.pageSize))
    : DEFAULT_TASK_PAGE_SIZE
  return {
    page, pageSize,
    status: isTaskStatus(query.status) ? query.status : undefined,
    taskType: typeof query.taskType === 'string' && query.taskType.length <= 100 ? query.taskType : undefined,
    taskId,
  }
}

function parsePayload(value: string): Task['payload'] {
  try {
    const decoded: unknown = JSON.parse(value)
    if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) return decoded as Task['payload']
  } catch { /* A malformed old task still belongs in the list. */ }
  return {}
}

function mapTask(row: TaskListRow, inheritedWindow: string, date: Date): Task {
  const schedule = decodeTaskSchedule(row.priority === null ? undefined : {
    priority: row.priority, transfer_window: row.transfer_window, not_before: row.not_before,
  })
  return {
    id: row.id, accountId: row.account_id, platform: row.platform as Task['platform'],
    taskType: row.task_type as Task['taskType'], title: row.title ?? row.id, payload: parsePayload(row.payload),
    status: row.status as Task['status'], progress: row.progress, retryCount: row.retry_count,
    errorMessage: row.error_message ?? undefined, createdAt: row.created_at, updatedAt: row.updated_at,
    finishedAt: row.finished_at ?? undefined, schedule: describeTaskSchedule(row.task_type, schedule, inheritedWindow, date),
  }
}

export function readTaskList(value?: unknown): Extract<TaskListResult, { success: true }> {
  const query = normalizeQuery(value)
  const db = getDb()
  return db.transaction(() => {
    const counts: TaskListCounts = { total: 0, byStatus: {} }
    const groups = db.prepare('SELECT status, COUNT(*) AS count FROM tasks GROUP BY status').all() as { status: string; count: number }[]
    for (const { status, count } of groups) {
      counts.total += count
      if (isTaskStatus(status)) counts.byStatus[status] = count
    }

    const predicates: string[] = []
    const args: string[] = []
    if (query.taskId) {
      predicates.push('t.id = ?')
      args.push(query.taskId)
    } else {
      if (query.status) { predicates.push('t.status = ?'); args.push(query.status) }
      if (query.taskType) { predicates.push('t.task_type = ?'); args.push(query.taskType) }
    }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    const pageSize = query.pageSize
    const total = query.taskId || query.taskType
      ? (db.prepare(`SELECT COUNT(*) AS count FROM tasks t ${where}`).get(...args) as { count: number }).count
      : query.status ? counts.byStatus[query.status] ?? 0 : counts.total
    const page = Math.min(query.page, Math.max(1, Math.ceil(total / pageSize)))
    const rows = db.prepare(`SELECT t.*, s.priority, s.transfer_window, s.not_before
      FROM tasks t LEFT JOIN task_schedules s ON s.task_id = t.id
      ${where} ORDER BY t.created_at DESC, t.id DESC LIMIT ? OFFSET ?`)
      .all(...args, pageSize, (page - 1) * pageSize) as TaskListRow[]
    const inheritedWindow = rows.length ? (getSetting('transferScheduledWindow')?.value || '').trim() : ''
    const date = new Date()
    return { success: true as const, tasks: rows.map(row => mapTask(row, inheritedWindow, date)), page, pageSize, total, counts }
  })()
}
