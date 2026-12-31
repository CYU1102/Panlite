<template>
  <div class="app-shell" :class="{ 'is-collapsed': sidebarCollapsed }">
    <aside class="sidebar" aria-label="应用导航">
      <div class="sidebar-logo">
        <div class="logo-icon">P</div>
        <div v-if="!sidebarCollapsed" class="logo-copy">
          <span class="logo-text">PanLite</span>
        </div>
      </div>
      <SideMenu :collapsed="sidebarCollapsed" />
      <div class="sidebar-actions">
        <el-tooltip :content="themeActionLabel" placement="right" :disabled="!sidebarCollapsed">
          <button class="shell-action theme-action" type="button" :aria-label="themeActionLabel" @click="appStore.toggleTheme()">
            <component :is="appStore.theme === 'dark' ? Sun : Moon" :size="16" />
            <span v-if="!sidebarCollapsed">{{ appStore.theme === 'dark' ? '浅色外观' : '深色外观' }}</span>
          </button>
        </el-tooltip>
        <el-tooltip :content="compactViewport ? '窄窗口自动收起导航' : collapseActionLabel" placement="right">
          <button
            class="shell-action collapse-action"
            type="button"
            :aria-label="collapseActionLabel"
            :aria-expanded="!sidebarCollapsed"
            :disabled="compactViewport"
            @click="toggleSidebar"
          >
            <component :is="sidebarCollapsed ? PanelLeftOpen : PanelLeftClose" :size="16" />
          </button>
        </el-tooltip>
      </div>
    </aside>

    <div class="main-area">
      <header v-if="showTopBar" class="topbar-wrapper">
        <TopBar />
      </header>

      <main id="main-content" class="content-area" :class="{ 'with-topbar': showTopBar }" aria-label="页面内容">
        <router-view />
      </main>

      <footer class="statusbar-wrapper">
        <StatusBar :locked="appLocked" />
      </footer>
    </div>
    <CommandPalette />
    <AppLockOverlay @lock-change="appLocked = $event" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElNotification } from 'element-plus'
import { Moon, Sun, PanelLeftOpen, PanelLeftClose } from 'lucide-vue-next'
import TopBar from './components/TopBar.vue'
import SideMenu from './components/SideMenu.vue'
import StatusBar from './components/StatusBar.vue'
import AppLockOverlay from './components/AppLockOverlay.vue'
import CommandPalette from './components/CommandPalette.vue'
import { electronApi } from './api/ipc'
import { useAppStore } from './stores/app'

const router = useRouter()
const appStore = useAppStore()
const appLocked = ref(false)
const showTopBar = computed(() => router.currentRoute.value.path === '/files')
const sidebarPreferenceKey = 'panlite:sidebar-collapsed'
function readSidebarPreference() {
  try { return localStorage.getItem(sidebarPreferenceKey) === 'true' } catch { return false }
}
const manuallyCollapsed = ref(readSidebarPreference())
const compactMedia = window.matchMedia('(max-width: 820px)')
const compactViewport = ref(compactMedia.matches)
const sidebarCollapsed = computed(() => manuallyCollapsed.value || compactViewport.value)
const collapseActionLabel = computed(() => sidebarCollapsed.value ? '展开导航' : '收起导航')
const themeActionLabel = computed(() => appStore.theme === 'dark' ? '切换至浅色外观' : '切换至深色外观')

function toggleSidebar() {
  manuallyCollapsed.value = !manuallyCollapsed.value
  try { localStorage.setItem(sidebarPreferenceKey, String(manuallyCollapsed.value)) } catch { /* ignore */ }
}

function updateCompactViewport(event: MediaQueryListEvent) { compactViewport.value = event.matches }

function onGlobalKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    appStore.commandPaletteOpen = !appStore.commandPaletteOpen
  }
}

let unsubscribeNavigate: (() => void) | undefined
let unsubscribeClipboard: (() => void) | undefined
let unsubscribeTask: (() => void) | undefined

onMounted(() => {
  compactMedia.addEventListener('change', updateCompactViewport)
  window.addEventListener('keydown', onGlobalKeydown)
  void appStore.loadTheme()
  void appStore.refreshActiveTaskCount()
  unsubscribeTask = electronApi.onTaskUpdated?.(() => { void appStore.refreshActiveTaskCount() })
  unsubscribeNavigate = electronApi.onAppNavigate((path) => {
    if (typeof path === 'string' && path.startsWith('/')) void router.push(path)
  })
  unsubscribeClipboard = electronApi.onClipboardShareDetected((payload) => {
    if (!payload?.links?.length) return
    const first = payload.links[0]
    const extra = payload.links.length > 1 ? ` 等 ${payload.links.length} 条链接` : ''
    ElNotification({
      title: '检测到网盘分享链接',
      message: `${first.url}${extra}，点击前往批量转存`,
      type: 'info',
      duration: 8000,
      onClick: () => {
        ElNotification.closeAll()
        void router.push({ path: '/batch-transfer', query: { share: payload.text } })
      },
    })
  })
})

