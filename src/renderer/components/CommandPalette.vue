<template>
  <Teleport to="body">
    <div v-if="appStore.commandPaletteOpen" class="cmd-backdrop" role="dialog" aria-modal="true" aria-label="快速命令与跳转" @click.self="close">
      <div class="cmd-dialog">
        <div class="cmd-input-row">
          <Search :size="16" class="cmd-search-icon" />
          <input
            ref="inputRef"
            v-model="query"
            class="cmd-input"
            type="text"
            placeholder="输入页面名称、网盘账号或快捷操作..."
            @keydown.down.prevent="move(1)"
            @keydown.up.prevent="move(-1)"
            @keydown.enter.prevent="runSelected"
            @keydown.esc.prevent="close"
          />
          <kbd class="cmd-kbd">ESC</kbd>
        </div>

        <div class="cmd-list" role="listbox">
          <template v-if="entries.length">
            <button
              v-for="(entry, index) in entries"
              :key="entry.id"
              type="button"
              class="cmd-item"
              :class="{ active: index === activeIndex }"
              role="option"
              :aria-selected="index === activeIndex"
              @mouseenter="activeIndex = index"
              @click="execute(entry)"
            >
              <span class="cmd-item-icon"><component :is="entry.icon" :size="16" :stroke-width="1.8" /></span>
              <span class="cmd-item-main">
                <strong>{{ entry.label }}</strong>
                <small v-if="entry.subtitle">{{ entry.subtitle }}</small>
              </span>
              <span class="cmd-item-tag">{{ entry.group }}</span>
            </button>
          </template>
          <div v-else class="cmd-empty">没有匹配的页面、账号或操作</div>
        </div>

        <footer class="cmd-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 执行</span>
          <span><kbd>Ctrl</kbd>+<kbd>K</kbd> 随时唤起</span>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, markRaw, nextTick, ref, watch, type Component } from 'vue'
import { useRouter } from 'vue-router'
import { Moon, RefreshCw, Search, Sun, UserCheck } from 'lucide-vue-next'
import { PLATFORM_LABELS } from '@shared/constants'
import { ALL_NAV_ITEMS } from '../navigation'
import { useAppStore } from '../stores/app'
import { useAccountStore } from '../stores/account'

interface CommandEntry {
  id: string
  group: string
  label: string
  subtitle?: string
  searchText: string
  icon: Component
  run: () => void
}

const router = useRouter()
const appStore = useAppStore()
const accountStore = useAccountStore()
const inputRef = ref<HTMLInputElement>()
const query = ref('')
const activeIndex = ref(0)

const allEntries = computed<CommandEntry[]>(() => {
  const navEntries: CommandEntry[] = ALL_NAV_ITEMS.map(item => ({
    id: `nav:${item.path}`,
    group: '页面',
    label: item.label,
    subtitle: item.path,
    searchText: `${item.label} ${item.keywords.join(' ')} ${item.path}`.toLowerCase(),
    icon: item.icon,
    run: () => { void router.push(item.path) },
  }))

  const accountEntries: CommandEntry[] = accountStore.accounts.map(acc => {
    const platformLabel = (PLATFORM_LABELS as Record<string, string>)[acc.platform] || acc.platform
    return {
      id: `acc:${acc.id}`,
      group: '切换账号',
      label: acc.nickname || acc.id,
      subtitle: platformLabel,
      searchText: `${acc.nickname} ${platformLabel} ${acc.platform} 账号`.toLowerCase(),
      icon: markRaw(UserCheck),
      run: () => {
        appStore.setAccount(acc as any)
        void router.push('/files')
      },
    }
  })

  const actionEntries: CommandEntry[] = [
    {
      id: 'act:theme',
      group: '快捷操作',
      label: appStore.theme === 'dark' ? '切换至浅色外观' : '切换至深色外观',
      subtitle: '同步更改当前主题配色',
      searchText: 'theme dark light 深色 浅色 外观 主题',
      icon: markRaw(appStore.theme === 'dark' ? Sun : Moon),
      run: () => { void appStore.toggleTheme() },
    },
    {
      id: 'act:refresh',
      group: '快捷操作',
      label: '刷新当前文件列表',
      subtitle: '重新拉取当前目录文件',
      searchText: 'refresh 刷新 重载',
      icon: markRaw(RefreshCw),
      run: () => { appStore.refreshKey++ },
    },
  ]

  return [...navEntries, ...accountEntries, ...actionEntries]
})

