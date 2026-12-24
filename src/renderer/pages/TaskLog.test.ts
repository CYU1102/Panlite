// @vitest-environment jsdom
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Task } from '@shared/types'
import { DEFAULT_TASK_PAGE_SIZE, type TaskListCounts, type TaskListQuery, type TaskListResult, type TaskListUpdate } from '@shared/task-list'
import { createMemoryHistory, createRouter } from 'vue-router'

const api = vi.hoisted(() => ({ listTasks: vi.fn(), retryTask: vi.fn(), pauseTask: vi.fn(), resumeTask: vi.fn(), cancelTask: vi.fn(),
  onTaskUpdated: vi.fn(), getTaskLogs: vi.fn(), deleteTask: vi.fn(), remove: vi.fn(), error: vi.fn(), success: vi.fn(),
  confirm: vi.fn(), scheduleUndoableAction: vi.fn() }))
vi.mock('../api/ipc', () => ({ electronApi: api }))
vi.mock('element-plus/es/components/message/index.mjs', () => ({ ElMessage: { success: api.success, error: api.error } }))
vi.mock('element-plus/es/components/message-box/index.mjs', () => ({ ElMessageBox: { confirm: api.confirm } }))
vi.mock('../services/undo-feedback', () => ({ scheduleUndoableAction: api.scheduleUndoableAction }))
import TaskLog from './TaskLog.vue'

let wrapper: VueWrapper | undefined
let listener: (update: TaskListUpdate) => void
const rows = [
  { id: 'failed', title: '上传报告', status: 'failed', taskType: 'upload' },
  { id: 'running', title: '下载资料', status: 'running', taskType: 'download' },
  { id: 'paused', title: '等待传输', status: 'paused', taskType: 'upload' },
].map(row => ({ ...row, platform: 'quark', accountId: 'account', payload: {}, retryCount: 0, progress: 10, createdAt: Date.now(), updatedAt: Date.now() })) as Task[]

function pageResult(history: Task[], query: TaskListQuery = {}): Extract<TaskListResult, { success: true }> {
  const counts: TaskListCounts = { total: history.length, byStatus: {} }
  for (const task of history) counts.byStatus[task.status] = (counts.byStatus[task.status] ?? 0) + 1
  const matches = history.filter(task => query.taskId ? task.id === query.taskId
    : (!query.status || task.status === query.status) && (!query.taskType || task.taskType === query.taskType))
  const pageSize = query.pageSize ?? DEFAULT_TASK_PAGE_SIZE
  const page = Math.min(query.page ?? 1, Math.max(1, Math.ceil(matches.length / pageSize)))
  const tasks = matches.slice((page - 1) * pageSize, page * pageSize).map(task => ({ ...task }))
  return { success: true, page, pageSize, total: matches.length, counts, tasks }
}

beforeEach(() => {
  vi.clearAllMocks()
  api.listTasks.mockImplementation(async query => pageResult(rows, query))
  api.pauseTask.mockResolvedValue({ success: true })
  api.resumeTask.mockResolvedValue({ success: true })
  api.onTaskUpdated.mockImplementation((callback: typeof listener) => { listener = callback; return api.remove })
  api.getTaskLogs.mockResolvedValue({ success: true, logs: [] })
  api.confirm.mockResolvedValue(undefined)
  api.deleteTask.mockResolvedValue({ success: true })
})

afterEach(() => { wrapper?.unmount(); wrapper = undefined })

async function render() {
  wrapper = mount(TaskLog, { global: { stubs: { RouterLink: { template: '<a><slot /></a>' }, ElDialog: true } } })
  await flushPromises()
  return wrapper
}

it('filters status and task type using the visible controls', async () => {
  const view = await render()
  expect(view.findAll('.task-row')).toHaveLength(3)
  const failed = view.findAll('.filter-chip').find(button => button.text().startsWith('失败'))!
  await failed.trigger('click')
  await flushPromises()
  expect(view.findAll('.task-row')).toHaveLength(1)
  expect(view.find('.task-row').text()).toContain('上传报告')
  await view.findAll('.filter-chip').find(button => button.text() === '下载')!.trigger('click')
  await flushPromises()
  expect(view.findAll('.task-row')).toHaveLength(0)
  expect(api.listTasks).toHaveBeenLastCalledWith({ page: 1, pageSize: DEFAULT_TASK_PAGE_SIZE, status: 'failed', taskType: 'download' })
  expect(view.get('.stats-bar').text()).toContain('共 3 个任务')
})

