<template>
  <div class="topbar">
    <div class="topbar-accounts" aria-label="当前网盘账号">
      <el-select v-model="platformModel" class="platform-select" aria-label="选择网盘" @change="onPlatformChange">
        <el-option v-for="option in platformOptions" :key="option.value" :label="option.label" :value="option.value" />
      </el-select>
      <el-select v-model="selectedAccountId" placeholder="选择账号" class="account-select-control" aria-label="选择账号" filterable @change="onAccountChange">
        <el-option v-for="acc in filteredAccounts" :key="acc.id" :label="acc.nickname || acc.id" :value="acc.id" />
        <template #empty><div class="select-empty">暂无账号，请先添加</div></template>
      </el-select>
    </div>

    <div class="search-box">
      <el-autocomplete
        v-model="searchInput"
        :fetch-suggestions="fetchSearchSuggestions"
        :trigger-on-focus="true"
        placeholder="搜索当前网盘文件..."
        aria-label="搜索当前网盘文件"
        clearable
        @keyup.enter="onSearch"
        @clear="onClearSearch"
        @focus="loadSearchHistory"
        @select="onHistorySelect"
      >
        <template #prefix><Search :size="15" /></template>
        <template #default="{ item }"><div class="history-option"><span>{{ item.value }}</span><small>{{ item.resultCount }} 项</small></div></template>
      </el-autocomplete>
    </div>

    <div class="topbar-actions">
      <el-button class="upload-action" type="primary" :disabled="!appStore.currentAccount" title="上传到当前目录" aria-label="上传到当前目录" @click="showUpload = true">
        <Upload :size="15" /><span>上传文件</span>
      </el-button>
      <el-button v-if="EDITION_FEATURES.resourceSearch" class="add-account-action" title="搜索公开资源" aria-label="搜索公开资源" @click="$router.push('/resource-search')">
        <Compass :size="15" /><span>搜资源</span>
      </el-button>
      <el-button class="add-account-action" title="添加网盘账号" aria-label="添加网盘账号" @click="showAddAccount = true">
        <Plus :size="15" /><span>添加账号</span>
      </el-button>
    </div>

    <AddAccountDialog v-if="showAddAccount" v-model="showAddAccount" @success="onAccountAdded" />
    <UploadDialog
      v-if="showUpload"
      v-model="showUpload"
      :account="appStore.currentAccount"
      :target-dir-id="appStore.currentPath"
      :target-dir-name="appStore.currentPathName"
      @success="onUploadCreated"
    />
  </div>
</template>

<script setup lang="ts">
import { defineAsyncComponent, ref, computed, onMounted, watch } from 'vue'
import { Compass, Plus, Search, Upload } from 'lucide-vue-next'
import { ElMessage } from 'element-plus/es/components/message/index.mjs'
import { EDITION_FEATURES, EDITION_PLATFORMS } from '../edition'
import { useAppStore } from '../stores/app'
import { useAccountStore } from '../stores/account'
import type { Platform } from '@shared/types'
import { PLATFORM_LABELS } from '@shared/constants'
import { electronApi } from '../api/ipc'

const AddAccountDialog = defineAsyncComponent(() => import('./AddAccountDialog.vue'))
const UploadDialog = defineAsyncComponent(() => import('./UploadDialog.vue'))

const appStore = useAppStore()
const accountStore = useAccountStore()

const platformOptions = EDITION_PLATFORMS.map((value) => ({
  value,
  label: (PLATFORM_LABELS as Record<string, string>)[value] || value,
}))

const showAddAccount = ref(false)
const showUpload = ref(false)
const searchInput = ref(appStore.searchKeyword)
const selectedAccountId = ref('')
const searchHistory = ref<Array<{ value: string; resultCount: number }>>([])

const platformModel = computed({
  get: () => appStore.currentPlatform,
  set: (value: Platform) => { appStore.currentPlatform = value },
})

const filteredAccounts = computed(() => accountStore.getAccountsByPlatform(appStore.currentPlatform))

watch(() => appStore.currentAccount?.id, (id) => {
  selectedAccountId.value = id || ''
  searchHistory.value = []
  if (id) void loadSearchHistory()
}, { immediate: true })

