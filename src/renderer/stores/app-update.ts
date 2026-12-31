import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus/es/components/message/index.mjs'
import type { AppUpdateState } from '@shared/app-update'
import { electronApi } from '../api/ipc'

const DISMISS_KEY = 'panlite:app-update-dismissed'
type UpdateAction = 'checkAppUpdate' | 'downloadAppUpdate' | 'installAppUpdate' | 'openRelease'

function readDismissal() {
  try { return localStorage.getItem(DISMISS_KEY) } catch { return null }
}

export const useAppUpdateStore = defineStore('app-update', () => {
  const state = ref<AppUpdateState>({ phase: 'disabled', revision: -1 })
  const busy = ref(false)
  const dismissed = ref(readDismissal())
  const noticeKey = computed(() => {
    const { phase, version } = state.value
    if (!version) return null
    if (['available', 'downloading', 'downloaded'].includes(phase)) return `${phase}:${version}`
    return null
  })
  const showNotice = computed(() => noticeKey.value !== null && dismissed.value !== noticeKey.value)

  function receive(next: AppUpdateState) {
    if (next.revision >= state.value.revision) state.value = next
  }

  function connect() {
    let active = true
    const unsubscribe = electronApi.onAppUpdateChanged?.(next => { if (active) receive(next) })
    void electronApi.getAppUpdateState?.().then(next => { if (active) receive(next) }).catch(() => {
      if (active && state.value.revision === -1) state.value = { phase: 'error', revision: -1, message: '无法读取更新状态。' }
    })
    return () => { active = false; unsubscribe?.() }
  }

  function dismiss() {
    if (!noticeKey.value) return
    dismissed.value = noticeKey.value
    try { localStorage.setItem(DISMISS_KEY, noticeKey.value) } catch { /* Keep the in-session dismissal. */ }
  }

  async function act(action: UpdateAction) {
    if (busy.value) return
    busy.value = true
    try {
      if (action === 'openRelease') {
        if (!state.value.releaseUrl) return
        const result = await electronApi.openExternal(state.value.releaseUrl)
        if (!result.success) ElMessage.error(result.error || '无法打开版本发布页')
      } else {
        const result = await electronApi[action]()
        receive(result.state)
        if (!result.success) ElMessage.error(result.error || '更新操作失败')
      }
    } catch { ElMessage.error('无法连接更新服务，请稍后重试') }
    finally { busy.value = false }
  }

  return { state, busy, showNotice, connect, dismiss, act }
})