it('locates the exact task linked from a migration plan and handles a deleted record', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/tasks', component: TaskLog }] })
  await router.push('/tasks?taskId=running&from=transfer-plans')
  await router.isReady()
  wrapper = mount(TaskLog, { global: { plugins: [router], stubs: { ElDialog: true } } })
  await flushPromises()
  expect(wrapper.findAll('.task-row')).toHaveLength(1)
  expect(wrapper.get('.task-row').text()).toContain('下载资料')
  expect(api.listTasks).toHaveBeenLastCalledWith({ taskId: 'running' })
  await router.push('/tasks?taskId=removed&from=transfer-plans')
  await flushPromises()
  expect(wrapper.findAll('.task-row')).toHaveLength(0)
  expect(wrapper.get('[role="status"]').text()).toContain('该任务记录不存在或已被删除')
})

it('loads bounded pages and resets to the first page when filtering', async () => {
  const history = Array.from({ length: 55 }, (_, index): Task => ({
    ...rows[0], id: `history-${index}`, title: `历史任务 ${index + 1}`, status: index < 52 ? 'success' : 'failed',
  }))
  api.listTasks.mockImplementation(async query => pageResult(history, query))
  const view = await render()
  expect(view.findAll('.task-row')).toHaveLength(DEFAULT_TASK_PAGE_SIZE)
  expect(view.get('.task-pagination').text()).toContain('第 1 / 2 页')
  let finishNextPage!: (value: TaskListResult) => void
  api.listTasks.mockReturnValueOnce(new Promise(resolve => { finishNextPage = resolve }))
  await view.get('.task-pagination button:last-child').trigger('click')
  listener({ kind: 'changed' })
  await vi.waitFor(() => expect(view.get('.task-pagination').text()).toContain('第 2 / 2 页'))
  finishNextPage(pageResult(history))
  await flushPromises()
  expect(api.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
  expect(view.findAll('.task-row')).toHaveLength(5)
  expect(view.get('.task-pagination').text()).toContain('第 2 / 2 页')
  await view.findAll('.filter-chip').find(button => button.text().startsWith('失败'))!.trigger('click')
  await flushPromises()
  expect(api.listTasks).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, status: 'failed' }))
  expect(view.findAll('.task-row')).toHaveLength(3)
  expect(view.get('.stats-bar').text()).toContain('共 55 个任务')
})

it('shows retry errors and sends pause/resume to the selected task only', async () => {
  api.retryTask.mockResolvedValue({ success: false, error: '远端操作结果待核对' })
  const view = await render()
  await view.get('button[title="重新执行此任务"]').trigger('click')
  await flushPromises()
  expect(api.retryTask).toHaveBeenCalledWith('failed')
  expect(api.error).toHaveBeenCalledWith('远端操作结果待核对')
  await view.get('button[title="暂停此任务"]').trigger('click')
  await flushPromises()
  expect(api.pauseTask).toHaveBeenCalledWith('running')
  await view.get('button[title="恢复此任务"]').trigger('click')
  await flushPromises()
  expect(api.resumeTask).toHaveBeenCalledWith('paused')
})

