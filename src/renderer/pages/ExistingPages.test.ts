// @vitest-environment jsdom
import { shallowMount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DriveAccount, FileItem } from '@shared/types'

const api = vi.hoisted(() => ({ listAccounts: vi.fn(), checkAccount: vi.fn(), deleteAccount: vi.fn(), getAccountMembership: vi.fn(),
  listFiles: vi.fn(), batchShare: vi.fn(), batchTransfer: vi.fn(), cloudTransfer: vi.fn(), subscriptionList: vi.fn(),
  subscriptionAdd: vi.fn(), subscriptionToggle: vi.fn(), subscriptionRemove: vi.fn(), subscriptionRunNow: vi.fn(),
  shareList: vi.fn(), shareDelete: vi.fn(), shareCancel: vi.fn(), transferList: vi.fn(), transferDelete: vi.fn(),
  searchFiles: vi.fn(), getAccountQuota: vi.fn(), getAllSettings: vi.fn(), setSetting: vi.fn(), getClipboardMonitor: vi.fn(),
  setClipboardMonitor: vi.fn(), getGlobalShortcuts: vi.fn(), setGlobalShortcuts: vi.fn(), searchSourcesList: vi.fn(),
  tgChannelsList: vi.fn(), crawlerSourcesList: vi.fn(), kkSourcesList: vi.fn(), linkVerify: vi.fn(), openExternal: vi.fn(),
  onResourceShareOpen: vi.fn(() => () => {}),
  success: vi.fn(), error: vi.fn(), warning: vi.fn(), confirm: vi.fn(), prompt: vi.fn(), push: vi.fn(), replace: vi.fn() }))
vi.mock('../api/ipc', () => ({ electronApi: api }))
vi.mock('element-plus/es/components/message/index.mjs', () => ({ ElMessage: api }))
vi.mock('element-plus/es/components/message-box/index.mjs', () => ({ ElMessageBox: api }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: api.push, replace: api.replace }), useRoute: () => ({ query: {} }) }))
import { useAccountStore } from '../stores/account'
import BatchShare from './BatchShare.vue'
import BatchTransfer from './BatchTransfer.vue'
import CloudTransfer from './CloudTransfer.vue'
import ShareLinks from './ShareLinks.vue'
import TransferRecords from './TransferRecords.vue'
import GlobalSearch from './GlobalSearch.vue'
import Dashboard from './Dashboard.vue'
import Settings from './Settings.vue'
import AccountManager from './AccountManager.vue'
import ResourceSearch from './ResourceSearch.vue'

const accounts = ['a', 'b'].map(id => ({ id, platform: 'quark', nickname: id, loginType: 'cookie', status: 'active', createdAt: 0, updatedAt: 0 })) as Omit<DriveAccount, 'credential'>[]
function file(id: string, accountId = 'a', isDir = false): FileItem {
  return { id, accountId, platform: 'quark', name: `${id}.txt`, isDir, parentId: '0', size: 7, createdAt: 0, updatedAt: 1 }
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
const views: VueWrapper[] = []
let pinia: ReturnType<typeof createPinia>
function model(view: VueWrapper): Record<string, any> { return view.vm as unknown as Record<string, any> }
function render(component: Parameters<typeof shallowMount>[0]) {
  const view = shallowMount(component, { global: { plugins: [pinia], stubs: { RouterLink: { template: '<a><slot /></a>' } } } })
  views.push(view)
  return view
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('__APP_VERSION__', 'fixture')
  localStorage.clear()
  pinia = createPinia(); setActivePinia(pinia)
  useAccountStore().accounts = structuredClone(accounts)
  api.listAccounts.mockResolvedValue({ success: true, accounts: structuredClone(accounts) })
  api.listFiles.mockImplementation(async (id: string) => ({ success: true, files: [file(`${id}-file`, id)], parentId: '0', hasMore: false }))
  for (const method of ['batchShare', 'batchTransfer', 'cloudTransfer', 'shareDelete', 'transferDelete', 'shareCancel', 'setSetting', 'subscriptionAdd', 'subscriptionToggle', 'subscriptionRemove', 'subscriptionRunNow'] as const) api[method].mockResolvedValue({ success: true })
  api.subscriptionList.mockResolvedValue({ success: true, subscriptions: [] })
  api.shareList.mockResolvedValue({ success: true, links: [{ id: 'one', status: 'active' }, { id: 'two', status: 'active' }] })
  api.transferList.mockResolvedValue({ success: true, records: [{ id: 'one' }, { id: 'two' }] })
  api.confirm.mockResolvedValue('confirm')
  api.getAllSettings.mockResolvedValue({ success: true, settings: {} })
  api.getClipboardMonitor.mockResolvedValue({ success: true, enabled: true })
  api.getGlobalShortcuts.mockResolvedValue({ success: true, enabled: true })
  api.searchSourcesList.mockResolvedValue({ success: true, sources: [] })
  api.tgChannelsList.mockResolvedValue({ success: true, channels: [] })
  api.crawlerSourcesList.mockResolvedValue({ success: true, sources: [] })
  api.kkSourcesList.mockResolvedValue({ success: true, sources: [] })
  api.getAccountMembership.mockResolvedValue({ success: false, error: 'fixture unavailable' })
})
afterEach(() => { views.splice(0).forEach(view => view.unmount()); vi.unstubAllGlobals() })

