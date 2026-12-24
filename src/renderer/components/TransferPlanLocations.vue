<template>
  <section class="plan-locations" aria-label="迁移来源和目标">
    <div class="location-grid">
      <article class="location-card">
        <div class="location-heading"><FolderInput :size="17" /><strong>从这里搬出</strong><span class="side-tag">源目录</span></div>
        <template v-if="source"><p class="location-account">{{ accountLabel(source.accountId) }}</p><p class="location-path">{{ source.rootPath }}</p></template>
        <p v-else class="location-empty">还没选要搬哪个文件夹</p>
        <button type="button" :disabled="disabled" @click="activeSide = activeSide === 'source' ? null : 'source'">{{ source ? '更改' : '选择' }}源目录</button>
      </article>
      <div class="flow-arrow" aria-hidden="true"><ArrowRight :size="16" /></div>
      <article class="location-card">
        <div class="location-heading"><FolderOutput :size="17" /><strong>搬到这里</strong><span class="side-tag">目标目录</span></div>
        <template v-if="target"><p class="location-account">{{ accountLabel(target.accountId) }}</p><p class="location-path">{{ target.rootPath }}</p></template>
        <p v-else class="location-empty">还没选要存到哪个文件夹</p>
        <button type="button" :disabled="disabled" @click="activeSide = activeSide === 'target' ? null : 'target'">{{ target ? '更改' : '选择' }}目标目录</button>
      </article>
    </div>
    <div v-if="activeSide && !disabled" class="picker-container">
      <strong>{{ activeSide === 'source' ? '选择源目录' : '选择目标目录' }}</strong>
      <CatalogScopePicker
        :key="activeSide" :accounts="accounts" :saving="disabled" mode="transfer"
        :initial-account-id="(activeSide === 'source' ? source : target)?.accountId"
        @cancel="activeSide = null" @select="selectDirectory"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { ArrowRight, FolderInput, FolderOutput } from 'lucide-vue-next'
import type { DriveAccount } from '@shared/types'
import type { TransferPlanLocation } from '@shared/transfer-plan'
import { PLATFORM_LABELS } from '@shared/constants'
import type { DirectorySelection } from '../composables/useDirectoryBrowser'
import CatalogScopePicker from './CatalogScopePicker.vue'

const props = defineProps<{ accounts: Omit<DriveAccount, 'credential'>[]; source: TransferPlanLocation | null; target: TransferPlanLocation | null; disabled: boolean }>()
const emit = defineEmits<{ select: [side: 'source' | 'target', selection: DirectorySelection] }>()
const activeSide = ref<'source' | 'target' | null>(null)
function accountLabel(id: string): string { const account = props.accounts.find(item => item.id === id); return account ? `${account.nickname} · ${PLATFORM_LABELS[account.platform]}` : '账号不可用，请重新选择' }
function selectDirectory(selection: DirectorySelection) { if (!activeSide.value || props.disabled) return; emit('select', activeSide.value, selection); activeSide.value = null }
watch(() => props.disabled, value => { if (value) activeSide.value = null })
</script>

<style scoped>
.plan-locations { display: grid; gap: 14px; }.location-grid { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: stretch; gap: 10px; }.location-card { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; padding: 14px; border: 1px solid var(--pl-border); border-radius: 10px; background: var(--pl-surface-subtle); }.location-heading { display: flex; align-items: center; gap: 7px; color: var(--pl-text); font-size: 13px; }.location-heading svg { color: var(--pl-primary); }.side-tag { padding: 1px 6px; border-radius: 999px; font-size: 11px; font-weight: 500; color: var(--pl-text-secondary); background: var(--pl-surface); border: 1px solid var(--pl-border); }.flow-arrow { display: grid; place-items: center; align-self: center; width: 30px; height: 30px; border-radius: 999px; color: var(--pl-primary); background: var(--pl-primary-soft); flex-shrink: 0; }.location-account { margin: 12px 0 3px; color: var(--pl-text-secondary); font-size: 12px; }.location-path { margin: 0 0 12px; overflow-wrap: anywhere; color: var(--pl-text); font-size: 13px; }.location-empty { margin: 10px 0 12px; color: var(--pl-text-muted); font-size: 12px; }.location-card button { margin-top: auto; padding: 6px 10px; color: var(--pl-primary); background: var(--pl-surface); border: 1px solid var(--pl-border); border-radius: 7px; cursor: pointer; font: inherit; font-size: 12px; }.location-card button:hover:enabled { background: var(--pl-hover); }.location-card button:disabled { opacity: .5; cursor: default; }.picker-container { display: grid; gap: 9px; font-size: 13px; color: var(--pl-text); }
@media (max-width: 700px) { .location-grid { grid-template-columns: 1fr; }.flow-arrow { justify-self: center; transform: rotate(90deg); } }
</style>