onBeforeUnmount(() => {
  compactMedia.removeEventListener('change', updateCompactViewport)
  window.removeEventListener('keydown', onGlobalKeydown)
  unsubscribeTask?.()
  unsubscribeNavigate?.()
  unsubscribeClipboard?.()
})
</script>

<style>
*,
*::before,
*::after {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

html, body, #app {
  width: 100%;
  height: 100%;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-size: 14px;
  color: var(--pl-text);
  background: var(--pl-page-bg);
  -webkit-font-smoothing: antialiased;
}

::-webkit-scrollbar { width: 6px; height: 6px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: var(--pl-border-strong); border-radius: 3px; }
::-webkit-scrollbar-thumb:hover { background: var(--pl-text-muted); }
</style>

<style scoped>
.app-shell {
  display: flex;
  height: 100vh;
  width: 100vw;
  overflow: hidden;
}

.sidebar {
  width: 220px;
  min-width: 220px;
  background: var(--pl-sidebar-bg);
  border-right: 1px solid var(--pl-border);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition: width .16s ease, min-width .16s ease;
}

.sidebar-logo {
  height: 54px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  border-bottom: 1px solid var(--pl-border);
  flex-shrink: 0;
}

.logo-icon {
  width: 30px;
  height: 30px;
  background: var(--pl-primary-gradient);
  border-radius: var(--pl-radius-sm);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-weight: 700;
  font-size: 15px;
  flex-shrink: 0;
  box-shadow: 0 2px 6px rgba(37, 99, 235, 0.25);
}

.logo-copy { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.logo-text {
  font-size: 16px;
  font-weight: 700;
  color: var(--pl-text);
  letter-spacing: -0.02em;
}

.sidebar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-top: 1px solid var(--pl-border);
  flex-shrink: 0;
}
.shell-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 32px;
  border: 0;
  border-radius: var(--pl-radius-sm);
  background: transparent;
  color: var(--pl-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--pl-font-xs);
  transition: background .14s ease, color .14s ease;
}
.shell-action:hover { background: var(--pl-hover); color: var(--pl-text); }
.shell-action:disabled { opacity: .4; cursor: default; }
.theme-action { flex: 1; justify-content: flex-start; padding: 0 8px; }
.collapse-action { width: 32px; flex-shrink: 0; }

.is-collapsed .sidebar { width: 68px; min-width: 68px; }
.is-collapsed .sidebar-logo { justify-content: center; padding: 0; }
.is-collapsed .sidebar-actions { flex-direction: column; padding: 8px; }
.is-collapsed .theme-action { flex: none; width: 34px; justify-content: center; padding: 0; }

.main-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-width: 0;
  background: var(--pl-main-bg);
}

.topbar-wrapper {
  min-height: 0;
  background: transparent;
  display: flex;
  align-items: center;
  padding: 12px 20px 0;
  flex-shrink: 0;
}

.content-area {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 18px 20px 14px;
  background: transparent;
}
.content-area.with-topbar { padding-top: 10px; }
.content-area > * { min-width: 0; min-height: 0; }

.statusbar-wrapper {
  height: 32px;
  min-height: 32px;
  background: var(--pl-surface-subtle);
  border-top: 1px solid var(--pl-border);
  display: flex;
  align-items: center;
  padding: 0 16px;
  flex-shrink: 0;
}

@media (max-width: 1100px) {
  .sidebar { width: 200px; min-width: 200px; }
  .topbar-wrapper { padding: 10px 16px 0; }
  .content-area { padding: 14px 16px 12px; }
}

@media (max-width: 960px) {
  .sidebar { width: 180px; min-width: 180px; }
  .topbar-wrapper { padding: 10px 14px 0; }
  .content-area { padding: 12px 14px; }
}

@media (max-width: 820px) {
  .content-area { padding: 12px; }
}

@media (max-height: 700px) {
  .sidebar-logo { height: 48px; }
  .content-area { padding-top: 10px; padding-bottom: 10px; }
  .statusbar-wrapper { height: 28px; min-height: 28px; }
}
</style>
