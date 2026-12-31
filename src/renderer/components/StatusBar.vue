<template>
  <div class="status-bar">
    <div class="status-left">
      <template v-if="isFilePage">
        <div class="status-chip account-chip" :title="currentAccountName">
          <span class="status-dot" :class="{ online: appStore.hasAccount }" />
          <User :size="12" />
          <span>{{ currentAccountName }}</span>
        </div>
        <div class="status-chip path-chip" :title="appStore.currentPathName">
          <Folder :size="12" />
          <span>{{ appStore.currentPathName }}</span>
        </div>
        <div v-if="appStore.selectedCount > 0" class="status-chip active pl-tabular" role="status">
          <CheckCircle2 :size="12" />
          <span>已选 {{ appStore.selectedCount }} 项</span>
        </div>
      </template>
      <div v-else class="status-chip page-chip">
        <LayoutGrid :size="12" />
        <span>{{ pageLabel }}</span>
      </div>
    </div>

    <div class="status-right">
      <AppUpdateNotice :locked="locked" />
      <button
        v-if="appStore.activeTaskCount > 0"
        type="button"
        class="status-chip action-chip active pl-tabular"
        title="查看进行中的后台任务"
        @click="$router.push('/tasks')"
      >
        <Activity :size="12" />
        <span>运行中 {{ appStore.activeTaskCount }}</span>
      </button>

      <button
        type="button"
        class="status-chip action-chip"
        title="打开快速命令与跳转 (Ctrl+K)"
        @click="appStore.commandPaletteOpen = true"
      >
        <Command :size="11" />
        <span>Ctrl+K</span>
      </button>

      <div class="status-chip clock-chip pl-tabular" :title="currentDate">
        <Clock :size="12" />
        <span>{{ currentTime }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { Activity, CheckCircle2, Clock, Command, Folder, LayoutGrid, User } from 'lucide-vue-next'
import { useRoute } from 'vue-router'
import { PAGE_LABELS } from '../navigation'
import { useAppStore } from '../stores/app'
import AppUpdateNotice from './AppUpdateNotice.vue'

defineProps<{ locked?: boolean }>()

const appStore = useAppStore()
const route = useRoute()
const isFilePage = computed(() => route.path === '/files')
const pageLabel = computed(() => PAGE_LABELS[route.path] || 'PanLite')
const currentAccountName = computed(() => appStore.currentAccount?.nickname || '未选择账号')

const currentTime = ref('')
const currentDate = ref('')
let timer: ReturnType<typeof setInterval>

function updateTime() {
  const now = new Date()
  currentTime.value = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  currentDate.value = now.toLocaleDateString('zh-CN')
}

onMounted(() => {
  updateTime()
  timer = setInterval(updateTime, 30000)
})

onUnmounted(() => clearInterval(timer))
</script>

<style scoped>
.status-bar {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.status-left,
.status-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.status-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  font-size: 11px;
  color: var(--pl-text-secondary);
  padding: 0 8px;
  background: var(--pl-hover);
  border-radius: var(--pl-radius-xs);
  border: 0;
  min-width: 0;
  white-space: nowrap;
  font-family: inherit;
}

.action-chip { cursor: pointer; transition: background .14s ease, color .14s ease; }
.action-chip:hover { background: var(--pl-border); color: var(--pl-text); }

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--pl-text-muted);
  flex-shrink: 0;
}
.status-dot.online { background: var(--pl-success); }

.status-chip svg { flex-shrink: 0; }
.status-chip span { overflow: hidden; text-overflow: ellipsis; }
.account-chip { max-width: 180px; }
.path-chip { max-width: min(40vw, 400px); }
.status-right { flex-shrink: 0; }
.clock-chip { background: transparent; color: var(--pl-text-muted); padding-right: 2px; }

.status-chip.active {
  background: var(--pl-primary-soft);
  color: var(--pl-primary);
  font-weight: 600;
}
</style>