describe('batch and cloud operations', () => {
  it('loads a preselected account and clears share selection when the account changes', async () => {
    const view = render(BatchShare); await flushPromises()
    expect(api.listFiles).toHaveBeenCalledTimes(1)
    expect(api.listFiles).toHaveBeenCalledWith('a', '0')
    const vm = model(view)
    vm.onToggle(vm.files[0]); expect(vm.selectedFiles).toHaveLength(1)
    const selects = view.findAllComponents({ name: 'ElSelect' })
    selects[1].vm.$emit('update:modelValue', 'b'); await flushPromises()
    expect(vm.selectedFiles).toHaveLength(0)
    expect(vm.files[0].accountId).toBe('b')
  })

  it('does not display late directory results from an old share account', async () => {
    const old = deferred<unknown>()
    api.listFiles.mockImplementation((id: string) => id === 'a' ? old.promise : Promise.resolve({ success: true, files: [file('new', 'b')] }))
    const vm = model(render(BatchShare)); await flushPromises()
    vm.selectedAccountId = 'b'; await flushPromises()
    old.resolve({ success: true, files: [file('stale')] }); await flushPromises()
    expect(vm.files.map((item: FileItem) => item.id)).toEqual(['new'])
  })

  it('continues individual shares after an error and clears only queued items from the selection', async () => {
    const vm = model(render(BatchShare)); await flushPromises()
    vm.selectedFiles = ['one', 'two', 'three', 'four'].map(id => file(id)); vm.shareMode = 'separate'
    const first = deferred<unknown>()
    api.batchShare.mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(new Error('fixture unavailable'))
      .mockResolvedValueOnce({ success: false, error: 'fixture failure' })
      .mockResolvedValueOnce({ success: true })
    const submitting = vm.onSubmit(); await flushPromises()
    vm.selectedFiles.push(file('later'))
    first.resolve({ success: true }); await submitting
    expect(api.batchShare.mock.calls.map(([accountId, items]) => [accountId, items[0].fileId])).toEqual([
      ['a', 'one'], ['a', 'two'], ['a', 'three'], ['a', 'four'],
    ])
    expect(vm.selectedFiles.map((item: FileItem) => item.id)).toEqual(['two', 'three', 'later'])
    expect(api.warning).toHaveBeenCalledWith(expect.stringContaining('已创建 2 个分享任务，2 个失败'))
  })

  it('parses legacy passwords, preserves case-sensitive IDs, and uses the selected target', async () => {
    const vm = model(render(BatchTransfer)); await flushPromises()
    expect(api.listFiles).toHaveBeenCalledTimes(1)
    expect(api.listFiles).toHaveBeenCalledWith('a', '0')
    vm.platform = 'baidu'; await flushPromises(); vm.selectedAccountId = 'baidu-account'
    vm.bulkText = 'https://pan.baidu.com/share/init?surl=abcDEF 提取码: a1B2\nhttps://pan.baidu.com/s/1ABCdef'
    await flushPromises(); await vm.onSubmit()
    expect(api.batchTransfer).toHaveBeenCalledWith('baidu-account', [
      { url: 'https://pan.baidu.com/s/1abcDEF', password: 'a1B2' }, { url: 'https://pan.baidu.com/s/1ABCdef', password: undefined },
    ], undefined, undefined, undefined)
  })

  it('allows a corrected extraction password after failed verification', async () => {
    const vm = model(render(BatchTransfer)); await flushPromises()
    vm.bulkText = 'https://pan.quark.cn/s/abc 提取码: bad1'; await flushPromises()
    api.linkVerify.mockResolvedValueOnce({ success: true, results: [{ url: 'https://pan.quark.cn/s/abc', valid: false }] })
    await vm.onVerifyLinks(); expect(vm.validLinks).toHaveLength(0)
    vm.bulkText = 'https://pan.quark.cn/s/abc 提取码: good'; await flushPromises()
    expect(vm.validLinks).toHaveLength(1)
  })

  it('queues only verified links and preserves skipped lines in the transfer draft', async () => {
    const vm = model(render(BatchTransfer)); await flushPromises()
    const accepted = 'https://pan.quark.cn/s/good'
    const skipped = 'https://pan.quark.cn/s/bad'
    const other = 'https://pan.baidu.com/s/1abcDEF'
    vm.bulkText = [accepted, skipped + ' 提取码: bad1', other].join('\n')
    vm.verifyFirst = true
    api.linkVerify.mockResolvedValueOnce({ success: true, results: [{ url: skipped, valid: false }, { url: accepted, valid: true }] })

    await vm.onSubmit()
    expect(api.batchTransfer).toHaveBeenCalledExactlyOnceWith('a', [{ url: accepted, password: undefined }], undefined, undefined, undefined)
    expect(vm.bulkText).toBe([skipped + ' 提取码: bad1', other].join('\n'))
    expect(vm.validLinks).toHaveLength(0)
    expect(api.success).toHaveBeenCalledWith(expect.stringContaining('1 个链接，跳过 1 个无效链接'))
  })

  it('uses the submitted account and leaves a changed draft alone after a late verification', async () => {
    const vm = model(render(BatchTransfer)); await flushPromises()
    const accepted = 'https://pan.quark.cn/s/good'
    const retried = 'https://pan.quark.cn/s/bad'
    vm.bulkText = [accepted, retried + ' 提取码: bad1'].join('\n')
    vm.verifyFirst = true
    const pending = deferred<unknown>()
    api.linkVerify.mockReturnValueOnce(pending.promise)
    const submitting = vm.onSubmit(); await flushPromises()

    vm.selectedAccountId = 'b'
    const newDraft = retried + ' 提取码: good'
    vm.bulkText = newDraft
    pending.resolve({ success: true, results: [{ url: retried, valid: false }, { url: accepted, valid: true }] })
    await submitting

    expect(api.batchTransfer).toHaveBeenCalledExactlyOnceWith('a', [{ url: accepted, password: undefined }], undefined, undefined, undefined)
    expect(vm.bulkText).toBe(newDraft)
    expect(vm.validLinks).toMatchObject([{ url: retried, password: 'good' }])
  })

  it('keeps the current transfer target when a previous folder listing arrives after navigating back', async () => {
    const child = deferred<unknown>()
    const folder = file('folder', 'a', true)
    api.listFiles.mockImplementation((_id: string, parentId: string) => parentId === folder.id
      ? child.promise
      : Promise.resolve({ success: true, files: [folder, file('not-a-directory')] }))
    const view = render(BatchTransfer); await flushPromises()
    const vm = model(view)
    vm.onFolderClick(folder); await flushPromises()
    expect(view.findComponent({ name: 'ShareSubscriptionsPanel' }).props()).toMatchObject({ targetDirId: folder.id, targetDirPath: `/${folder.name}` })
    vm.onGoBack(); await flushPromises()
    child.resolve({ success: true, files: [file('stale', 'a', true)] }); await flushPromises()
    expect(vm.folders).toEqual([folder])
    expect(view.findComponent({ name: 'ShareSubscriptionsPanel' }).props()).toMatchObject({ targetDirId: '0', targetDirPath: '/' })
  })

  it('passes parsed subscription links and the selected target to the subscription panel', async () => {
    const view = render(BatchTransfer)
    const vm = model(view); await flushPromises()
    vm.bulkText = 'https://pan.quark.cn/s/abc 提取码: a1B2'; await flushPromises()
    expect(view.findComponent({ name: 'ShareSubscriptionsPanel' }).props()).toMatchObject({
      accountId: 'a', platform: 'quark', targetDirId: '0', targetDirPath: '/', links: [{ url: 'https://pan.quark.cn/s/abc', password: 'a1B2' }],
    })
  })

  it('submits selected migration IDs and blocks placing a folder inside itself', async () => {
    const vm = model(render(CloudTransfer)); await flushPromises()
    vm.toggleSource(file('one')); await vm.submitTransfer()
    expect(api.cloudTransfer).toHaveBeenCalledWith(expect.objectContaining({ sourceAccountId: 'a', targetAccountId: 'b', files: [expect.objectContaining({ fileId: 'one', fileSize: 7 })], conflictPolicy: 'rename' }))
    vm.targetAccountId = 'a'; await flushPromises()
    const folder = file('folder', 'a', true)
    vm.selectedFiles = [folder]; vm.enterTarget(folder); await flushPromises()
    expect(vm.canSubmit).toBe(false)
    await vm.submitTransfer(); expect(api.cloudTransfer).toHaveBeenCalledTimes(1)
    expect(api.warning).toHaveBeenCalledWith('不能把文件夹迁移到自身或其子目录')
  })

  it('resets only the affected migration side and waits for the new target directory', async () => {
    const vm = model(render(CloudTransfer)); await flushPromises()
    vm.enterSource(file('source-folder', 'a', true)); await flushPromises()
    vm.toggleSource(file('selected'))
    const oldTarget = deferred<unknown>(), currentTarget = deferred<unknown>()
    api.listFiles.mockReturnValueOnce(oldTarget.promise).mockReturnValueOnce(currentTarget.promise)
    vm.enterTarget(file('old-folder', 'b', true))
    vm.targetAccountId = 'a'
    expect(vm.sourceNav.map((folder: { id: string }) => folder.id)).toEqual(['0', 'source-folder'])
    expect(vm.selectedFiles).toHaveLength(1)
    expect(vm.targetNav.map((folder: { id: string }) => folder.id)).toEqual(['0'])

    oldTarget.resolve({ success: true, files: [file('stale', 'b', true)] }); await flushPromises()
    await vm.submitTransfer()
    expect(api.cloudTransfer).not.toHaveBeenCalled()
    expect(vm.targetFolders).toEqual([])
    currentTarget.resolve({ success: true, files: [file('current', 'a', true)] }); await flushPromises()
    expect(vm.canSubmit).toBe(true)
    expect(vm.targetFolders.map((folder: FileItem) => folder.id)).toEqual(['current'])

    vm.enterTarget(vm.targetFolders[0]); await flushPromises()
    vm.sourceAccountId = 'b'; await flushPromises()
    expect(vm.selectedFiles).toEqual([])
    expect(vm.sourceNav.map((folder: { id: string }) => folder.id)).toEqual(['0'])
    expect(vm.targetNav.map((folder: { id: string }) => folder.id)).toEqual(['0', 'current'])
    expect(vm.canSubmit).toBe(false)
  })
})

