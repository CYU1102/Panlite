// @vitest-environment jsdom
import { mount, shallowMount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { AiLocalToolStatus, AiProviderConfig } from '@shared/ai-types'

const api = vi.hoisted(() => ({
  aiLocalToolsGet: vi.fn(), aiProcessingPolicyGet: vi.fn(), aiDocumentList: vi.fn(), aiTaskList: vi.fn(), aiProviderGet: vi.fn(), aiConversationList: vi.fn(), aiConversationMessages: vi.fn(),
  onAiProviderChanged: vi.fn(), onAiTaskUpdated: vi.fn(), onAiAskStreamEvent: vi.fn(),
  aiAskStreamStart: vi.fn(), aiAskStreamCancel: vi.fn(), aiConversationSetDocuments: vi.fn(), aiConversationDelete: vi.fn(),
  aiImportFiles: vi.fn(), aiDocumentDeleteBatch: vi.fn(), aiTaskClearHistory: vi.fn(), getPathForFile: vi.fn(),
}))
vi.mock('../api/ipc', () => ({ electronApi: api }))
vi.mock('../components/AiProviderDialog.vue', () => ({ default: { name: 'AiProviderDialog', template: '<div />' } }))
vi.mock('../components/AiLocalToolsDialog.vue', () => ({ default: { name: 'AiLocalToolsDialog', template: '<div />' } }))
vi.mock('../components/AiCloudFilePickerDialog.vue', () => ({ default: { name: 'AiCloudFilePickerDialog', props: ['modelValue'], emits: ['update:modelValue', 'imported'], template: '<div />' } }))
vi.mock('../components/AiDocumentWorkflow.vue', () => ({ default: { name: 'AiDocumentWorkflow', props: ['documents'], emits: ['citation'], template: '<div />' } }))
vi.mock('../components/AiCitationPreview.vue', () => ({ default: { name: 'AiCitationPreview', props: ['modelValue', 'citation'], template: '<div />' } }))
import AiWorkspace from './AiWorkspace.vue'

let wrapper: VueWrapper | undefined
const unconfigured: AiProviderConfig = { id: 'default', name: '未配置', type: 'openai-compatible', baseUrl: '', model: '', transcriptionModel: '', embeddingModel: '', hasApiKey: false }
const tool = (key: AiLocalToolStatus['key'], ready = false): AiLocalToolStatus => ({ key, available: ready, ready }) as AiLocalToolStatus
beforeEach(() => {
  api.aiDocumentList.mockResolvedValue({ success: true, documents: [] })
  api.aiTaskList.mockResolvedValue({ success: true, tasks: [] })
  api.aiProviderGet.mockResolvedValue({ success: true, config: unconfigured })
  api.aiConversationList.mockResolvedValue({ success: true, conversations: [] })
  api.aiConversationSetDocuments.mockImplementation((id, documentIds) => Promise.resolve({ success: true, conversation: { id, documentIds } }))
  api.aiLocalToolsGet.mockResolvedValue({ success: true, tools: [] })
  api.aiProcessingPolicyGet.mockResolvedValue({ success: true, policy: { allowModelFallback: false, useSemanticIndex: false } })
  api.aiAskStreamCancel.mockResolvedValue({ success: true })
  for (const listener of [api.onAiProviderChanged, api.onAiTaskUpdated, api.onAiAskStreamEvent]) listener.mockReturnValue(vi.fn())
  vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: vi.fn() }))
  vi.spyOn(ElMessage, 'info').mockImplementation(() => ({ close: vi.fn() }))
  vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: vi.fn() }))
})