const entries = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return allEntries.value.slice(0, 12)
  return allEntries.value.filter(entry => entry.searchText.includes(q)).slice(0, 12)
})

watch(() => appStore.commandPaletteOpen, async (open) => {
  if (!open) return
  query.value = ''
  activeIndex.value = 0
  await nextTick()
  inputRef.value?.focus()
})

watch(entries, () => {
  activeIndex.value = 0
})

function close() {
  appStore.commandPaletteOpen = false
}

function move(delta: number) {
  if (!entries.value.length) return
  activeIndex.value = (activeIndex.value + delta + entries.value.length) % entries.value.length
}

function execute(entry: CommandEntry) {
  close()
  entry.run()
}

function runSelected() {
  const target = entries.value[activeIndex.value]
  if (target) execute(target)
}
</script>

<style scoped>
.cmd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: rgba(15, 23, 42, 0.42);
  backdrop-filter: blur(4px);
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding-top: min(14vh, 110px);
}
.cmd-dialog {
  width: min(560px, 92vw);
  background: var(--pl-surface);
  border: 1px solid var(--pl-border-strong);
  border-radius: var(--pl-radius-lg);
  box-shadow: var(--pl-shadow-float);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.cmd-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 16px;
  border-bottom: 1px solid var(--pl-border);
}
.cmd-search-icon { color: var(--pl-text-muted); flex-shrink: 0; }
.cmd-input {
  flex: 1;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--pl-text);
  font: inherit;
  font-size: var(--pl-font-md);
}
.cmd-input::placeholder { color: var(--pl-text-muted); }
.cmd-list {
  max-height: min(52vh, 380px);
  overflow-y: auto;
  padding: 6px;
}
.cmd-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border: 0;
  border-radius: var(--pl-radius-sm);
  background: transparent;
  color: var(--pl-text);
  cursor: pointer;
  text-align: left;
  font: inherit;
  transition: background .12s ease;
}
.cmd-item.active {
  background: var(--pl-nav-active);
  color: var(--pl-primary);
}
.cmd-item-icon {
  width: 28px;
  height: 28px;
  border-radius: var(--pl-radius-xs);
  background: var(--pl-surface-subtle);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--pl-text-secondary);
  flex-shrink: 0;
}
.cmd-item.active .cmd-item-icon {
  background: var(--pl-primary-soft);
  color: var(--pl-primary);
}
.cmd-item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.cmd-item-main strong { font-size: var(--pl-font-sm); font-weight: 600; white-space: nowrap; }
.cmd-item-main small { font-size: var(--pl-font-xs); color: var(--pl-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmd-item-tag {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: var(--pl-radius-xs);
  background: var(--pl-surface-subtle);
  color: var(--pl-text-muted);
  flex-shrink: 0;
}
.cmd-empty {
  padding: 30px 12px;
  text-align: center;
  color: var(--pl-text-muted);
  font-size: var(--pl-font-sm);
}
.cmd-footer {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 9px 16px;
  border-top: 1px solid var(--pl-border);
  background: var(--pl-surface-subtle);
  font-size: 11px;
  color: var(--pl-text-muted);
}
.cmd-kbd, .cmd-footer kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  margin-right: 3px;
  border: 1px solid var(--pl-border-strong);
  border-radius: 5px;
  background: var(--pl-surface);
  color: var(--pl-text-secondary);
  font-family: inherit;
  font-size: 11px;
}
</style>
