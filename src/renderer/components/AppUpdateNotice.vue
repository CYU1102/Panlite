<template>
  <RouterLink v-if="activeUpdate" :to="updateSettings" class="update-indicator" :title="title" :aria-label="title">
    <component :is="phaseIcon" :size="13" aria-hidden="true" />
    <span>{{ indicatorLabel }}</span>
  </RouterLink>

  <ElDialog
    :model-value="showNotice && !inUpdateSettings && !locked"
    class="update-notice-dialog"
    width="min(560px, calc(100vw - 32px))"
    :title="title"
    :close-on-click-modal="false"
    :z-index="2500"
    align-center append-to-body destroy-on-close
    @update:model-value="value => { if (!value) dismiss() }"
  >
    <template #header="{ titleId, titleClass }">
      <div class="notice-heading">
        <div class="notice-icon" :data-phase="state.phase" aria-hidden="true"><component :is="phaseIcon" :size="27" /></div>
        <h2 :id="titleId" :class="titleClass">{{ title }}</h2>
      </div>
    </template>

    <div class="update-notice" :data-phase="state.phase">
      <p v-if="state.phase === 'available'" class="notice-description">
        {{ state.releaseUrl ? '此版本可从官方发布页下载。' : '下载完成并校验后，可在应用内启动 Windows 安装程序。' }}
      </p>
      <p v-else-if="state.phase === 'downloaded'" class="notice-description">安装包已校验。确认后，PanLite 将退出并启动安装程序。</p>
      <p v-else class="notice-description" role="status">正在下载并校验更新，已完成 {{ state.percent ?? 0 }}%。</p>

      <div class="notice-versions">
        <div><span>当前版本</span><strong>{{ currentVersion }}</strong></div>
        <ArrowRight :size="18" aria-hidden="true" />
        <div><span>更新版本</span><strong>{{ state.version }}</strong></div>
      </div>
      <progress v-if="state.phase === 'downloading'" class="notice-progress" :value="state.percent ?? 0" max="100" aria-label="更新下载进度" />
    </div>

    <template #footer>
      <div class="notice-actions">
        <button class="notice-later" type="button" @click="dismiss">稍后</button>
        <button v-if="state.phase === 'downloaded'" class="notice-primary" type="button" :disabled="busy" @click="act('installAppUpdate')">安装并重启</button>
        <button v-else-if="state.phase === 'available' && state.releaseUrl" class="notice-primary" type="button" :disabled="busy" @click="act('openRelease')">
          查看发布页 <ArrowUpRight :size="14" aria-hidden="true" />
        </button>
        <button v-else-if="state.phase === 'available'" class="notice-primary" type="button" :disabled="busy" @click="act('downloadAppUpdate')">
          <ArrowDownToLine :size="17" aria-hidden="true" /> 下载更新
        </button>
      </div>
    </template>
  </ElDialog>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import { ElDialog } from 'element-plus/es/components/dialog/index.mjs'
import 'element-plus/es/components/dialog/style/css.mjs'
import { ArrowDownToLine, ArrowRight, ArrowUpCircle, ArrowUpRight, CircleCheck } from 'lucide-vue-next'
import { useAppUpdateStore } from '../stores/app-update'

defineProps<{ locked?: boolean }>()

const updates = useAppUpdateStore()
const { state, busy, showNotice } = storeToRefs(updates)
const { act, dismiss } = updates
const route = useRoute()
const currentVersion = __APP_VERSION__
const updateSettings = { path: '/settings', query: { section: 'about' } }
const inUpdateSettings = computed(() => route.path === updateSettings.path && route.query.section === 'about')
const activeUpdate = computed(() => ['available', 'downloading', 'downloaded'].includes(state.value.phase))
const indicatorLabel = computed(() => state.value.phase === 'downloaded' ? '更新已就绪'
  : state.value.phase === 'downloading' ? `更新 ${state.value.percent ?? 0}%` : '有新版本')
const phaseIcon = computed(() => state.value.phase === 'downloaded' ? CircleCheck
  : state.value.phase === 'downloading' ? ArrowDownToLine : ArrowUpCircle)
const title = computed(() => state.value.phase === 'downloaded' ? `版本 ${state.value.version} 已就绪`
  : state.value.phase === 'downloading' ? `正在更新至 ${state.value.version}` : `发现新版本 ${state.value.version}`)

let disconnect: (() => void) | undefined
onMounted(() => { disconnect = updates.connect() })
onUnmounted(() => disconnect?.())
</script>

<style scoped>
.update-indicator {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  gap: 5px;
  height: 22px;
  padding: 0 7px;
  border-radius: var(--pl-radius-xs);
  background: var(--pl-primary-soft);
  color: var(--pl-primary);
  font-size: 11px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
}
.update-indicator:hover { box-shadow: inset 0 0 0 1px var(--pl-primary-border); }
:global(.update-notice-dialog.el-dialog) {
  --el-dialog-padding-primary: clamp(18px, 4vw, 28px);
  max-height: calc(100dvh - 32px);
  overflow: auto;
  border: 1px solid var(--pl-border-strong);
  border-radius: var(--pl-radius-lg);
  background: var(--pl-surface-elevated);
  box-shadow: var(--pl-shadow-float);
  color: var(--pl-text);
}
.notice-heading { display: grid; grid-template-columns: 52px minmax(0, 1fr); align-items: center; gap: 15px; padding-inline-end: 24px; }
.notice-heading h2 { margin: 0; font-size: clamp(20px, 3.8vw, 26px); line-height: 1.25; font-weight: 700; overflow-wrap: anywhere; }
.notice-icon {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  background: var(--pl-primary-soft);
  color: var(--pl-primary);
  border-radius: var(--pl-radius-sm);
}
.notice-icon[data-phase='downloaded'] { background: var(--pl-success-soft); color: var(--pl-success); }
.notice-description { margin: 1px 0 17px; font-size: 14px; line-height: 1.55; color: var(--pl-text-secondary); }
.notice-versions { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 14px; align-items: center; padding: 14px 16px; background: var(--pl-surface-subtle); border: 1px solid var(--pl-border); border-radius: var(--pl-radius-sm); color: var(--pl-text-secondary); }
.notice-versions div { display: grid; gap: 4px; }
.notice-versions span { font-size: 12px; }
.notice-versions strong { color: var(--pl-text); font-size: 19px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.notice-versions div:last-child strong { color: var(--pl-primary); }
.notice-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; }
.notice-later, .notice-primary { min-height: 42px; padding: 6px 16px; border: 1px solid transparent; font: inherit; font-size: 14px; font-weight: 600; border-radius: var(--pl-radius-sm); cursor: pointer; }
.notice-later { background: var(--pl-surface); color: var(--pl-text); border-color: var(--pl-border); }
.notice-later:hover { background: var(--pl-hover); }
.notice-primary { display: inline-flex; align-items: center; gap: 8px; background: var(--pl-primary-hover); color: #fff; }
:global(html.dark .update-notice-dialog .notice-primary) { color: var(--pl-page-bg); }
.notice-primary:hover:enabled { filter: brightness(.91); }
.notice-primary:disabled { opacity: .55; cursor: wait; }
.notice-actions button:focus-visible, .update-indicator:focus-visible { outline: 2px solid var(--pl-primary); outline-offset: 2px; }
.notice-progress { display: block; width: 100%; height: 10px; margin-top: 17px; accent-color: var(--pl-primary); }
@media (max-width: 620px) {
  .update-indicator span { display: none; }
}
</style>
