import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { Platform, DriveAccount } from '@shared/types'
import { electronApi } from '../api/ipc'

export type AppTheme = 'light' | 'dark'

export const useAppStore = defineStore('app', () => {
  const currentPlatform = ref<Platform>('quark')
  const currentAccount = ref<Omit<DriveAccount, 'credential'> | null>(null)
  const currentPath = ref('0')
  const currentPathName = ref('根目录')
  const pathStack = ref<{ id: string; name: string }[]>([{ id: '0', name: '根目录' }])

  const isSearching = ref(false)
  const searchKeyword = ref('')
  const refreshKey = ref(0)
  const selectedCount = ref(0)

  // 全局壳层状态：运行中任务数与命令面板开关
  const activeTaskCount = ref(0)
  const commandPaletteOpen = ref(false)

  const hasAccount = computed(() => currentAccount.value !== null)

  function setPlatform(platform: Platform) {
    currentPlatform.value = platform
    currentAccount.value = null
    resetPath()
    clearSearch()
  }

  function setAccount(account: Omit<DriveAccount, 'credential'> | null) {
    currentAccount.value = account
    if (account) currentPlatform.value = account.platform
    resetPath()
    clearSearch()
  }

  function resetPath() {
    selectedCount.value = 0
    currentPath.value = '0'
    currentPathName.value = '根目录'
    pathStack.value = [{ id: '0', name: '根目录' }]
  }

  function navigateTo(id: string, name: string) {
    currentPath.value = id
    currentPathName.value = name
    pathStack.value.push({ id, name })
    clearSearch()
  }

  function navigateBack() {
    if (pathStack.value.length > 1) {
      pathStack.value.pop()
      const last = pathStack.value[pathStack.value.length - 1]
      currentPath.value = last.id
      currentPathName.value = last.name
    }
    clearSearch()
  }

  function startSearch(keyword: string) {
    searchKeyword.value = keyword
    isSearching.value = true
  }

  function clearSearch() {
    searchKeyword.value = ''
    isSearching.value = false
  }

  async function refreshActiveTaskCount() {
    try {
      const result = await electronApi.listTasks()
      if (!result?.success || !Array.isArray(result.tasks)) return
      activeTaskCount.value = result.tasks.filter(
        (task: { status?: string }) => task.status === 'running' || task.status === 'pending',
      ).length
    } catch {
      // 忽略静默轮询异常
    }
  }

  // ── 主题管理 ──
  const theme = ref<AppTheme>('light')

  function applyTheme(value: AppTheme) {
    document.documentElement.classList.toggle('dark', value === 'dark')
  }

  async function loadTheme() {
    try {
      const result = await electronApi.getSetting('theme')
      const saved = result.success && result.value === 'dark' ? 'dark' : 'light'
      theme.value = saved
      applyTheme(saved)
    } catch {
      applyTheme(theme.value)
    }
  }

  async function setTheme(value: AppTheme) {
    theme.value = value
    applyTheme(value)
    try { await electronApi.setSetting('theme', value) } catch { /* 持久化失败不影响本次会话 */ }
  }

  async function toggleTheme() {
    await setTheme(theme.value === 'dark' ? 'light' : 'dark')
  }

  return {
    currentPlatform,
    currentAccount,
    currentPath,
    currentPathName,
    pathStack,
    isSearching,
    searchKeyword,
    refreshKey,
    selectedCount,
    activeTaskCount,
    commandPaletteOpen,
    hasAccount,
    setPlatform,
    setAccount,
    resetPath,
    navigateTo,
    navigateBack,
    startSearch,
    clearSearch,
    refreshActiveTaskCount,
    theme,
    loadTheme,
    setTheme,
    toggleTheme,
  }
})
