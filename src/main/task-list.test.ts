import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { applyTaskTransition, deleteTaskById, getDb, initDatabase, insertTask, setSetting } from './db'
import { publishTaskListProgress, setTaskListUpdateSender } from './task-list-events'
import { readTaskList } from './task-list'
import { saveTaskSchedule } from './task-scheduling'

const fixture = vi.hoisted(() => ({ directory: '' }))
vi.mock('electron', () => ({ app: { getPath: () => fixture.directory } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

beforeAll(() => {
  fixture.directory = mkdtempSync(join(tmpdir(), 'panlite-task-list-'))
  vi.useFakeTimers()
  try { initDatabase() } finally { vi.useRealTimers() }
  getDb().transaction(() => {
    for (let index = 0; index < 1000; index++) {
      insertTask({
        id: `task-${index.toString().padStart(3, '0')}`, account_id: 'fixture', platform: 'quark',
        task_type: index % 2 ? 'upload' : 'download', title: `Task ${index}`,
        payload: index === 1 ? '{' : '{"totalBytes":1024}',
        status: index >= 500 ? 'success' : 'pending', progress: index >= 500 ? 100 : 0,
        retry_count: 0, error_message: null, execution_token: null,
        created_at: Math.floor(index / 2), updated_at: index, finished_at: null,
      })
    }
  })()
})

afterEach(() => { setTaskListUpdateSender(); vi.useRealTimers() })
afterAll(() => {
  getDb().close()
  rmSync(fixture.directory, { recursive: true, force: true })
})

it('reads a bounded page with global counts and a constant number of queries', () => {
  const queries = vi.spyOn(getDb(), 'prepare')
  try {
    const first = readTaskList()
    expect(first).toMatchObject({ page: 1, pageSize: 50, total: 1000, counts: { total: 1000, byStatus: { pending: 500, success: 500 } } })
    expect(first.tasks).toHaveLength(50)
    expect(first.tasks[0].id).toBe('task-999')
    expect(queries).toHaveBeenCalledTimes(3)
  } finally { queries.mockRestore() }
  const filtered = readTaskList({ page: 50, pageSize: 60, status: 'pending', taskType: 'upload' })
  expect(filtered).toMatchObject({ page: 5, total: 250, counts: { total: 1000 } })
  expect(filtered.tasks).toHaveLength(10)
  expect(filtered.tasks.every(task => task.status === 'pending' && task.taskType === 'upload')).toBe(true)
  expect(filtered.tasks[filtered.tasks.length - 1]).toMatchObject({ id: 'task-001', payload: {} })
  expect(readTaskList({ page: 2 }).tasks[0].id).toBe('task-949')
})

it('locates an older task independently of filters and preserves its schedule', () => {
  setSetting('transferScheduledWindow', '01:00-01:01')
  const notBefore = Date.now() + 3_600_000
  saveTaskSchedule('task-002', { priority: 'high', window: null, notBefore })
  const located = readTaskList({ taskId: 'task-002', status: 'success', page: 2 })
  expect(located).toMatchObject({ page: 1, total: 1, tasks: [{ id: 'task-002', schedule: { priority: 'high', notBefore, nextEligibleAt: notBefore } }] })
  expect(readTaskList({ taskId: 'missing' })).toMatchObject({ page: 1, total: 0, tasks: [] })
})

it('coalesces progress and clears pending progress when the persisted task state changes', () => {
  vi.useFakeTimers()
  const update = vi.fn()
  setTaskListUpdateSender(update)
  expect(applyTaskTransition('task-000', 'start', { executionToken: 'active' })).toMatchObject({ ok: true, changed: true })
  publishTaskListProgress('task-000', 10)
  publishTaskListProgress('task-000', 25)
  vi.advanceTimersByTime(100)
  expect(update.mock.calls.map(([event]) => event)).toEqual([
    { kind: 'changed', taskId: 'task-000' },
    { kind: 'progress', taskId: 'task-000', progress: 25 },
  ])
  publishTaskListProgress('task-000', 80)
  expect(applyTaskTransition('task-000', 'pause', { executionToken: null }, 'active')).toMatchObject({ ok: true, changed: true })
  vi.advanceTimersByTime(100)
  expect(update).toHaveBeenCalledTimes(3)
  expect(update).toHaveBeenLastCalledWith({ kind: 'changed', taskId: 'task-000' })
  expect(deleteTaskById('task-999')).toBe(true)
  expect(update).toHaveBeenLastCalledWith({ kind: 'changed', taskId: 'task-999' })
})