watch(() => appStore.searchKeyword, (keyword) => { searchInput.value = keyword })

async function loadSearchHistory() {
  const accountId = appStore.currentAccount?.id
  if (!accountId) { searchHistory.value = []; return }
  try {
    const result = await electronApi.getSearchHistory(accountId)
    if (!result.success || appStore.currentAccount?.id !== accountId) return
    searchHistory.value = (result.history || []).map((item) => ({ value: item.keyword, resultCount: item.result_count }))
  } catch {
    if (appStore.currentAccount?.id === accountId) searchHistory.value = []
  }
}

function fetchSearchSuggestions(query: string, callback: (items: Array<{ value: string; resultCount: number }>) => void) {
  const normalized = query.trim().toLocaleLowerCase()
  callback(normalized
    ? searchHistory.value.filter((item) => item.value.toLocaleLowerCase().includes(normalized))
    : searchHistory.value)
}

function onHistorySelect(item: { value: string }) { searchInput.value = item.value; onSearch() }
function onPlatformChange(val: string | number) { appStore.setPlatform(val as Platform); selectedAccountId.value = '' }
function onAccountChange(accountId: string) { appStore.setAccount((accountStore.accounts.find((a) => a.id === accountId) || null) as any) }
function onSearch() {
  const keyword = searchInput.value.trim()
  if (!keyword) return
  if (!appStore.currentAccount) { ElMessage.warning('请先选择账号'); return }
  appStore.startSearch(keyword)
}
function onClearSearch() { appStore.clearSearch() }
function onAccountAdded() { accountStore.fetchAccounts() }
function onUploadCreated() { appStore.refreshKey++ }

onMounted(() => { accountStore.fetchAccounts() })
</script>

<style scoped>
.topbar {
  width: 100%;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(250px, 310px) minmax(200px, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--pl-border);
  border-radius: var(--pl-radius-card);
  background: var(--pl-surface);
  box-shadow: var(--pl-shadow-xs);
}
.topbar-accounts {
  display: grid;
  grid-template-columns: minmax(96px, .82fr) minmax(136px, 1.18fr);
  gap: 8px;
  min-width: 0;
}
.platform-select, .account-select-control, .search-box, .search-box :deep(.el-autocomplete) { width: 100%; min-width: 0; }
.topbar :deep(.el-select__wrapper), .topbar :deep(.el-input__wrapper) {
  min-height: 34px;
  border-radius: var(--pl-radius-sm);
  background: var(--pl-surface-subtle);
  box-shadow: 0 0 0 1px var(--pl-border) inset;
}
.topbar :deep(.el-select__wrapper:hover), .topbar :deep(.el-input__wrapper:hover) {
  box-shadow: 0 0 0 1px var(--pl-border-strong) inset;
}
.topbar-actions { display: flex; align-items: center; gap: 8px; }
.topbar-actions :deep(.el-button) { height: 34px; margin-left: 0; padding: 0 13px; border-radius: var(--pl-radius-sm); font-weight: 600; font-size: var(--pl-font-xs); }
.topbar-actions :deep(.el-button > span) { gap: 5px; white-space: nowrap; }
.topbar-actions :deep(.add-account-action) { border-color: var(--pl-border); background: var(--pl-surface-subtle); color: var(--pl-text); }
.topbar-actions :deep(.add-account-action:hover) { border-color: var(--pl-primary); color: var(--pl-primary); }
.history-option { display: flex; justify-content: space-between; align-items: center; gap: 20px; width: 100%; }
.history-option small, .select-empty { color: var(--pl-text-muted); }
.select-empty { padding: 12px 0; text-align: center; font-size: 13px; }
@media (max-width: 1020px) {
  .topbar { grid-template-columns: minmax(240px, 1fr) auto; gap: 8px; }
  .search-box { grid-column: 1 / -1; grid-row: 2; }
  .topbar-actions { justify-content: flex-end; }
}
@media (max-width: 720px) {
  .topbar { grid-template-columns: 1fr; }
  .search-box { grid-column: auto; grid-row: auto; }
  .topbar-actions { justify-content: stretch; }
  .topbar-actions :deep(.el-button) { flex: 1; }
}
</style>