it('coalesces structural IPC events and releases queued work when leaving the page', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    await render()
    const count = api.listTasks.mock.calls.length
    listener({ kind: 'changed', taskId: 'running' })
    listener({ kind: 'changed', taskId: 'paused' })
    await vi.advanceTimersByTimeAsync(500)
    expect(api.listTasks).toHaveBeenCalledTimes(count + 1)
    listener({ kind: 'changed' })
    wrapper!.unmount()
    wrapper = undefined
    await vi.advanceTimersByTimeAsync(500)
    expect(api.listTasks).toHaveBeenCalledTimes(count + 1)
    expect(api.remove).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it('patches visible running progress without re-reading history or treating 100% as completion', async () => {
  const view = await render()
  listener({ kind: 'progress', taskId: 'offscreen', progress: 77 })
  listener({ kind: 'progress', taskId: 'failed', progress: 90 })
  listener({ kind: 'progress', taskId: 'running', progress: 100 })
  await flushPromises()
  expect(api.listTasks).toHaveBeenCalledTimes(1)
  expect(view.get('.task-row.running [role="progressbar"]').attributes('aria-valuenow')).toBe('100')
  expect(view.get('.task-row.failed [role="progressbar"]').attributes('aria-valuenow')).toBe('10')

  api.listTasks.mockResolvedValueOnce(pageResult([{ ...rows[1], status: 'success', progress: 100 }]))
  listener({ kind: 'changed', taskId: 'running' })
  await vi.waitFor(() => expect(view.find('.task-row.success').exists()).toBe(true))
  expect(api.listTasks).toHaveBeenCalledTimes(2)
})

it('preserves concurrent progress across a delayed snapshot without carrying it into a terminal state', async () => {
  const view = await render()
  const vm = view.vm as unknown as { onRefresh: () => Promise<void> }
  let resolvePage!: (value: TaskListResult) => void
  api.listTasks.mockReturnValueOnce(new Promise(resolve => { resolvePage = resolve }))
  const first = vm.onRefresh()
  listener({ kind: 'progress', taskId: 'running', progress: 70 })
  resolvePage(pageResult(rows))
  await first
  await flushPromises()
  expect(view.get('.task-row.running [role="progressbar"]').attributes('aria-valuenow')).toBe('70')

  api.listTasks.mockReturnValueOnce(new Promise(resolve => { resolvePage = resolve }))
  const second = vm.onRefresh()
  listener({ kind: 'progress', taskId: 'running', progress: 90 })
  resolvePage(pageResult([{ ...rows[1], status: 'cancelled', progress: 80 }]))
  await second
  await flushPromises()
  expect(view.get('.task-row.cancelled [role="progressbar"]').attributes('aria-valuenow')).toBe('80')
})

it('keeps records hidden during the undo window across snapshot refreshes and backfills on commit', async () => {
  const view = await render()
  const vm = view.vm as unknown as { onRefresh: () => Promise<void> }
  await view.get('button[title="删除任务记录"]').trigger('click')
  await flushPromises()
  expect(view.find('.task-row.failed').exists()).toBe(false)
  await vm.onRefresh()
  expect(view.find('.task-row.failed').exists()).toBe(false)

  const undo = api.scheduleUndoableAction.mock.lastCall?.[0]
  await undo.onUndo()
  await flushPromises()
  expect(view.find('.task-row.failed').exists()).toBe(true)
  await view.get('button[title="删除任务记录"]').trigger('click')
  await flushPromises()
  let finishBeforeDelete!: (value: TaskListResult) => void
  api.listTasks.mockReturnValueOnce(new Promise(resolve => { finishBeforeDelete = resolve }))
  const beforeDelete = vm.onRefresh()
  api.listTasks.mockResolvedValueOnce(pageResult(rows.slice(1)))
  await api.scheduleUndoableAction.mock.lastCall?.[0].onCommit()
  finishBeforeDelete(pageResult(rows))
  await beforeDelete
  expect(api.deleteTask).toHaveBeenCalledWith('failed')
  await flushPromises()
  expect(view.find('.task-row.failed').exists()).toBe(false)
  expect(view.get('.stats-bar').text()).toContain('共 2 个任务')
})

it('shows cancellation rejection instead of reporting success', async () => {
  const view = await render()
  api.cancelTask.mockResolvedValueOnce({ success: false, error: 'fixture cancellation denied' })
  await (view.vm as unknown as { onCancel: (task: Task) => Promise<void> }).onCancel(rows[1])
  expect(api.error).toHaveBeenCalledWith('fixture cancellation denied')
  expect(api.success).not.toHaveBeenCalledWith('任务已取消')
})

it('clears previous logs when opening a task whose logs cannot be loaded', async () => {
  const view = await render()
  const vm = view.vm as unknown as { onViewLog: (task: Task) => Promise<void>; currentLogs: unknown[] }
  api.getTaskLogs.mockResolvedValueOnce({ success: true, logs: [{ message: 'previous task' }] })
  await vm.onViewLog(rows[0]); expect(vm.currentLogs).toHaveLength(1)
  api.getTaskLogs.mockResolvedValueOnce({ success: false, error: 'fixture log failure' })
  await vm.onViewLog(rows[1]); expect(vm.currentLogs).toEqual([]); expect(api.error).toHaveBeenCalledWith('fixture log failure')
})

it('keeps the last known tasks when refresh fails and exposes the failure', async () => {
  const view = await render()
  api.listTasks.mockResolvedValueOnce({ success: false, error: '网络暂时不可用' })
  await (view.vm as unknown as { onRefresh: () => Promise<void> }).onRefresh()
  await flushPromises()
  expect(view.findAll('.task-row')).toHaveLength(3)
  expect((view.vm as unknown as { loadError: string; refreshing: boolean }).loadError).toBe('网络暂时不可用')
  expect((view.vm as unknown as { refreshing: boolean }).refreshing).toBe(false)
})

it('keeps newer task state when an earlier refresh arrives late', async () => {
  const view = await render()
  let finishEarlier!: (value: TaskListResult) => void
  api.listTasks.mockReturnValueOnce(new Promise(resolve => { finishEarlier = resolve }))
  const earlier = (view.vm as unknown as { onRefresh: () => Promise<void> }).onRefresh()
  api.listTasks.mockResolvedValueOnce(pageResult([rows[1]]))
  await (view.vm as unknown as { onRefresh: () => Promise<void> }).onRefresh()
  finishEarlier(pageResult(rows))
  await earlier
  await flushPromises()
  expect(view.findAll('.task-row')).toHaveLength(1)
  expect(view.get('.task-row').text()).toContain('下载资料')
})
