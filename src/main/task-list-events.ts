import type { TaskListUpdate } from '../shared/task-list'

const pendingProgress = new Map<string, Extract<TaskListUpdate, { kind: 'progress' }>>()
let progressTimer: ReturnType<typeof setTimeout> | undefined
let sendUpdate: ((update: TaskListUpdate) => void) | undefined

export function setTaskListUpdateSender(sender?: (update: TaskListUpdate) => void): void {
  if (progressTimer) clearTimeout(progressTimer)
  progressTimer = undefined
  pendingProgress.clear()
  sendUpdate = sender
}

function emit(update: TaskListUpdate): void {
  try { sendUpdate?.(update) } catch { /* Publishing must not change the result of a task write. */ }
}

export function publishTaskListProgress(taskId: string, progress: number, message?: string): void {
  if (!sendUpdate) return
  pendingProgress.set(taskId, { kind: 'progress', taskId, progress, message })
  if (progressTimer) return
  progressTimer = setTimeout(() => {
    progressTimer = undefined
    for (const update of pendingProgress.values()) emit(update)
    pendingProgress.clear()
  }, 100)
  progressTimer.unref()
}

export function publishTaskListChange(taskId?: string): void {
  // A state change carries forward the persisted row via the next page read.
  // Progress from its old state must not arrive after that invalidation.
  if (taskId === undefined) pendingProgress.clear()
  else pendingProgress.delete(taskId)
  emit({ kind: 'changed', taskId })
}
