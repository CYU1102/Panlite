// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'
import type { DriveAccount } from '@shared/types'

const api = vi.hoisted(() => ({ listAccounts: vi.fn(), checkAccount: vi.fn(), deleteAccount: vi.fn(), getSetting: vi.fn(), setSetting: vi.fn() }))
vi.mock('../api/ipc', () => ({ electronApi: api }))
import { useAccountStore } from './account'
import { useAppStore } from './app'

const account = { id: 'fixture', platform: 'baidu', nickname: 'fixture', loginType: 'oauth', status: 'active', createdAt: 0, updatedAt: 0 } as Omit<DriveAccount, 'credential'>
beforeEach(() => { vi.clearAllMocks(); setActivePinia(createPinia()); document.documentElement.classList.remove('dark') })

it('resets navigation, search, selection, and platform when switching accounts', () => {
  const app = useAppStore(); app.navigateTo('folder', 'folder'); app.startSearch('report'); app.selectedCount = 3
  app.setAccount(account)
  expect(app.currentPlatform).toBe('baidu'); expect(app.currentPath).toBe('0'); expect(app.isSearching).toBe(false); expect(app.selectedCount).toBe(0)
})

it('clears the active account only after its deletion succeeds', async () => {
  const store = useAccountStore(); const app = useAppStore(); store.accounts = [account]; app.setAccount(account)
  api.deleteAccount.mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: true })
  await store.deleteAccount(account.id); expect(app.currentAccount?.id).toBe(account.id); expect(store.accounts).toHaveLength(1)
  await store.deleteAccount(account.id); expect(app.currentAccount).toBeNull(); expect(store.accounts).toEqual([])
})

it('releases loading state after a rejected account query', async () => {
  api.listAccounts.mockRejectedValueOnce(new Error('fixture failure')); const store = useAccountStore()
  await expect(store.fetchAccounts()).rejects.toThrow('fixture failure'); expect(store.loading).toBe(false)
})

it('keeps a check result and deletion when an older account snapshot arrives', async () => {
  const store = useAccountStore(), app = useAppStore()
  const removed = { ...account, id: 'removed' }
  const added = { ...account, id: 'added' }
  store.accounts = [Object.freeze({ ...account }), removed]
  app.setAccount(Object.freeze({ ...account }))
  app.navigateTo('folder', 'folder')
  let resolveList!: (value: unknown) => void
  api.listAccounts.mockReturnValueOnce(new Promise(resolve => { resolveList = resolve }))
  const list = store.fetchAccounts()
  api.checkAccount.mockResolvedValueOnce({ success: false, status: 'error', lastCheckAt: 42, error: 'offline' })
  await store.checkAccount(account.id)
  api.deleteAccount.mockResolvedValueOnce({ success: true })
  await store.deleteAccount(removed.id)
  resolveList({ success: true, accounts: [{ ...account }, removed, added] })
  await list

  const checked = { ...account, status: 'error', lastCheckAt: 42 }
  expect(store.accounts).toEqual([checked, added])
  expect(app.currentAccount).toEqual(checked)
  expect(app.currentPath).toBe('folder')
})

it('restores and persists the selected theme', async () => {
  api.getSetting.mockResolvedValueOnce({ success: true, value: 'dark' }); api.setSetting.mockResolvedValueOnce({ success: true })
  const app = useAppStore(); await app.loadTheme(); expect(document.documentElement.classList.contains('dark')).toBe(true)
  await app.toggleTheme(); expect(api.setSetting).toHaveBeenCalledWith('theme', 'light'); expect(document.documentElement.classList.contains('dark')).toBe(false)
})
