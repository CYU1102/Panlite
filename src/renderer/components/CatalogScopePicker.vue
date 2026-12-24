<template>
  <section class="scope-picker" :aria-label="mode === 'transfer' ? '选择网盘目录' : '选择索引目录'">
    <label class="field">选择账号
      <select v-model="accountId" :aria-label="mode === 'transfer' ? '目录账号' : '扫描账号'" :disabled="saving">
        <option value="">请选择账号</option>
        <option v-for="account in accounts" :key="account.id" :value="account.id" :disabled="mode === 'transfer' && account.status !== 'active'">{{ account.nickname }} · {{ PLATFORM_LABELS[account.platform] }}</option>
      </select>
    </label>
    <template v-if="browseAccountId">
      <nav class="breadcrumbs" aria-label="目录层级">
        <template v-for="(item, index) in trail" :key="`${index}:${item.id}`">
          <span v-if="index" aria-hidden="true">/</span>
          <button type="button" :disabled="saving" @click="goToBreadcrumb(index)">{{ item.name }}</button>
        </template>
      </nav>
      <div v-if="loading" class="picker-state" role="status">正在读取目录…</div>
      <div v-else-if="error" class="picker-state error" role="alert">{{ error }} <button type="button" @click="refresh">重试</button></div>
      <template v-else>
        <p v-if="listing?.cached" class="picker-note">当前显示缓存目录，{{ listing.offlineReason || '远端连接不可用' }}。{{ mode === 'transfer' ? '预演时需要重新连接网盘。' : '启动扫描时会重新连接网盘。' }}</p>
        <p v-if="listing?.hasMore" class="picker-note">网盘返回的目录结果不完整，{{ mode === 'transfer' ? '预演' : '扫描' }}可能失败。请稍后重试，或先进入一个已列出的子目录选择范围。</p>
        <div class="directory-list">
          <button v-for="folder in visibleFolders" :key="folder.id" type="button" class="folder" :disabled="saving" @click="enterDirectory(folder)">
            <Folder :size="17" /><span>{{ folder.name }}</span><ChevronRight :size="15" />
          </button>
          <div v-if="!folders.length" class="picker-state">当前目录没有子文件夹，可以选择此目录。</div>
        </div>
        <div v-if="folders.length > PAGE_SIZE" class="picker-pagination">
          <button type="button" :disabled="page === 1 || saving" @click="page--">上一页目录</button>
          <span>{{ page }} / {{ Math.ceil(folders.length / PAGE_SIZE) }}</span>
          <button type="button" :disabled="page * PAGE_SIZE >= folders.length || saving" @click="page++">下一页目录</button>
        </div>
      </template>
    </template>
    <div class="picker-footer">
      <span>所选范围：{{ browseAccountId ? current.path : '尚未选择账号' }}</span>
      <button type="button" :disabled="saving" @click="$emit('cancel')">取消</button>
      <button type="button" class="primary" :disabled="saving || !selection" @click="confirm">{{ saving ? '正在保存…' : mode === 'transfer' ? '选择当前目录' : '添加当前目录' }}</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronRight, Folder } from 'lucide-vue-next'
import type { DriveAccount } from '@shared/types'
import { PLATFORM_LABELS } from '@shared/constants'
import { electronApi } from '../api/ipc'
import { useDirectoryBrowser, type DirectorySelection } from '../composables/useDirectoryBrowser'

const props = withDefaults(defineProps<{
  accounts: Omit<DriveAccount, 'credential'>[]
  saving: boolean
  mode?: 'catalog' | 'transfer'
  initialAccountId?: string
}>(), { mode: 'catalog' })
const emit = defineEmits<{
  cancel: []
  select: [selection: DirectorySelection]
}>()
const accountId = ref(props.initialAccountId || '')
const browseAccountId = computed(() => props.accounts.some(account =>
  account.id === accountId.value && (props.mode === 'catalog' || account.status === 'active'),
) ? accountId.value : '')
const {
  navStack: trail, currentFolder: current, entries: folders, listing, loading, error, selection,
  enterDirectory, goToBreadcrumb, refresh,
} = useDirectoryBrowser(browseAccountId, {
  rootName: '根目录',
  selectEntries: files => files.filter(file => file.isDir),
  listFiles: (id, directoryId) => electronApi.listFiles(id, directoryId, false),
  inlineError: true,
})
const PAGE_SIZE = 40
const page = ref(1)
const visibleFolders = computed(() => folders.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE))
watch(listing, () => { page.value = 1 })

function confirm() {
  if (!props.saving && selection.value) emit('select', selection.value)
}
</script>

<style scoped>
.scope-picker { display: grid; gap: 12px; padding: 16px; border: 1px solid var(--pl-border-strong); border-radius: var(--pl-radius-control); background: var(--pl-surface-subtle); }
.field { display: grid; gap: 6px; font-size: 12px; color: var(--pl-text-secondary); }
select, button { font: inherit; color: var(--pl-text); background: var(--pl-surface); border: 1px solid var(--pl-border); border-radius: 7px; }
select { width: 100%; min-height: 34px; padding: 5px 8px; }
button { padding: 6px 10px; cursor: pointer; }
button:hover:enabled { background: var(--pl-hover); }
button:disabled { opacity: .5; cursor: default; }
.breadcrumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.breadcrumbs button { border: 0; background: transparent; color: var(--pl-primary); overflow-wrap: anywhere; }
.directory-list { display: grid; max-height: 240px; overflow-y: auto; gap: 3px; }
.folder { display: flex; align-items: center; gap: 8px; text-align: left; border: 0; padding: 9px; }
.folder > span { flex: 1; overflow-wrap: anywhere; }
.folder > svg:first-child { color: var(--pl-warning); flex-shrink: 0; }
.picker-state { color: var(--pl-text-secondary); text-align: center; padding: 22px 6px; font-size: 12px; }
.picker-note { margin: 0; color: var(--pl-warning); font-size: 12px; }
.error { color: var(--pl-danger); }
.picker-pagination, .picker-footer { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 12px; }
.picker-footer > span { flex: 1 1 200px; color: var(--pl-text-secondary); overflow-wrap: anywhere; }
.primary { color: white; border-color: var(--pl-primary); background: var(--pl-primary); }
.primary:hover:enabled { background: var(--pl-primary-hover); }
</style>
