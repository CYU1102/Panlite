import type { Task, TaskStatus } from './types'

export const DEFAULT_TASK_PAGE_SIZE = 50

export interface TaskListQuery {
  page?: number
  pageSize?: number
  status?: TaskStatus
  taskType?: string
  taskId?: string
}

export interface TaskListCounts {
  total: number
  byStatus: Partial<Record<TaskStatus, number>>
}

export type TaskListResult =
  | { success: true; tasks: Task[]; page: number; pageSize: number; total: number; counts: TaskListCounts }
  | { success: false; error: string }

export type TaskListUpdate =
  | { kind: 'progress'; taskId: string; progress: number; message?: string }
  | { kind: 'changed'; taskId?: string }
