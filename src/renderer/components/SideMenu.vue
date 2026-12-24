<template>
  <nav class="side-nav" :class="{ collapsed }" aria-label="功能导航">
    <div class="nav-quick-wrap">
      <el-tooltip content="快速跳转与搜索 (Ctrl+K)" placement="right" :disabled="!collapsed" :show-after="200">
        <button class="quick-trigger" type="button" aria-label="快速跳转与搜索" @click="appStore.commandPaletteOpen = true">
          <Search :size="15" :stroke-width="1.9" />
          <span v-if="!collapsed" class="quick-placeholder">快速跳转</span>
          <kbd v-if="!collapsed" class="quick-kbd">Ctrl K</kbd>
        </button>
      </el-tooltip>
    </div>

    <div class="nav-main">
      <section v-for="group in NAV_GROUPS" :key="group.id" class="nav-group" :aria-label="group.label">
        <button
          v-if="!collapsed"
          class="nav-group-label"
          type="button"
          :aria-expanded="!closedGroups[group.id]"
          :aria-controls="`nav-${group.id}`"
          @click="toggleGroup(group.id)"
        >
          <span>{{ group.label }}</span>
          <ChevronDown :size="13" :class="{ 'is-closed': closedGroups[group.id] }" />
        </button>
        <div v-else class="nav-group-divider" />
        <div v-show="collapsed || !closedGroups[group.id]" :id="`nav-${group.id}`">
          <el-tooltip v-for="item in group.items" :key="item.path" :content="item.label" placement="right" :disabled="!collapsed" :show-after="200">
            <RouterLink
              :to="item.path"
              class="nav-item"
              :class="{ active: activeMenu === item.path }"
              :aria-label="item.label"
              :aria-current="activeMenu === item.path ? 'page' : undefined"
            >
              <component :is="item.icon" :size="17" :stroke-width="1.8" class="nav-item-icon" aria-hidden="true" />
              <span v-if="!collapsed" class="nav-item-text">{{ item.label }}</span>
              <span
                v-if="item.badgeKey === 'activeTasks' && appStore.activeTaskCount > 0"
                class="nav-badge pl-tabular"
                :class="{ dot: collapsed }"
                :aria-label="`${appStore.activeTaskCount} 个进行中任务`"
              >
                {{ collapsed ? '' : appStore.activeTaskCount }}
              </span>
            </RouterLink>
          </el-tooltip>
        </div>
      </section>
    </div>

    <section class="nav-management" aria-label="系统管理">
      <span v-if="!collapsed" class="management-label">系统</span>
      <el-tooltip v-for="item in MANAGEMENT_ITEMS" :key="item.path" :content="item.label" placement="right" :disabled="!collapsed" :show-after="200">
        <RouterLink
          :to="item.path"
          class="nav-item"
          :class="{ active: activeMenu === item.path }"
          :aria-label="item.label"
          :aria-current="activeMenu === item.path ? 'page' : undefined"
        >
          <component :is="item.icon" :size="17" :stroke-width="1.8" class="nav-item-icon" aria-hidden="true" />
          <span v-if="!collapsed" class="nav-item-text">{{ item.label }}</span>
        </RouterLink>
      </el-tooltip>
    </section>
  </nav>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { ChevronDown, Search } from 'lucide-vue-next'
import { MANAGEMENT_ITEMS, NAV_GROUPS } from '../navigation'
import { useAppStore } from '../stores/app'

defineProps<{ collapsed: boolean }>()
const route = useRoute()
const appStore = useAppStore()
const activeMenu = computed(() => route.path)

const groupPreferenceKey = 'panlite:nav-closed-groups-v2'
function readGroupPreferences(): Record<string, boolean> {
  const defaults = Object.fromEntries(NAV_GROUPS.filter(g => g.defaultCollapsed).map(g => [g.id, true]))
  try {
    const saved = JSON.parse(localStorage.getItem(groupPreferenceKey) || '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return defaults
    return { ...defaults, ...Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === 'boolean')) } as Record<string, boolean>
  } catch {
    return defaults
  }
}

const closedGroups = ref(readGroupPreferences())

