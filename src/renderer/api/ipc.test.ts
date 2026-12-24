// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'

afterEach(() => { vi.resetModules(); delete (window as any).electronAPI })

it('exposes the preload bridge unchanged, including event cleanup and rejection', async () => {
  const cleanup = vi.fn()
  const bridge = { listTasks: vi.fn(async () => ({ success: true, tasks: [{ id: 'task' }] })),
    uploadFiles: vi.fn(async () => { throw new Error('IPC disconnected') }),
    onTaskUpdated: vi.fn(() => cleanup) }
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: bridge })
  const { electronApi } = await import('./ipc')
  expect(await electronApi.listTasks()).toEqual({ success: true, tasks: [{ id: 'task' }] })
  const unsubscribe = electronApi.onTaskUpdated(() => {})
  unsubscribe()
  expect(cleanup).toHaveBeenCalledOnce()
  await expect(electronApi.uploadFiles({ accountId: 'account', files: [], targetDirId: 'root' })).rejects.toThrow('IPC disconnected')
})

it('unwraps Vue reactive proxies before crossing IPC while preserving File and callbacks', async () => {
  let capturedAsk: unknown
  let capturedCreate: unknown
  let capturedFile: unknown
  const bridge = Object.freeze({
    aiAskStreamStart: vi.fn(async (input: unknown) => { capturedAsk = input; return { success: true, requestId: 'req-1' } }),
    aiConversationCreate: vi.fn(async (input: unknown) => { capturedCreate = input; return { success: true } }),
    getPathForFile: vi.fn((file: File) => { capturedFile = file; return file.name }),
  })
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: bridge })
  const { electronApi } = await import('./ipc')

  const docIds = ref(['doc-1', 'doc-2'])
  const nested = reactive({ question: '测试问题', documentIds: docIds.value, allowDirectChat: true })
  await electronApi.aiAskStreamStart(nested)
  await electronApi.aiConversationCreate({ title: '新对话', documentIds: docIds.value })

  expect(() => structuredClone(capturedAsk)).not.toThrow()
  expect(() => structuredClone(capturedCreate)).not.toThrow()
  expect(capturedAsk).toEqual({ question: '测试问题', documentIds: ['doc-1', 'doc-2'], allowDirectChat: true })
  expect(capturedCreate).toEqual({ title: '新对话', documentIds: ['doc-1', 'doc-2'] })

  const sampleFile = new File(['hello'], 'demo.txt', { type: 'text/plain' })
  expect(electronApi.getPathForFile(sampleFile)).toBe('demo.txt')
  expect(capturedFile).toBe(sampleFile)
})

it('handles circular plain objects without infinite recursion', async () => {
  const { plainIpcData } = await import('./plain-ipc-data')
  const node: Record<string, unknown> = { name: 'root' }
  node.self = node
  const cloned = plainIpcData(node)
  expect(cloned.name).toBe('root')
  expect(cloned.self).toBe(cloned)
})
