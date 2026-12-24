import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { DriveAccount, Platform } from '@shared/types'
import { electronApi } from '../api/ipc'
import { useLatestRequest } from '../composables/useLatestRequest'
import { useAppStore } from './app'

type AccountStatusUpdate = { status: DriveAccount['status']; lastCheckAt: number }

export const useAccountStore = defineStore('account', () => {
  const accounts = ref<Omit<DriveAccount, 'credential'>[]>([])
  const loading = ref(false)
  const loadError = ref('')
  const checkingIds = ref(new Set<string>())
  const listRequest = useLatestRequest()
  // Merge status changes and deletions that complete while the latest list is in flight.
  let pendingListUpdates: Map<string, AccountStatusUpdate | null> | undefined

  const activeAccounts = computed(() => accounts.value.filter(account => account.status === 'active'))
  const quarkAccounts = computed(() => accounts.value.filter((a) => a.platform === 'quark'))
  const baiduAccounts = computed(() => accounts.value.filter((a) => a.platform === 'baidu'))

  function getAccountsByPlatform(platform: Platform) {
    return accounts.value.filter((a) => a.platform === platform)
  }

  async function fetchAccounts() {
    const request = listRequest.start()
    const updates = new Map<string, AccountStatusUpdate | null>()
    pendingListUpdates = updates
    loading.value = true
    loadError.value = ''
    try {
      const result = await electronApi.listAccounts()
      if (listRequest.isCurrent(request)) {
        if (result.success) {
          accounts.value = result.accounts.flatMap(account => {
            const update = updates.get(account.id)
            if (update === null) return []
            return [update && update.lastCheckAt >= (account.lastCheckAt ?? 0) ? { ...account, ...update } : account]
          })
        } else {
          loadError.value = result.error || '无法获取账号列表'
        }
      }
      return result
    } catch (error) {
      if (listRequest.isCurrent(request)) loadError.value = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      if (listRequest.isCurrent(request)) {
        pendingListUpdates = undefined
        loading.value = false
      }
    }
  }

  async function deleteAccount(id: string) {
    const result = await electronApi.deleteAccount(id)
    if (result.success) {
      pendingListUpdates?.set(id, null)
      accounts.value = accounts.value.filter((a) => a.id !== id)
      const appStore = useAppStore()
      if (appStore.currentAccount?.id === id) appStore.setAccount(null)
    }
    return result
  }

  async function checkAccount(id: string) {
    if (checkingIds.value.has(id)) return
    checkingIds.value.add(id)
    try {
      const result = await electronApi.checkAccount(id)
      const { status, lastCheckAt } = result
      if (status && lastCheckAt !== undefined && accounts.value.some(account => account.id === id)) {
        const update = { status, lastCheckAt }
        pendingListUpdates?.set(id, update)
        accounts.value = accounts.value.map(account => account.id === id ? { ...account, ...update } : account)
        const appStore = useAppStore()
        if (appStore.currentAccount?.id === id) {
          appStore.currentAccount = { ...appStore.currentAccount, ...update }
        }
      }
      return result
    } finally {
      checkingIds.value.delete(id)
    }
  }

  return {
    accounts,
    activeAccounts,
    loading,
    loadError,
    checkingIds,
    quarkAccounts,
    baiduAccounts,
    getAccountsByPlatform,
    fetchAccounts,
    deleteAccount,
    checkAccount,
  }
})