describe('answer regeneration', () => {
  const citation = { documentId: 'doc', documentName: '合同.pdf', pageNumber: 3, quote: '预算 42 万元' }
  const savedMessages = [
    { id: 'question', role: 'user', content: '预算是多少？' },
    { id: 'saved-answer', role: 'assistant', content: '原回答：预算 42 万元。', citations: [citation] },
  ]
  async function conversation(includeSecond = false) {
    api.aiProviderGet.mockResolvedValue({ success: true, config: { ...unconfigured, model: 'fixture', baseUrl: 'https://example.test' } })
    api.aiDocumentList.mockResolvedValue({ success: true, documents: [{ id: 'doc', name: '合同.pdf', status: 'ready', extension: 'pdf', size: 100 }] })
    api.aiConversationList.mockResolvedValue({ success: true, conversations: [
      { id: 'conversation', title: '预算核对', documentIds: ['doc'] },
      ...(includeSecond ? [{ id: 'other', title: '另一会话', documentIds: ['doc'] }] : []),
    ] })
    api.aiConversationMessages.mockResolvedValue({ success: true, messages: savedMessages })
    api.aiAskStreamStart.mockResolvedValue({ success: true, requestId: 'regenerate-request' })
    const view = await render()
    await view.findAll('.workspace-tabs button').find(button => button.text() === '文档问答')!.trigger('click')
    return view
  }
  async function regenerate(view: VueWrapper) {
    await view.get('button[title="重新生成最后一个回答"]').trigger('click')
    await flushPromises()
  }
  async function event(type: 'delta' | 'error' | 'cancelled' | 'completed', extra = {}) {
    api.onAiAskStreamEvent.mock.calls[0][0]({ requestId: 'regenerate-request', type, ...extra })
    await flushPromises()
  }
  function expectSavedAnswer(view: VueWrapper) {
    expect(view.findAll('.message.assistant')).toHaveLength(1)
    expect(view.get('.message.assistant').text()).toContain('原回答：预算 42 万元。')
    expect(view.get('.citations summary').text()).toContain('合同.pdf')
  }

  it('retains the saved answer and citations when starting regeneration fails', async () => {
    const view = await conversation()
    api.aiAskStreamStart.mockRejectedValueOnce(new Error('离线'))
    await regenerate(view)
    expectSavedAnswer(view)
    expect(view.find('.thinking').exists()).toBe(false)
    expect(ElMessage.error).toHaveBeenCalledWith('离线')
  })
  it.each(['error', 'cancelled'] as const)('retains the saved answer after a partial stream ends with %s', async (type) => {
    const view = await conversation()
    await regenerate(view)
    expect(view.text()).toContain('原回答：预算 42 万元。')
    await event('delta', { delta: '未完成的新回答' })
    expect(view.findAll('.message.assistant')).toHaveLength(2)
    await event(type, { error: '生成中断' })
    expectSavedAnswer(view)
    expect(view.text()).not.toContain('未完成的新回答')
    expect(view.find('.thinking').exists()).toBe(false)
  })
  it('replaces the answer only after a successful stream and reloads persisted citations', async () => {
    const view = await conversation()
    await regenerate(view)
    await event('delta', { delta: '新的' })
    expect(view.text()).toContain('原回答：预算 42 万元。')
    const replacement = { ...savedMessages[1], id: 'replacement', content: '新的完整回答：预算 42 万元。' }
    api.aiConversationMessages.mockResolvedValue({ success: true, messages: [savedMessages[0], replacement] })
    await event('completed', { answer: replacement.content, citations: [citation] })
    expect(view.findAll('.message.assistant')).toHaveLength(1)
    expect(view.get('.message.assistant').text()).toContain(replacement.content)
    expect(view.text()).not.toContain('原回答：')
    expect(view.get('.citations summary').text()).toContain('合同.pdf')
  })
  it('ignores a late completed-answer refresh after the user selects another conversation', async () => {
    const view = await conversation()
    await regenerate(view)
    let resolve!: (value: unknown) => void
    const stale = new Promise(value => { resolve = value })
    api.aiConversationList.mockResolvedValue({ success: true, conversations: [
      { id: 'conversation', title: '预算核对', documentIds: ['doc'] },
      { id: 'other', title: '另一会话', documentIds: ['doc'] },
    ] })
    api.aiConversationMessages.mockImplementation(id => id === 'conversation' ? stale : Promise.resolve({ success: true, messages: [{ id: 'other-answer', role: 'assistant', content: '另一会话的回答' }] }))
    await event('completed', { answer: '重新生成的回答', citations: [citation] })
    await view.get('button[aria-label="展开或收起对话历史"]').trigger('click')
    await view.findAll('.conversation-main').find(button => button.text().includes('另一会话'))!.trigger('click')
    await flushPromises()
    expect(view.get('.message.assistant').text()).toContain('另一会话的回答')
    resolve({ success: true, messages: savedMessages })
    await flushPromises()
    expect(view.get('.message.assistant').text()).toContain('另一会话的回答')
    expect(view.get('.chat-toolbar').text()).toContain('另一会话')
  })
  it('lets a pending conversation switch finish before refreshing a completed answer', async () => {
    const view = await conversation(true)
    await regenerate(view)
    const list = deferred<unknown>()
    const other = deferred<unknown>()
    api.aiConversationList.mockReturnValueOnce(list.promise)
    api.aiConversationMessages.mockImplementation(id => id === 'other' ? other.promise : Promise.resolve({ success: true, messages: savedMessages }))
    await event('completed', { answer: '重新生成的回答', citations: [citation] })
    await showHistory(view)
    await view.findAll('.conversation-main').find(button => button.text() === '另一会话')!.trigger('click')
    list.resolve({ success: true, conversations: [
      { id: 'conversation', title: '预算核对', documentIds: ['doc'] },
      { id: 'other', title: '另一会话', documentIds: ['doc'] },
    ] })
    await flushPromises()
    other.resolve({ success: true, messages: [{ id: 'other-answer', role: 'assistant', content: '另一会话的回答' }] })
    await flushPromises()
    expect(view.get('.message.assistant').text()).toContain('另一会话的回答')
  })
  it('does not revive a completed regeneration when its start response arrives later', async () => {
    const view = await conversation()
    let resolve!: (value: unknown) => void
    api.aiAskStreamStart.mockImplementationOnce(() => new Promise(value => { resolve = value }))
    await regenerate(view)
    await event('error', { error: '快速失败' })
    expect(view.text()).toContain('原回答：预算 42 万元。')
    resolve({ success: true, requestId: 'regenerate-request' })
    await flushPromises()
    expect(view.find('.thinking').exists()).toBe(false)
    expectSavedAnswer(view)
    wrapper?.unmount(); wrapper = undefined
    expect(api.aiAskStreamCancel).not.toHaveBeenCalled()
  })
  it('remembers Stop before the start response and cancels once the request ID is known', async () => {
    const view = await conversation()
    let resolve!: (value: unknown) => void
    api.aiAskStreamStart.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await regenerate(view)
    await view.get('.stop-button').trigger('click')
    expect(api.aiAskStreamCancel).not.toHaveBeenCalled()
    resolve({ success: true, requestId: 'regenerate-request' }); await flushPromises()
    expect(api.aiAskStreamCancel).toHaveBeenCalledExactlyOnceWith('regenerate-request')
    await event('cancelled')
    expectSavedAnswer(view)
    expect(view.find('.thinking').exists()).toBe(false)
  })
  it('cancels a start response that arrives after leaving the workspace', async () => {
    const view = await conversation()
    let resolve!: (value: unknown) => void
    api.aiAskStreamStart.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await regenerate(view)
    wrapper?.unmount(); wrapper = undefined
    resolve({ success: true, requestId: 'abandoned-request' }); await flushPromises()
    expect(api.aiAskStreamCancel).toHaveBeenCalledExactlyOnceWith('abandoned-request')
    expect(ElMessage.error).not.toHaveBeenCalled()
  })
  it('ignores buffered events belonging to an older request instead of adopting its ID', async () => {
    const view = await conversation()
    let resolve!: (value: unknown) => void
    api.aiAskStreamStart.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await regenerate(view)
    await event('error', { requestId: 'older-request', error: '过期错误' })
    await event('delta', { requestId: 'older-request', delta: '错误会话内容' })
    await event('delta', { delta: '当前回答' })
    resolve({ success: true, requestId: 'regenerate-request' }); await flushPromises()
    expect(view.text()).toContain('当前回答')
    expect(view.text()).not.toContain('错误会话内容')
    expect(ElMessage.error).not.toHaveBeenCalled()
    expect(view.find('.thinking').exists()).toBe(true)
    await event('cancelled')
    expectSavedAnswer(view)
  })
  it('keeps ordinary questions isolated from stale events during the start handshake', async () => {
    const view = await conversation()
    let resolve!: (value: unknown) => void
    api.aiAskStreamStart.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await view.get('textarea').setValue('新的问题')
    await view.findAll('.composer button').find(button => button.text() === '发送')!.trigger('click')
    await flushPromises()
    await event('error', { requestId: 'older-request', error: '过期错误' })
    expect(view.find('.thinking').exists()).toBe(true)
    resolve({ success: true, requestId: 'regenerate-request' }); await flushPromises()
    await event('delta', { delta: '新问题的回答' })
    expect(view.text()).toContain('新问题的回答')
    expect(ElMessage.error).not.toHaveBeenCalled()
    await event('cancelled')
  })
  it('keeps an active stream usable when cancel IPC rejects and permits a retry', async () => {
    const view = await conversation()
    await regenerate(view)
    api.aiAskStreamCancel.mockRejectedValueOnce(new Error('停止请求暂时失败'))
    await view.get('.stop-button').trigger('click'); await flushPromises()
    expect(ElMessage.warning).toHaveBeenCalledWith('停止请求暂时失败')
    expect(view.find('.thinking').exists()).toBe(true)
    await view.get('.stop-button').trigger('click'); await flushPromises()
    expect(api.aiAskStreamCancel).toHaveBeenCalledTimes(2)
    await event('cancelled')
    expectSavedAnswer(view)
  })
  it('preserves delta order when a buffered start is stopped and cancel later fails', async () => {
    const view = await conversation()
    let resolveStart!: (value: unknown) => void, rejectCancel!: (error: Error) => void
    api.aiAskStreamStart.mockImplementationOnce(() => new Promise(done => { resolveStart = done }))
    api.aiAskStreamCancel.mockImplementationOnce(() => new Promise((_resolve, fail) => { rejectCancel = fail }))
    await regenerate(view)
    await event('delta', { delta: 'first-' })
    await view.get('.stop-button').trigger('click')
    resolveStart({ success: true, requestId: 'regenerate-request' }); await flushPromises()
    expect(api.aiAskStreamCancel).toHaveBeenCalledOnce()
    await event('delta', { delta: 'second' })
    rejectCancel(new Error('取消失败')); await flushPromises()
    expect(view.findAll('.message.assistant')[1].text()).toContain('first-second')
    await event('cancelled')
    expectSavedAnswer(view)
  })
  it('ignores an ordinary question start rejection after the workspace has unmounted', async () => {
    const view = await conversation()
    let reject!: (error: Error) => void
    api.aiAskStreamStart.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    await view.get('textarea').setValue('新的问题')
    await view.findAll('.composer button').find(button => button.text() === '发送')!.trigger('click')
    await flushPromises()
    wrapper?.unmount(); wrapper = undefined
    reject(new Error('迟到的错误')); await flushPromises()
    expect(ElMessage.error).not.toHaveBeenCalled()
  })
})
afterEach(() => { wrapper?.unmount(); wrapper = undefined; vi.restoreAllMocks(); vi.resetAllMocks() })