function persistGroups() {
  try { localStorage.setItem(groupPreferenceKey, JSON.stringify(closedGroups.value)) } catch { /* ignore */ }
}

function toggleGroup(id: string) {
  closedGroups.value[id] = !closedGroups.value[id]
  persistGroups()
}

watch(() => route.path, (path) => {
  const group = NAV_GROUPS.find(item => item.items.some(entry => entry.path === path))
  if (group && closedGroups.value[group.id]) {
    closedGroups.value[group.id] = false
    persistGroups()
  }
}, { immediate: true })
</script>

<style scoped>
.side-nav { flex: 1; min-height: 0; display: flex; flex-direction: column; }

.nav-quick-wrap { padding: 10px 10px 4px; flex-shrink: 0; }
.quick-trigger {
  width: 100%;
  height: 34px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  border: 1px solid var(--pl-border);
  border-radius: var(--pl-radius-sm);
  background: var(--pl-surface);
  color: var(--pl-text-muted);
  font: inherit;
  font-size: var(--pl-font-xs);
  cursor: pointer;
  transition: border-color .15s ease, color .15s ease, background .15s ease;
}
.quick-trigger:hover {
  border-color: var(--pl-border-strong);
  color: var(--pl-text-secondary);
}
.quick-placeholder { flex: 1; text-align: left; }
.quick-kbd {
  font-family: inherit;
  font-size: 10px;
  padding: 1px 5px;
  border: 1px solid var(--pl-border);
  border-radius: 4px;
  background: var(--pl-surface-subtle);
  color: var(--pl-text-muted);
}

.nav-main { flex: 1; min-height: 0; overflow-y: auto; padding: 6px 10px 10px; scrollbar-gutter: stable; }
.nav-group { margin-bottom: 6px; }
.nav-group-label {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 10px 4px;
  border: 0;
  background: transparent;
  color: var(--pl-text-muted);
  font: inherit;
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.02em;
  cursor: pointer;
}
.nav-group-label:hover { color: var(--pl-text-secondary); }
.nav-group-label svg { transition: transform .15s ease; }
.nav-group-label .is-closed { transform: rotate(-90deg); }

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 34px;
  padding: 0 10px;
  margin: 2px 0;
  border-radius: var(--pl-radius-sm);
  text-decoration: none;
  color: var(--pl-text-secondary);
  transition: background .14s ease, color .14s ease;
  position: relative;
}
.nav-item:hover { background: var(--pl-hover); color: var(--pl-text); }
.nav-item.active {
  background: var(--pl-nav-active);
  color: var(--pl-primary);
  font-weight: 600;
}
.nav-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 7px;
  bottom: 7px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--pl-primary);
}
.nav-item-icon { flex-shrink: 0; }
.nav-item-text { flex: 1; font-size: var(--pl-font-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.nav-badge {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--pl-primary);
  color: #ffffff;
  font-size: 11px;
  font-weight: 650;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.nav-badge.dot {
  position: absolute;
  top: 6px;
  right: 8px;
  min-width: 7px;
  width: 7px;
  height: 7px;
  padding: 0;
}

.nav-management {
  flex-shrink: 0;
  padding: 6px 10px 8px;
  border-top: 1px solid var(--pl-border);
}
.management-label {
  display: block;
  color: var(--pl-text-muted);
  font-size: 11px;
  font-weight: 650;
  padding: 2px 10px 4px;
}

.collapsed .nav-quick-wrap { padding: 8px 10px 4px; }
.collapsed .quick-trigger { justify-content: center; padding: 0; }
.collapsed .nav-main { padding: 6px 10px; scrollbar-gutter: auto; }
.collapsed .nav-item { justify-content: center; padding: 0; height: 34px; }
.collapsed .nav-item.active::before { display: none; }
.collapsed .nav-group { margin-bottom: 6px; }
.nav-group-divider { width: 20px; height: 1px; margin: 6px auto; background: var(--pl-border); }
.collapsed .nav-group:first-child .nav-group-divider { display: none; }

@media (max-height: 700px) {
  .nav-item { height: 30px; }
  .nav-management { padding-top: 4px; padding-bottom: 4px; }
  .management-label { display: none; }
}
</style>