describe('records and search', () => {
  describe.each([
    ['分享链接', ShareLinks, 'shareList', 'shareDelete', 'links', 'active'],
    ['转存记录', TransferRecords, 'transferList', 'transferDelete', 'records', 'success'],
  ] as const)('%s', (_name, component, list, remove, collection, status) => {
    it('refreshes once after partial deletion using the applied filters', async () => {
      const rows = ['one', 'two', 'three'].map(id => ({ id, status }))
      api[list].mockResolvedValue({ success: true, [collection]: rows })
      const vm = model(render(component)); await flushPromises()
      Object.assign(vm.filters, { platform: 'quark', status, keyword: '  资料  ' })
      await vm.loadData()
      vm.filters.keyword = '未提交的关键词'
      vm.onSelectionChange(vm[collection])
      api[remove].mockRejectedValueOnce(new Error('IPC disconnected'))
        .mockResolvedValueOnce({ success: true })
        .mockResolvedValueOnce({ success: false })

      await vm.onBatchDelete()

      expect(api[remove].mock.calls).toEqual([['one'], ['two'], ['three']])
      expect(api[list]).toHaveBeenCalledTimes(3)
      expect(api[list]).toHaveBeenLastCalledWith({ platform: 'quark', status, keyword: '资料' })
      expect(vm[collection].map((row: { id: string }) => row.id)).toEqual(['one', 'three'])
      expect(vm.selectedRows.map((row: { id: string }) => row.id)).toEqual(['one', 'three'])
      expect(api.warning).toHaveBeenCalledExactlyOnceWith('已删除 1 条记录，2 条删除失败，请重试失败项')
      expect(api.error).not.toHaveBeenCalled()
      expect(api.success).not.toHaveBeenCalled()
    })

    it('keeps acknowledged deletions when the automatic refresh fails', async () => {
      const vm = model(render(component)); await flushPromises()
      vm.onSelectionChange(vm[collection])
      api[remove].mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false })
      api[list].mockRejectedValueOnce(new Error('IPC disconnected'))

      await vm.onBatchDelete()

      expect(vm[collection].map((row: { id: string }) => row.id)).toEqual(['two'])
      expect(vm.selectedRows.map((row: { id: string }) => row.id)).toEqual(['two'])
      expect(api.warning).toHaveBeenCalledWith('已删除 1 条记录，1 条删除失败，请重试失败项')
      expect(api.error).toHaveBeenCalledWith('列表刷新失败，请点击刷新重试：IPC disconnected')
    })
  })

  it('does not mark a remote share cancelled when the IPC operation fails', async () => {
    const vm = model(render(ShareLinks)); await flushPromises()
    api.shareCancel.mockResolvedValueOnce({ success: false, error: 'fixture remote error' })
    const row = vm.links[0]; await vm.onCancel(row)
    expect(row.status).toBe('active'); expect(api.error).toHaveBeenCalledWith('fixture remote error')
  })

  it('retains successful account search results alongside provider errors', async () => {
    api.searchFiles.mockImplementation(async (id: string) => id === 'a' ? { success: true, files: [file('found')] } : { success: false, error: 'fixture expired' })
    const vm = model(render(GlobalSearch)); await flushPromises()
    vm.keyword = 'report'; vm.minSizeMb = 2; await vm.runSearch()
    expect(api.searchFiles).toHaveBeenCalledWith('a', 'report', expect.objectContaining({ minSize: 2 * 1024 * 1024 }))
    expect(vm.results).toHaveLength(1); expect(vm.failures[0].error).toBe('fixture expired')
    expect(vm.history[0].failureCount).toBe(1)
  })

  it('keeps the latest search results when an earlier search finishes later', async () => {
    const old = deferred<unknown>()
    api.searchFiles.mockImplementation((_id: string, keyword: string) => keyword === 'old' ? old.promise : Promise.resolve({ success: true, files: [file('new')] }))
    const vm = model(render(GlobalSearch)); await flushPromises()
    vm.keyword = 'old'; const earlier = vm.runSearch()
    vm.keyword = 'new'; await vm.runSearch()
    old.resolve({ success: true, files: [file('old')] }); await earlier
    expect(vm.results.every((item: FileItem) => item.id === 'new')).toBe(true)
    expect(vm.history[0].query.keyword).toBe('new')
  })

  it('invalidates a search when its conditions change even without submitting a replacement', async () => {
    const previous = deferred<unknown>()
    api.searchFiles.mockReturnValue(previous.promise)
    const vm = model(render(GlobalSearch)); await flushPromises()
    vm.keyword = '报告'
    const pending = vm.runSearch()
    vm.selectedFileTypes = ['document']
    expect(vm.searching).toBe(false)
    vm.selectedFileTypes = []

    previous.resolve({ success: true, files: [file('stale')] })
    await pending

    expect(vm.results).toEqual([])
    expect(vm.failures).toEqual([])
    expect(vm.history).toEqual([])
    expect(vm.hasSearched).toBe(false)
  })

  it('uses the selected active accounts and sends only file filters to each search', async () => {
    api.searchFiles.mockImplementation(async (_accountId: string, _keyword: string, filters: unknown) => {
      structuredClone(filters)
      return { success: true, files: [
        { ...file('older', 'b'), size: 3 * 1024 * 1024, updatedAt: 10 },
        { ...file('newer', 'b'), size: 3 * 1024 * 1024, updatedAt: 20 },
      ] }
    })
    localStorage.setItem('panlite:saved-global-searches:v1', JSON.stringify([{
      id: 'saved', name: '报告', query: { keyword: '报告', filters: {
        accountIds: ['b'], platforms: ['quark'], fileTypes: ['document'], minSize: 2 * 1024 * 1024,
      } },
    }]))
    const view = render(GlobalSearch)
    const vm = model(view); await flushPromises()

    await view.get('.collection-open').trigger('click')
    await flushPromises()

    expect(api.searchFiles).toHaveBeenCalledExactlyOnceWith('b', '报告', { fileTypes: ['document'], minSize: 2 * 1024 * 1024 })
    expect(vm.searchTargetCount).toBe(1)
    expect(vm.results.map((item: FileItem) => item.id)).toEqual(['newer', 'older'])
    vm.selectedPlatforms = ['baidu']
    expect(vm.searchTargetCount).toBe(0)
    expect(vm.results).toEqual([])
    expect(api.searchFiles).toHaveBeenCalledTimes(1)
  })
})