async function render(attach = false) {
  wrapper = shallowMount(AiWorkspace, { attachTo: attach ? document.body : undefined, global: { stubs: {
    ElDrawer: { name: 'ElDrawer', props: ['modelValue'], emits: ['update:modelValue'], template: '<aside class="source-panel"><slot /></aside>' },
    AiDocumentWorkflow: { name: 'AiDocumentWorkflow', props: ['documents'], emits: ['citation'], template: '<div />' },
    AiCitationPreview: { name: 'AiCitationPreview', props: ['modelValue', 'citation'], template: '<div />' },
    AiMarkdown: { name: 'AiMarkdown', props: ['content'], template: '<div>{{ content }}</div>' },
  } } })
  await flushPromises()
  return wrapper
}
function card(view: VueWrapper, name: string) {
  return view.findAll('.capability-grid article').find(item => item.get('h4').text() === name)!
}
function refreshButton(view: VueWrapper) {
  return view.findAll('button').find(button => /重新查一遍|检查中/.test(button.text()))!
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

async function showHistory(view: VueWrapper) {
  if (!view.find('.history-panel').exists()) await view.get('button[aria-label="展开或收起对话历史"]').trigger('click')
}

describe('workspace refresh and document scope', () => {
  it('preserves a pending conversation switch when deleting the currently open conversation', async () => {
    const a = { id: 'a', title: '会话甲', documentIds: [] }
    const b = { id: 'b', title: '会话乙', documentIds: [] }
    const c = { id: 'c', title: '会话丙', documentIds: [] }
    const pending = deferred<unknown>()
    api.aiConversationList.mockResolvedValueOnce({ success: true, conversations: [a, b, c] })
      .mockResolvedValueOnce({ success: true, conversations: [b, c] })
    api.aiConversationMessages.mockImplementation(id => id === 'c' ? pending.promise : Promise.resolve({ success: true, messages: [] }))
    api.aiConversationDelete.mockResolvedValue({ success: true })
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as Awaited<ReturnType<typeof ElMessageBox.confirm>>)
    const view = await render()
    await view.findAll('.workspace-tabs button').find(button => button.text() === '文档问答')!.trigger('click')
    await showHistory(view)
    await view.findAll('.conversation-main').find(button => button.text() === c.title)!.trigger('click')
    await view.findAll('.conversation-item').find(item => item.get('.conversation-main').text() === a.title)!.get('button[title="删除"]').trigger('click')
    await flushPromises()

    expect(api.aiConversationDelete).toHaveBeenCalledWith(a.id)
    expect(api.aiConversationMessages).not.toHaveBeenCalledWith(b.id)
    pending.resolve({ success: true, messages: [{ id: 'answer-c', role: 'assistant', content: '会话丙的回答' }] })
    await flushPromises()
    expect(view.get('.chat-toolbar').text()).toContain(c.title)
    expect(view.get('.message.assistant').text()).toContain('会话丙的回答')
  })

  it('clears historical question editing when the selected conversation changes', async () => {
    api.aiConversationList.mockResolvedValue({ success: true, conversations: [
      { id: 'a', title: '会话甲', documentIds: [] },
      { id: 'b', title: '会话乙', documentIds: [] },
    ] })
    api.aiConversationMessages.mockImplementation(id => Promise.resolve({ success: true, messages: id === 'a'
      ? [{ id: 'question-a', role: 'user', content: '会话甲的问题' }]
      : [] }))
    const view = await render()
    await view.findAll('.workspace-tabs button').find(button => button.text() === '文档问答')!.trigger('click')
    await view.get('.message.user .message-actions button').trigger('click')
    expect(view.get('textarea').element.value).toBe('会话甲的问题')
    await showHistory(view)
    await view.findAll('.conversation-main').find(button => button.text() === '会话乙')!.trigger('click')
    await flushPromises()
    expect(view.find('.editing-tip').exists()).toBe(false)
    expect(view.get('textarea').element.value).toBe('')
  })

  it('keeps the newest list and any newer task updates received while it loads', async () => {
    const view = await render()
    await view.findAll('.workspace-tabs button').find(button => button.text().startsWith('AI 任务'))!.trigger('click')
    const refresh = view.findAll('button').find(button => button.text() === '刷新')!
    const old = deferred<unknown>(), current = deferred<unknown>()
    const task = { id: 'task', taskType: 'extract', title: '文档解析', status: 'pending', progress: 0, createdAt: 0, updatedAt: 0 }
    api.aiTaskList.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    await refresh.trigger('click')
    await refresh.trigger('click')
    const pushTask = api.onAiTaskUpdated.mock.calls[0][0]
    pushTask({ ...task, status: 'success', progress: 100, updatedAt: 1, message: '较新的推送状态' })
    pushTask({ ...task, id: 'new-task', title: '本轮新增任务' })
    current.resolve({ success: true, tasks: [task] })
    await flushPromises()
    old.resolve({ success: true, tasks: [{ ...task, title: '迟到的旧任务列表' }] })
    await flushPromises()
    expect(view.get('.task-list').text()).toContain('较新的推送状态')
    expect(view.get('.task-list').text()).toContain('本轮新增任务')
    expect(view.get('.task-list').text()).not.toContain('迟到的旧任务列表')
  })

  it('serializes rapid changes for each conversation and uses the still-pending scope on return', async () => {
    api.aiDocumentList.mockResolvedValue({ success: true, documents: ['甲', '乙'].map((name, index) => ({ id: String(index), name, status: 'ready', extension: 'txt', size: 20 })) })
    api.aiConversationList.mockResolvedValue({ success: true, conversations: [{ id: 'a', title: '会话甲', documentIds: ['0'] }, { id: 'b', title: '会话乙', documentIds: [] }] })
    api.aiConversationMessages.mockResolvedValue({ success: true, messages: [] })
    const view = await render()
    await view.findAll('.workspace-tabs button').find(button => button.text() === '文档问答')!.trigger('click')
    if (!view.find('.scope-list').exists()) await view.findAll('.chat-tools button').find(button => button.text() === '文档与来源')!.trigger('click')
    const scope = () => view.findAll('.scope-list input')
    const first = deferred<unknown>()
    api.aiConversationSetDocuments.mockReturnValueOnce(first.promise)
    await scope()[1].setValue(true)
    await scope()[0].setValue(false)
    expect(api.aiConversationSetDocuments).toHaveBeenCalledExactlyOnceWith('a', ['0', '1'])

    for (const name of ['会话乙', '会话甲']) {
      await showHistory(view)
      await view.findAll('.conversation-main').find(button => button.text() === name)!.trigger('click')
      await flushPromises()
    }
    expect(scope().map(input => (input.element as HTMLInputElement).checked)).toEqual([false, true])
    first.resolve({ success: true, conversation: { id: 'a', title: '旧标题', documentIds: ['0', '1'] } })
    await flushPromises()
    expect(api.aiConversationSetDocuments).toHaveBeenNthCalledWith(2, 'a', ['1'])
    expect(view.get('.chat-toolbar').text()).toContain('会话甲')
    expect(scope().map(input => (input.element as HTMLInputElement).checked)).toEqual([false, true])
  })
})

