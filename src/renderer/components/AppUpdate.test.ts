// @vitest-environment jsdom
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { AppUpdateState } from '../../shared/app-update'
const api = vi.hoisted(() => ({ getAppUpdateState: vi.fn(), onAppUpdateChanged: vi.fn(), checkAppUpdate: vi.fn(),
  downloadAppUpdate: vi.fn(), installAppUpdate: vi.fn(), openExternal: vi.fn(), error: vi.fn(), unsubscribe: vi.fn() }))
vi.mock('../api/ipc', () => ({ electronApi: api }))
vi.mock('element-plus/es/components/message/index.mjs', () => ({ ElMessage: { error: api.error } }))
vi.mock('element-plus/es/components/dialog/style/css.mjs', () => ({}))
import AppUpdate from './AppUpdate.vue'
import AppUpdateNotice from './AppUpdateNotice.vue'
import { useAppUpdateStore } from '../stores/app-update'
let wrapper: VueWrapper | undefined
let disconnect: (() => void) | undefined
let emit: (state: AppUpdateState) => void
beforeEach(() => {
  vi.clearAllMocks()
  api.onAppUpdateChanged.mockImplementation(callback => { emit = callback; return api.unsubscribe })
  api.getAppUpdateState.mockResolvedValue({ phase: 'idle', revision: 0 })
  vi.stubGlobal('__APP_VERSION__', '0.2.3')
})
afterEach(() => { disconnect?.(); disconnect = undefined; wrapper?.unmount(); wrapper = undefined; localStorage.clear(); vi.unstubAllGlobals() })

function mountSettings() {
  const pinia = createPinia()
  disconnect = useAppUpdateStore(pinia).connect()
  return mount(AppUpdate, { global: { plugins: [pinia] } })
}

async function mountNotice() {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/settings', component: AppUpdate },
  ] })
  await router.push('/')
  wrapper = mount(AppUpdateNotice, { global: { plugins: [createPinia(), router] } })
  await flushPromises()
  return router
}

function visibleNotice() {
  const notice = document.querySelector('.update-notice')
  return notice?.closest<HTMLElement>('.el-overlay')?.style.display === 'none' ? null : notice
}

it('shows disabled builds without offering downloads or installation', async () => {
  api.getAppUpdateState.mockResolvedValue({ phase: 'disabled', revision: 0 })
  wrapper = mountSettings(); await flushPromises()
  expect(wrapper.text()).toContain('暂不支持')
  expect(wrapper.findAll('button')).toHaveLength(0)
})
it('ignores stale status responses and unregisters the listener on unmount', async () => {
  let resolve!: (state: AppUpdateState) => void
  api.getAppUpdateState.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  wrapper = mountSettings()
  emit({ phase: 'available', version: '0.3.0', revision: 2 })
  resolve({ phase: 'idle', revision: 0 }); await flushPromises()
  expect(wrapper.text()).toContain('0.3.0')
  disconnect?.(); disconnect = undefined
  expect(api.unsubscribe).toHaveBeenCalledOnce()
})
it('offers installation only after download verification and displays task errors', async () => {
  wrapper = mountSettings(); await flushPromises()
  emit({ phase: 'downloading', percent: 50, revision: 1 }); await flushPromises()
  expect(wrapper.text()).not.toContain('安装并重启')
  emit({ phase: 'downloaded', version: '0.3.0', revision: 2 }); await flushPromises()
  api.installAppUpdate.mockResolvedValue({ success: false, error: '任务仍在运行', state: { phase: 'downloaded', revision: 2 } })
  await wrapper.get('button').trigger('click'); await flushPromises()
  expect(api.installAppUpdate).toHaveBeenCalledOnce()
  expect(api.error).toHaveBeenCalledWith('任务仍在运行')
})

it('dismisses a pushed version while keeping the settings entry, then shows the next version', async () => {
  const router = await mountNotice()
  emit({ phase: 'available', version: '0.3.0', revision: 1 }); await flushPromises()
  expect(visibleNotice()?.querySelector('.notice-versions strong')?.textContent).toBe('0.2.3')
  document.querySelector<HTMLButtonElement>('.notice-later')?.click()
  await flushPromises()
  expect(visibleNotice()).toBeNull()
  expect(wrapper?.get('a').attributes('href')).toBe('/settings?section=about')
  emit({ phase: 'available', version: '0.3.0', revision: 2 }); await flushPromises()
  expect(visibleNotice()).toBeNull()
  emit({ phase: 'available', version: '0.4.0', revision: 3 }); await flushPromises()
  expect(document.querySelector('.notice-heading')?.textContent).toContain('发现新版本 0.4.0')
  await router.push('/settings?section=about'); await flushPromises()
  expect(visibleNotice()).toBeNull()
})

it('offers the release page when a checksum is unavailable', async () => {
  await mountNotice()
  const releaseUrl = 'https://github.com/CYU1102/Panlite/releases/tag/v0.3.0'
  api.openExternal.mockResolvedValue({ success: true })
  emit({ phase: 'available', version: '0.3.0', releaseUrl, revision: 1 }); await flushPromises()
  document.querySelector<HTMLButtonElement>('.notice-primary')?.click()
  await flushPromises()
  expect(api.openExternal).toHaveBeenCalledWith(releaseUrl)
  expect(api.downloadAppUpdate).not.toHaveBeenCalled()
})

it('shows progress and announces the verified installer after a dismissed download', async () => {
  await mountNotice()
  emit({ phase: 'downloading', version: '0.3.0', percent: 60, revision: 1 }); await flushPromises()
  expect(document.querySelector('progress')?.value).toBe(60)
  document.querySelector<HTMLButtonElement>('.notice-later')?.click()
  await flushPromises()
  expect(visibleNotice()).toBeNull()
  emit({ phase: 'downloaded', version: '0.3.0', percent: 100, revision: 2 }); await flushPromises()
  expect(document.querySelector('.notice-primary')?.textContent).toContain('安装并重启')
  expect(api.installAppUpdate).not.toHaveBeenCalled()
})

it('starts the local download from the centered dialog after unlock', async () => {
  await mountNotice()
  await wrapper?.setProps({ locked: true })
  emit({ phase: 'available', version: '0.3.0', revision: 1 }); await flushPromises()
  expect(document.querySelector('.update-notice')).toBeNull()
  await wrapper?.setProps({ locked: false })
  await flushPromises()
  api.downloadAppUpdate.mockResolvedValue({ success: true, state: { phase: 'downloading', version: '0.3.0', revision: 2, percent: 31 } })
  document.querySelector<HTMLButtonElement>('.notice-primary')?.click()
  await flushPromises()
  expect(api.downloadAppUpdate).toHaveBeenCalledOnce()
  expect(document.querySelector('progress')?.value).toBe(31)
})