describe('settings and account overview', () => {
  it('retains unsaved settings when switching categories and stays dirty after a failed save', async () => {
    const vm = model(render(Settings)); await flushPromises()
    expect(vm.hasChanges).toBe(false)
    vm.form.transferParallelChunks = 6
    vm.activeCategory = 'accounts'; await flushPromises()
    expect(vm.hasChanges).toBe(true)
    expect(vm.form.transferParallelChunks).toBe(6)
    api.setSetting.mockResolvedValueOnce({ success: false, error: 'fixture rejected' })
    await vm.onSave()
    expect(vm.hasChanges).toBe(true)
    expect(vm.lastSaveError).toContain('保存失败')
    await vm.onSave()
    expect(api.setSetting).toHaveBeenCalledWith('transferParallelChunks', '6')
    expect(vm.hasChanges).toBe(false)
    expect(vm.lastSaveError).toBe('')
  })

  it('keeps edits made during a save marked as unsaved', async () => {
    const vm = model(render(Settings)); await flushPromises()
    vm.form.requestDelayMs = 400
    const pending = deferred<{ success: boolean }>()
    api.setSetting.mockReturnValueOnce(pending.promise)
    const save = vm.onSave()
    vm.form.requestDelayMs = 500
    pending.resolve({ success: true }); await save
    expect(api.setSetting).toHaveBeenCalledWith('requestDelayMs', '400')
    expect(vm.hasChanges).toBe(true)
  })

  it('allows retrying a partial save after the form is restored to its old values', async () => {
    const view = render(Settings); await flushPromises(); const vm = model(view)
    vm.form.baiduClientId = 'draft-client'
    api.setSetting.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false, error: 'fixture partial save' })
    await vm.onSave()
    vm.form.baiduClientId = ''; await flushPromises()
    expect(vm.hasChanges).toBe(false)
    expect(vm.lastSaveError).toContain('保存失败')
    const saveButton = view.findAllComponents({ name: 'ElButton' }).find(button => button.element.closest('.save-bar'))!
    expect(saveButton.props('disabled')).toBe(false)
    await vm.onSave()
    expect(api.setSetting).toHaveBeenLastCalledWith('shareSubscriptionIntervalMinutes', '15')
    expect(vm.lastSaveError).toBe('')
  })

  it('never reports success when saving a setting is rejected by IPC', async () => {
    const vm = model(render(Settings)); await flushPromises()
    api.setSetting.mockResolvedValueOnce({ success: false, error: 'fixture disk error' })
    await vm.onSave()
    expect(api.success).not.toHaveBeenCalledWith('设置已保存')
    expect(api.error).toHaveBeenCalledWith(expect.stringContaining('fixture disk error'))
    expect(vm.saving).toBe(false)
  })

  it('persists normalized settings and reflects a disabled shortcut response', async () => {
    const vm = model(render(Settings)); await flushPromises()
    vm.form.quarkPageSize = 9999; await vm.onSave()
    expect(api.setSetting).toHaveBeenCalledWith('quarkPageSize', '500')
    expect(api.success).toHaveBeenCalledWith('设置已保存')
    api.setGlobalShortcuts.mockResolvedValueOnce({ success: true, enabled: false })
    await vm.onGlobalShortcutsToggle(false); expect(vm.globalShortcutsEnabled).toBe(false)
  })

  it('checks the selected account and keeps failed account deletion in the store', async () => {
    const vm = model(render(AccountManager)); await flushPromises()
    api.getAccountMembership.mockClear()
    api.checkAccount.mockResolvedValueOnce({ success: true, status: 'active', lastCheckAt: 42 })
    await vm.onCheck(accounts[0]); expect(api.checkAccount).toHaveBeenCalledWith('a')
    expect(useAccountStore().accounts[0].lastCheckAt).toBe(42)
    expect(api.listAccounts).toHaveBeenCalledTimes(1)
    expect(api.getAccountMembership).toHaveBeenCalledExactlyOnceWith('a')
    api.deleteAccount.mockResolvedValueOnce({ success: false, error: 'fixture busy' })
    vm.onDelete(accounts[0]); await flushPromises()
    expect(useAccountStore().accounts).toHaveLength(2)
    expect(api.error).toHaveBeenCalledWith('fixture busy')
  })

  it('shows a recorded account check error and clears the old membership', async () => {
    const membership = { known: true, isVip: true, status: 'active', label: 'VIP', fetchedAt: 10 }
    api.getAccountMembership.mockResolvedValueOnce({ success: true, membership })
    const view = render(AccountManager); await flushPromises()
    const vm = model(view)
    expect(vm.memberships.a).toEqual(membership)
    api.checkAccount.mockResolvedValueOnce({ success: false, status: 'error', lastCheckAt: 42, error: 'fixture offline' })

    await vm.onCheck(accounts[0])

    expect(vm.memberships.a).toBeUndefined()
    expect(view.find('[aria-label="a，异常"]').exists()).toBe(true)
    expect(api.error).toHaveBeenCalledWith('检测失败：fixture offline')
    expect(api.listAccounts).toHaveBeenCalledTimes(1)
  })

  it('shows a retry on account list failure and loads accounts after retry', async () => {
    const store = useAccountStore()
    store.accounts = []
    api.listAccounts.mockRejectedValueOnce(new Error('IPC unavailable'))
    const view = render(AccountManager); await flushPromises()
    expect(view.getComponent({ name: 'ElAlert' }).props('title')).toContain('IPC unavailable')
    expect(view.find('.empty-state').exists()).toBe(false)

    await model(view).loadAccounts()

    expect(view.findComponent({ name: 'ElAlert' }).exists()).toBe(false)
    expect(view.findAll('.account-card')).toHaveLength(2)
  })

  it('tracks simultaneous account checks separately and prevents a duplicate check', async () => {
    const view = render(AccountManager); await flushPromises(); const vm = model(view)
    const first = deferred<unknown>(), second = deferred<unknown>()
    api.checkAccount.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const checkA = vm.onCheck(accounts[0]), checkB = vm.onCheck(accounts[1])
    await vm.onCheck(accounts[0])
    expect(api.checkAccount).toHaveBeenCalledTimes(2)
    expect(vm.checkingIds.has('a')).toBe(true); expect(vm.checkingIds.has('b')).toBe(true)
    first.resolve({ success: true, status: 'active' }); await checkA; await flushPromises()
    expect(vm.checkingIds.has('a')).toBe(false)
    expect(vm.checkingIds.has('b')).toBe(true)
    expect(view.get('[aria-label="检测 b 的账号状态"]').attributes('disabled')).toBeDefined()
    await vm.onCheck(accounts[1])
    expect(api.checkAccount).toHaveBeenCalledTimes(2)
    second.resolve({ success: true, status: 'active' }); await checkB
    expect(vm.checkingIds.size).toBe(0)
  })

  it('reports a rejected account deletion separately from dismissing its confirmation', async () => {
    const vm = model(render(AccountManager)); await flushPromises()
    api.deleteAccount.mockRejectedValueOnce(new Error('IPC unavailable'))
    await vm.onDelete(accounts[0])
    expect(api.error).toHaveBeenCalledWith(expect.stringContaining('IPC unavailable'))
    expect(useAccountStore().accounts).toHaveLength(2)
    api.error.mockClear(); api.deleteAccount.mockClear()
    api.confirm.mockRejectedValueOnce('cancel')
    await vm.onDelete(accounts[0])
    expect(api.deleteAccount).not.toHaveBeenCalled()
    expect(api.error).not.toHaveBeenCalled()
  })

  it('does not submit duplicate account deletions while confirmation is pending', async () => {
    const vm = model(render(AccountManager)); await flushPromises()
    const confirmation = deferred<unknown>()
    api.confirm.mockClear().mockReturnValueOnce(confirmation.promise)
    api.deleteAccount.mockResolvedValueOnce({ success: true })
    const first = vm.onDelete(accounts[0])
    await vm.onDelete(accounts[0])
    expect(api.confirm).toHaveBeenCalledTimes(1)
    confirmation.resolve('confirm'); await first
    expect(api.deleteAccount).toHaveBeenCalledTimes(1)
  })

  it('calculates quota totals while preserving unavailable provider results', async () => {
    api.getAccountQuota.mockResolvedValue({ success: true, quotas: [{ accountId: 'a', platform: 'quark', nickname: 'a', quota: { used: 25, total: 100 } }, { accountId: 'b', platform: 'webdav', nickname: 'b', quota: null, error: 'unsupported' }] })
    const vm = model(render(Dashboard)); await flushPromises()
    expect(vm.totalUsed).toBe(25); expect(vm.overallPercent).toBe(25); expect(vm.unsupportedCount).toBe(1)
  })

  it('keeps the last quota snapshot when the newest refresh fails', async () => {
    const firstQuota = { accountId: 'a', platform: 'quark', nickname: 'a', quota: { used: 25, total: 100 } }
    api.getAccountQuota.mockResolvedValue({ success: true, quotas: [firstQuota] })
    const view = render(Dashboard); await flushPromises()
    const vm = model(view)
    const stale = deferred<unknown>()
    api.getAccountQuota.mockReturnValueOnce(stale.promise).mockResolvedValueOnce({ success: false, error: 'fixture busy' })
    const older = vm.loadQuota()
    await vm.loadQuota()
    stale.resolve({ success: true, quotas: [] })
    await older

    expect(vm.quotas).toEqual([firstQuota])
    expect(vm.loading).toBe(false)
    expect(view.getComponent({ name: 'ElAlert' }).props('title')).toBe('容量刷新失败：fixture busy')
    expect(view.find('.empty-state').exists()).toBe(false)
    await vm.loadQuota()
    expect(view.findComponent({ name: 'ElAlert' }).exists()).toBe(false)
  })

  it('loads resource sites and ignores cancelled or subframe failures', async () => {
    api.searchSourcesList.mockResolvedValueOnce({ success: true, sources: [{ id: 'site', name: 'fixture', url: 'https://example.test', capabilities: '["search"]' }] })
    const view = render(ResourceSearch)
    const vm = model(view); await flushPromises()
    vm.selectSite(vm.sites[0]); expect(vm.currentUrl).toBe('https://example.test')
    await view.vm.$nextTick()
    const guest = view.get('.webview')
    await guest.trigger('did-fail-load', { errorCode: -3, isMainFrame: true })
    await guest.trigger('did-fail-load', { errorCode: -2, isMainFrame: false })
    expect(vm.loadError).toBe('')
    await guest.trigger('did-fail-load', { errorCode: -2, isMainFrame: true, errorDescription: 'fixture offline' })
    expect(vm.loadError).toBe('fixture offline')
  })
})