describe('AI capability availability', () => {
  it('filters the document library by status and real parsing notices without hiding data permanently', async () => {
    const base = { sourceType: 'local', extension: 'pdf', size: 1000, createdAt: Date.now() }
    api.aiDocumentList.mockResolvedValue({ success: true, documents: [
      { ...base, id: 'ready', name: '合同.pdf', status: 'ready', parseMessage: '本地文字提取；第 3 页没有文字层' },
      { ...base, id: 'failed', name: '扫描件.pdf', status: 'failed', errorMessage: '未安装中文 OCR 语言包' },
    ] })
    const view = await render()
    await view.findAll('.workspace-tabs button').find(button => button.text().startsWith('文档库'))!.trigger('click')
    expect(view.findAll('.document-row:not(.head)')).toHaveLength(2)
    expect(view.text()).toContain('第 3 页没有文字层')
    await view.get('select[aria-label="筛选文档状态"]').setValue('failed')
    expect(view.findAll('.document-row:not(.head)')).toHaveLength(1)
    expect(view.get('.document-row:not(.head)').text()).toContain('未安装中文 OCR 语言包')
    await view.get('input[aria-label="搜索文档"]').setValue('合同')
    expect(view.text()).toContain('没有匹配的文档')
    await view.get('select[aria-label="筛选文档状态"]').setValue('all')
    expect(view.get('.document-row:not(.head)').text()).toContain('合同.pdf')
    await view.get('button[aria-label="清除文档搜索"]').trigger('click')
    expect(view.findAll('.document-row:not(.head)')).toHaveLength(2)
  })
  it('does not claim default processing options are saved when their read fails', async () => {
    api.aiProcessingPolicyGet.mockResolvedValue({ success: false, error: '读取失败' })
    const view = await render()
    expect(view.get('.processing-strip').text()).toContain('处理方式读取失败')
    expect(view.get('.processing-strip').text()).not.toContain('不把原文件发给 AI')
    expect(view.get('.processing-strip').text()).not.toContain('按关键词找原文')
  })
  it('separates document scope from history and can collapse the source panel', async () => {
    const view = await render()
    await view.findAll('.workspace-tabs button').find(button => button.text() === '文档问答')!.trigger('click')
    const toggle = view.findAll('.chat-tools button').find(button => button.text() === '文档与来源')!
    await toggle.trigger('click')
    expect(view.get('.source-panel').text()).toContain('全部可用文档')
    expect(view.find('.history-panel .scope-title').exists()).toBe(false)
    await view.get('button[aria-label="关闭文档与来源"]').trigger('click')
    expect(view.find('.source-panel').exists()).toBe(false)
  })
  it('opens answer citations in the source panel and can expand the original without showing two previews', async () => {
    const citation = { documentId: 'doc', documentName: '合同.pdf', pageNumber: 3, quote: '预算 42 万元' }
    api.aiDocumentList.mockResolvedValue({ success: true, documents: [{ id: 'doc', name: '合同.pdf', extension: 'pdf', status: 'ready', size: 100, createdAt: Date.now() }] })
    api.aiConversationList.mockResolvedValue({ success: true, conversations: [{ id: 'conversation', title: '预算核对', documentIds: ['doc'] }] })
    api.aiConversationMessages.mockResolvedValue({ success: true, messages: [{ id: 'answer', role: 'assistant', content: '预算为 42 万元。', citations: [citation] }] })
    const view = await render()
    await view.findAll('.workspace-tabs button').find(button => button.text() === '文档问答')!.trigger('click')
    await view.get('.citations summary').trigger('click'); await flushPromises()
    expect(view.findComponent({ name: 'AiCitationPreview' }).props('citation')).toEqual(citation)
    expect(view.get('.source-content').text()).toContain('合同.pdf')
    await view.get('.expand-citation').trigger('click'); await flushPromises()
    expect(view.findAllComponents({ name: 'AiCitationPreview' })).toHaveLength(1)
    expect(view.get('.source-content').findComponent({ name: 'AiCitationPreview' }).exists()).toBe(false)
    view.findComponent({ name: 'AiCitationPreview' }).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(view.get('.source-content').findComponent({ name: 'AiCitationPreview' }).exists()).toBe(true)
    await view.findAll('.workspace-tabs button').find(button => button.text().startsWith('文档库'))!.trigger('click')
    expect(view.findComponent({ name: 'AiCitationPreview' }).exists()).toBe(false)
  })
  it('moves keyboard focus into sources and restores the toolbar trigger after Escape', async () => {
    const view = await render(true)
    await view.findAll('.workspace-tabs button').find(button => button.text() === '文档问答')!.trigger('click')
    const toggle = view.findAll('.chat-tools button').find(button => button.text() === '文档与来源')!
    ;(toggle.element as HTMLElement).focus()
    await toggle.trigger('click'); await flushPromises()
    expect(document.activeElement).toBe(view.get('.source-body').element)
    await view.get('.source-body').trigger('keydown', { key: 'Escape' }); await flushPromises()
    expect(view.find('.source-body').exists()).toBe(false)
    expect(document.activeElement).toBe(toggle.element)
  })
  it('uses a modal drawer at compact width and keeps Tab inside its controls', async () => {
    wrapper = mount(AiWorkspace, { attachTo: document.body, global: { stubs: { ElDialog: { template: '<section><slot /></section>' }, Teleport: true } } })
    await flushPromises()
    const view = wrapper
    await view.findAll('.workspace-tabs button').find(button => button.text() === '文档问答')!.trigger('click')
    await view.findAll('.chat-tools button').find(button => button.text() === '文档与来源')!.trigger('click')
    await flushPromises()
    const drawer = view.findComponent({ name: 'ElDrawer' })
    expect(drawer.exists()).toBe(true)
    expect(drawer.props('modal')).toBe(true)
    const controls = Array.from(view.get('.source-body').element.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    controls[controls.length - 1].focus()
    controls[controls.length - 1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.activeElement).toBe(controls[0])
    controls[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.activeElement).toBe(controls[controls.length - 1])
  })
  it('opens full-document processing with ready documents and routes its references to original preview', async () => {
    api.aiDocumentList.mockResolvedValue({ success: true, documents: [{ id: 'ready', name: '合同.pdf', status: 'ready' }, { id: 'pending', name: '解析中.pdf', status: 'processing' }] })
    const view = await render()
    await view.findAll('.workspace-tabs button').find(button => button.text() === '全文处理')!.trigger('click')
    await flushPromises()
    const workflow = view.findComponent({ name: 'AiDocumentWorkflow' })
    expect(workflow.props('documents')).toEqual([{ id: 'ready', name: '合同.pdf', status: 'ready' }])
    const citation = { documentId: 'ready', documentName: '合同.pdf', pageNumber: 2, quote: '预算42万元' }
    workflow.vm.$emit('citation', citation); await flushPromises()
    expect(view.findComponent({ name: 'AiCitationPreview' }).props('citation')).toEqual(citation)
  })
  it('distinguishes built-in text support from missing tools instead of marking everything ready', async () => {
    api.aiLocalToolsGet.mockResolvedValue({ success: true, tools: ['tesseract', 'libreoffice', 'whisper', 'ffmpeg'].map(key => tool(key as AiLocalToolStatus['key'])) })
    const view = await render()
    expect(view.findAll('.capability-grid article')).toHaveLength(6)
    expect(view.findAll('.capability-state.ready')).toHaveLength(2)
    expect(card(view, '图片认字（OCR）').text()).toContain('需要装工具')
    expect(card(view, 'Office 文档').text()).toContain('新格式直接读')
    expect(card(view, 'PDF 文档').text()).toContain('文字版直接读')
    expect(card(view, '音视频转文字').text()).toContain('有字幕直接读')
    expect(view.text()).not.toContain('基础可用')
  })

  it('updates configured model states from both saved dialog values and provider events without claiming verified support', async () => {
    api.aiProcessingPolicyGet.mockResolvedValue({ success: true, policy: { allowModelFallback: true, useSemanticIndex: false } })
    const view = await render()
    const configured = { ...unconfigured, name: '测试模型', baseUrl: 'https://example.com/v1', model: 'vision-candidate', transcriptionModel: 'speech-candidate' }
    view.findComponent({ name: 'AiProviderDialog' }).vm.$emit('updated', configured)
    await flushPromises()
    expect(card(view, '图片认字（OCR）').text()).toContain('模型待验证')
    expect(card(view, '音视频转文字').text()).toContain('云端转写待验证')
    expect(card(view, '图片认字（OCR）').get('.capability-state').classes()).not.toContain('ready')
    const onProviderChanged = api.onAiProviderChanged.mock.calls[0][0] as (config: AiProviderConfig) => void
    onProviderChanged(unconfigured)
    await flushPromises()
    expect(card(view, '图片认字（OCR）').text()).toContain('需要装工具')
    expect(card(view, '音视频转文字').text()).toContain('有字幕直接读')
  })

  it('uses readiness updates from the local tools dialog immediately', async () => {
    const view = await render()
    view.findComponent({ name: 'AiLocalToolsDialog' }).vm.$emit('updated', [tool('tesseract', true), tool('libreoffice', true), tool('ffmpeg', true), tool('whisper', true)])
    await flushPromises()
    expect(card(view, '图片认字（OCR）').text()).toContain('本机工具已装好')
    expect(card(view, 'Office 文档').text()).toContain('新旧都能读')
    expect(card(view, '音视频转文字').text()).toContain('本机工具已装好')
    expect(view.findAll('.capability-state.ready')).toHaveLength(5)
  })

  it('redetects tools on request, disables concurrent requests, and replaces old availability', async () => {
    const view = await render()
    let resolve!: (value: unknown) => void
    api.aiLocalToolsGet.mockImplementationOnce(() => new Promise(res => { resolve = res }))
    await refreshButton(view).trigger('click')
    expect(refreshButton(view).attributes('disabled')).toBeDefined()
    expect(refreshButton(view).text()).toContain('检查中')
    await refreshButton(view).trigger('click')
    expect(api.aiLocalToolsGet).toHaveBeenCalledTimes(2)
    resolve({ success: true, tools: [tool('tesseract', true)] })
    await flushPromises()
    expect(refreshButton(view).attributes('disabled')).toBeUndefined()
    expect(card(view, '图片认字（OCR）').text()).toContain('本机工具已装好')
  })

  it.each(['rejection', 'failure-result'])('recovers from a detection %s and allows retry', async (failure) => {
    if (failure === 'rejection') api.aiLocalToolsGet.mockRejectedValueOnce(new Error('检测工具失败'))
    else api.aiLocalToolsGet.mockResolvedValueOnce({ success: false, error: '检测工具失败' })
    const view = await render()
    expect(ElMessage.error).toHaveBeenCalledWith('检测工具失败')
    expect(card(view, '图片认字（OCR）').text()).toContain('需要装工具')
    expect(view.text()).not.toContain('检查中')
    expect(refreshButton(view).attributes('disabled')).toBeUndefined()
    await refreshButton(view).trigger('click')
    await flushPromises()
    expect(api.aiLocalToolsGet).toHaveBeenCalledTimes(2)
  })

  it('does not overwrite a tool dialog update with an older background detection', async () => {
    let resolve!: (value: unknown) => void
    api.aiLocalToolsGet.mockImplementationOnce(() => new Promise(res => { resolve = res }))
    const view = await render()
    expect(card(view, '图片认字（OCR）').text()).toContain('检查中')
    view.findComponent({ name: 'AiLocalToolsDialog' }).vm.$emit('updated', [tool('tesseract', true)])
    await flushPromises()
    resolve({ success: true, tools: [] })
    await flushPromises()
    expect(card(view, '图片认字（OCR）').text()).toContain('本机工具已装好')
    expect(refreshButton(view).attributes('disabled')).toBeUndefined()
  })
  it('keeps configured models unused for automatic extraction by default and reacts to saved processing policy', async () => {
    api.aiProviderGet.mockResolvedValue({ success: true, config: { ...unconfigured, baseUrl: 'https://example.com/v1', model: 'vision', transcriptionModel: 'speech' } })
    const view = await render()
    expect(card(view, '图片认字（OCR）').text()).toContain('已关闭 AI 帮忙认图')
    expect(card(view, '图片认字（OCR）').text()).not.toContain('模型待验证')
    expect(card(view, '压缩包').text()).toContain('本地关键词找原文')
    view.findComponent({ name: 'AiLocalToolsDialog' }).vm.$emit('policyUpdated', { allowModelFallback: true, useSemanticIndex: true })
    await flushPromises()
    expect(card(view, '图片认字（OCR）').text()).toContain('模型待验证')
    expect(card(view, '压缩包').text()).toContain('已开启语义找原文')
    expect(view.findAll('.workspace-tabs button').some(button => button.text().includes('文档问答'))).toBe(true)
  })
  it('preserves a newly saved policy against an older in-flight settings read', async () => {
    let resolve!: (value: unknown) => void
    api.aiProcessingPolicyGet.mockImplementationOnce(() => new Promise(res => { resolve = res }))
    const view = await render()
    view.findComponent({ name: 'AiLocalToolsDialog' }).vm.$emit('policyUpdated', { allowModelFallback: false, useSemanticIndex: true })
    resolve({ success: true, policy: { allowModelFallback: false, useSemanticIndex: false } })
    await flushPromises()
    expect(card(view, '压缩包').text()).toContain('已开启语义找原文')
  })
  it('supports drag-and-drop import, batch document deletion, task history clearing, and direct chat toggle', async () => {
    const base = { sourceType: 'local', extension: 'txt', size: 120, createdAt: Date.now() }
    api.aiDocumentList.mockResolvedValue({ success: true, documents: [
      { ...base, id: 'd1', name: '笔记1.txt', status: 'ready' },
      { ...base, id: 'd2', name: '笔记2.txt', status: 'ready' },
    ] })
    api.aiTaskList.mockResolvedValue({ success: true, tasks: [
      { id: 't1', taskType: 'import', title: '导入 笔记1.txt', status: 'success', progress: 100, createdAt: Date.now(), updatedAt: Date.now() },
    ] })
    api.aiImportFiles.mockResolvedValue({ success: true, documents: [{ ...base, id: 'd3', name: '拖入.txt', status: 'ready' }], taskIds: ['t2'] })
    api.aiDocumentDeleteBatch.mockResolvedValue({ success: true, deleted: 2 })
    api.aiTaskClearHistory.mockResolvedValue({ success: true, cleared: 1 })
    api.getPathForFile.mockReturnValue('C:/docs/拖入.txt')
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as Awaited<ReturnType<typeof ElMessageBox.confirm>>)
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() }))

    const view = await render()
    const droppedFile = new File(['hello'], '拖入.txt', { type: 'text/plain' })
    await view.get('.ai-workspace').trigger('drop', { dataTransfer: { types: ['Files'], files: [droppedFile] } })
    await flushPromises()
    expect(api.aiImportFiles).toHaveBeenCalledWith([{ localPath: 'C:/docs/拖入.txt', fileName: '拖入.txt' }])

    await view.get('input[aria-label="全选当前文档"]').setValue(true)
    await view.get('[aria-label="批量删除已选文档"]').trigger('click'); await flushPromises()
    expect(api.aiDocumentDeleteBatch).toHaveBeenCalledWith(['d1', 'd2'])

    await view.findAll('.workspace-tabs button').find(button => button.text().startsWith('AI 任务'))!.trigger('click')
    await view.findAll('button').find(btn => btn.text().includes('清空历史'))!.trigger('click'); await flushPromises()
    expect(api.aiTaskClearHistory).toHaveBeenCalledOnce()

    api.aiDocumentList.mockResolvedValue({ success: true, documents: [] })
    await view.findAll('button').find(btn => btn.text() === '刷新')!.trigger('click'); await flushPromises()
    await view.findAll('.workspace-tabs button').find(button => button.text() === '文档问答')!.trigger('click')
    await view.get('textarea').setValue('你好世界')
    const sendBtn = () => view.findAll('.composer button').find(btn => btn.text().includes('发送'))!
    expect(sendBtn().attributes('disabled')).toBeUndefined()
    await view.get('input[aria-label="无匹配时直接对话"]').setValue(false)
    expect(sendBtn().attributes('disabled')).toBeDefined()
  })
  it('filters documents by cloud/local source and refreshes when cloud files are imported', async () => {
    const base = { extension: 'pdf', size: 512, createdAt: Date.now() }
    api.aiDocumentList.mockResolvedValue({ success: true, documents: [
      { ...base, id: 'c1', name: '网盘资料.pdf', sourceType: 'cloud', status: 'ready' },
      { ...base, id: 'l1', name: '本地资料.pdf', sourceType: 'local', status: 'ready' },
    ] })
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: vi.fn() }))
    const view = await render()
    view.findComponent({ name: 'AiCloudFilePickerDialog' }).vm.$emit('imported', { count: 1 })
    await flushPromises()
    expect(view.findAll('.document-row:not(.head)')).toHaveLength(2)
    await view.get('select[aria-label="筛选文档来源"]').setValue('cloud')
    expect(view.findAll('.document-row:not(.head)')).toHaveLength(1)
    expect(view.get('.document-row:not(.head)').text()).toContain('网盘资料.pdf')
    await view.get('select[aria-label="筛选文档来源"]').setValue('local')
    expect(view.get('.document-row:not(.head)').text()).toContain('本地资料.pdf')
  })
})
