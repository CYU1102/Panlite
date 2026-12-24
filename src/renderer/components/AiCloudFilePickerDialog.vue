<template>
  <el-dialog
    :model-value="modelValue"
    title="从网盘选择文件"
    class="ai-cloud-picker-dialog"
    width="min(720px, 94vw)"
    top="5vh"
    :close-on-click-modal="!importing"
    :before-close="handleBeforeClose"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <div class="picker-body">
      <div v-if="loadingAccounts" class="picker-empty">
        <LoaderCircle :size="24" class="spinning" />
        <span>正在读取网盘账号…</span>
      </div>

      <div v-else-if="!accounts.length" class="picker-empty">
        <CloudOff :size="30" />
        <strong>还没有登录网盘账号</strong>
        <span>先去左侧「账号管理」添加一个网盘账号，就能直接把网盘里的文件导进来问 AI。</span>
      </div>

      <template v-else>
        <div class="picker-toolbar">
          <select
            v-model="selectedAccountId"
            class="account-select"
            aria-label="选择网盘账号"
            :disabled="importing"
            @change="onAccountChange"
          >
            <option v-for="account in accounts" :key="account.id" :value="account.id">
              {{ accountLabel(account) }}
            </option>
          </select>
          <label class="search-box">
            <Search :size="14" />
            <input v-model="keyword" aria-label="筛选当前目录文件" placeholder="在当前目录里找文件名" />
            <button v-if="keyword" type="button" aria-label="清除搜索" @click="keyword = ''"><X :size="12" /></button>
          </label>
          <button
            type="button"
            class="icon-btn"
            title="刷新当前目录"
            :disabled="loadingFiles || importing"
            @click="loadDirectory(currentDirId, false)"
          >
            <RefreshCw :size="14" :class="{ spinning: loadingFiles }" />
          </button>
        </div>

        <div class="breadcrumb-bar">
          <button
            type="button"
            class="back-btn"
            :disabled="navStack.length <= 1 || loadingFiles || importing"
            title="返回上一级"
            @click="goBack"
          >
            <ArrowLeft :size="14" />
          </button>
          <div class="crumbs">
            <template v-for="(crumb, index) in navStack" :key="crumb.id">
              <ChevronRight v-if="index > 0" :size="12" class="crumb-sep" />
              <button
                type="button"
                class="crumb-btn"
                :class="{ active: index === navStack.length - 1 }"
                :disabled="index === navStack.length - 1 || loadingFiles || importing"
                @click="jumpToCrumb(index)"
              >
                {{ crumb.name }}
              </button>
            </template>
          </div>
        </div>

        <p v-if="loadError" role="alert" class="picker-error">{{ loadError }}</p>

        <div class="file-list">
          <div v-if="loadingFiles" class="picker-empty compact">
            <LoaderCircle :size="20" class="spinning" />
            <span>正在加载目录…</span>
          </div>
          <div v-else-if="!displayedItems.length" class="picker-empty compact">
            <FolderOpen :size="26" />
            <span>{{ keyword ? '这个目录里没找到匹配的文件' : '这个文件夹是空的' }}</span>
          </div>
          <template v-else>
            <div
              v-for="item in displayedItems"
              :key="item.id"
              class="file-row"
              :class="{ dir: item.isDir, selected: !item.isDir && isSelected(item) }"
              @click="onRowClick(item)"
            >
              <template v-if="item.isDir">
                <span class="row-icon dir"><FolderOpen :size="16" /></span>
                <span class="row-name">{{ item.name }}</span>
                <span class="row-meta">文件夹</span>
                <ChevronRight :size="14" class="row-arrow" />
              </template>
              <template v-else>
                <input
                  type="checkbox"
                  class="row-check"
                  :aria-label="`选择 ${item.name}`"
                  :checked="isSelected(item)"
                  :disabled="importing"
                  @click.stop
                  @change="toggleSelect(item)"
                />
                <span class="row-icon"><FileText :size="15" /></span>
                <span class="row-name">{{ item.name }}</span>
                <span class="row-meta">{{ formatFileSize(item.size || 0) }}</span>
              </template>
            </div>
          </template>
        </div>

        <div class="selection-bar">
          <span>已选 <strong>{{ selectedItems.length }}</strong> / {{ MAX_SELECTION }} 个网盘文件（会自动下载到临时目录并在本机读取）</span>
          <button
            v-if="selectedItems.length"
            type="button"
            class="clear-btn"
            :disabled="importing"
            @click="clearSelection"
          >
            清空已选
          </button>
        </div>
      </template>
    </div>

    <template #footer>
      <div class="picker-footer">
        <el-button :disabled="importing" @click="closeDialog">取消</el-button>
        <el-button
          type="primary"
          :loading="importing"
          :disabled="!selectedItems.length || !accounts.length"
          @click="confirmImport"
        >
          {{ importing ? '正在下载并读取…' : `导入到 AI 工作台${selectedItems.length ? ` (${selectedItems.length})` : ''}` }}
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus/es/components/message/index.mjs'
import { ArrowLeft, ChevronRight, CloudOff, FileText, FolderOpen, LoaderCircle, RefreshCw, Search, X } from 'lucide-vue-next'
import type { DriveAccount, FileItem } from '@shared/types'
import { PLATFORM_LABELS } from '@shared/constants'
import { formatFileSize } from '@shared/utils'
import { electronApi } from '../api/ipc'

const MAX_SELECTION = 20

interface CloudSelectionItem {
  key: string
  accountId: string
  fileId: string
  fileName: string
}

interface Crumb {
  id: string
  name: string
}

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  imported: [payload: { count: number; warning?: string }]
}>()

const accounts = ref<Omit<DriveAccount, 'credential'>[]>([])
const selectedAccountId = ref('')
const navStack = ref<Crumb[]>([{ id: '0', name: '根目录' }])
const files = ref<FileItem[]>([])
const keyword = ref('')
const loadingAccounts = ref(false)
const loadingFiles = ref(false)
const importing = ref(false)
const loadError = ref('')
const selectedItems = ref<CloudSelectionItem[]>([])
let directoryRequestVersion = 0

const currentDirId = computed(() => navStack.value[navStack.value.length - 1]?.id || '0')

const displayedItems = computed(() => {
  const query = keyword.value.trim().toLocaleLowerCase()
  const list = query
    ? files.value.filter(item => item.name.toLocaleLowerCase().includes(query))
    : files.value
  return [...list].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return a.name.localeCompare(b.name, 'zh-CN')
  })
})

function accountLabel(account: Omit<DriveAccount, 'credential'>) {
  const platformName = PLATFORM_LABELS[account.platform] || account.platform
  return account.nickname ? `${platformName} · ${account.nickname}` : platformName
}

function selectionKey(accountId: string, fileId: string) {
  return `${accountId}:${fileId}`
}

function isSelected(item: FileItem) {
  const key = selectionKey(selectedAccountId.value, item.id)
  return selectedItems.value.some(entry => entry.key === key)
}

function toggleSelect(item: FileItem) {
  if (item.isDir || importing.value) return
  const key = selectionKey(selectedAccountId.value, item.id)
  const exists = selectedItems.value.some(entry => entry.key === key)
  if (exists) {
    selectedItems.value = selectedItems.value.filter(entry => entry.key !== key)
    return
  }
  if (selectedItems.value.length >= MAX_SELECTION) {
    ElMessage.warning(`一次最多选 ${MAX_SELECTION} 个网盘文件`)
    return
  }
  selectedItems.value = [
    ...selectedItems.value,
    { key, accountId: selectedAccountId.value, fileId: item.id, fileName: item.name },
  ]
}

function clearSelection() {
  selectedItems.value = []
}

function onRowClick(item: FileItem) {
  if (importing.value) return
  if (item.isDir) {
    navStack.value = [...navStack.value, { id: item.id, name: item.name }]
    keyword.value = ''
    void loadDirectory(item.id)
  } else {
    toggleSelect(item)
  }
}

function goBack() {
  if (navStack.value.length <= 1) return
  navStack.value = navStack.value.slice(0, -1)
  keyword.value = ''
  void loadDirectory(currentDirId.value)
}

function jumpToCrumb(index: number) {
  if (index >= navStack.value.length - 1) return
  navStack.value = navStack.value.slice(0, index + 1)
  keyword.value = ''
  void loadDirectory(currentDirId.value)
}

function onAccountChange() {
  navStack.value = [{ id: '0', name: '根目录' }]
  keyword.value = ''
  void loadDirectory('0')
}

async function loadAccounts() {
  loadingAccounts.value = true
  loadError.value = ''
  try {
    const result = await electronApi.listAccounts()
    if (!result.success) throw new Error(result.error || '读取网盘账号失败')
    accounts.value = result.accounts || []
    if (!accounts.value.length) {
      selectedAccountId.value = ''
      files.value = []
      return
    }
    if (!accounts.value.some(item => item.id === selectedAccountId.value)) {
      selectedAccountId.value = accounts.value[0].id
      navStack.value = [{ id: '0', name: '根目录' }]
    }
    await loadDirectory(currentDirId.value)
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : String(error)
  } finally {
    loadingAccounts.value = false
  }
}

async function loadDirectory(parentId: string, useCache = true) {
  if (!selectedAccountId.value) return
  const version = ++directoryRequestVersion
  loadingFiles.value = true
  loadError.value = ''
  try {
    const result = await electronApi.listFiles(selectedAccountId.value, parentId, useCache)
    if (version !== directoryRequestVersion) return
    if (!result.success) throw new Error(result.error || '读取网盘目录失败')
    files.value = (result.files || []) as FileItem[]
  } catch (error) {
    if (version === directoryRequestVersion) {
      files.value = []
      loadError.value = error instanceof Error ? error.message : String(error)
    }
  } finally {
    if (version === directoryRequestVersion) loadingFiles.value = false
  }
}

async function confirmImport() {
  if (!selectedItems.value.length || importing.value) return
  importing.value = true
  try {
    const payload = selectedItems.value.map(item => ({
      accountId: item.accountId,
      fileId: item.fileId,
      fileName: item.fileName,
    }))
    const result = await electronApi.aiImportCloudFiles(payload)
    if (!result.success) throw new Error(result.error || '从网盘导入失败')
    const count = result.documents?.length || 0
    selectedItems.value = []
    emit('imported', { count, warning: result.error })
    emit('update:modelValue', false)
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error))
  } finally {
    importing.value = false
  }
}

function handleBeforeClose(done: () => void) {
  if (importing.value) return
  done()
}

function closeDialog() {
  if (importing.value) return
  emit('update:modelValue', false)
}

watch(() => props.modelValue, (open) => {
  if (open) {
    keyword.value = ''
    void loadAccounts()
  } else {
    directoryRequestVersion++
  }
})
</script>

<style scoped>
.picker-body{display:flex;flex-direction:column;gap:12px;color:var(--pl-text)}
.picker-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.account-select{height:34px;min-width:190px;padding:0 10px;border:1px solid var(--pl-border);border-radius:8px;background:var(--pl-surface);color:var(--pl-text);font-size:var(--pl-font-sm)}
.search-box{display:flex;align-items:center;gap:6px;flex:1;min-width:180px;height:34px;padding:0 10px;border:1px solid var(--pl-border);border-radius:8px;background:var(--pl-surface);color:var(--pl-text-muted)}
.search-box input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--pl-text);font-size:var(--pl-font-sm)}
.search-box button{display:grid;place-items:center;border:0;background:none;color:var(--pl-text-muted);cursor:pointer}
.icon-btn,.back-btn{display:grid;place-items:center;width:32px;height:32px;border:1px solid var(--pl-border);border-radius:8px;background:var(--pl-surface);color:var(--pl-text-secondary);cursor:pointer;flex-shrink:0}
.icon-btn:hover:not(:disabled),.back-btn:hover:not(:disabled){border-color:var(--pl-primary-border);color:var(--pl-primary);background:var(--pl-primary-soft)}
.icon-btn:disabled,.back-btn:disabled{opacity:.45;cursor:not-allowed}
.breadcrumb-bar{display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--pl-border);border-radius:8px;background:var(--pl-surface-subtle)}
.crumbs{display:flex;align-items:center;gap:4px;flex-wrap:wrap;min-width:0}
.crumb-sep{color:var(--pl-text-muted);flex-shrink:0}
.crumb-btn{border:0;padding:2px 6px;border-radius:5px;background:transparent;color:var(--pl-text-secondary);font-size:var(--pl-font-xs);cursor:pointer}
.crumb-btn:hover:not(:disabled){background:var(--pl-hover);color:var(--pl-primary)}
.crumb-btn.active{color:var(--pl-text);font-weight:600;cursor:default}
.picker-error{margin:0;padding:8px 10px;border-radius:8px;background:var(--pl-danger-soft);color:var(--pl-danger);font-size:var(--pl-font-xs)}
.file-list{min-height:240px;max-height:360px;overflow:auto;border:1px solid var(--pl-border);border-radius:10px;background:var(--pl-surface)}
.file-row{display:flex;align-items:center;gap:10px;padding:10px 12px;border-top:1px solid var(--pl-border);font-size:var(--pl-font-sm);cursor:pointer}
.file-row:first-child{border-top:0}
.file-row:hover{background:var(--pl-hover)}
.file-row.selected{background:var(--pl-primary-soft)}
.row-check{accent-color:var(--pl-primary);cursor:pointer;flex-shrink:0}
.row-icon{display:grid;place-items:center;width:28px;height:28px;border-radius:7px;background:var(--pl-primary-soft);color:var(--pl-primary);flex-shrink:0}
.row-icon.dir{background:var(--pl-warning-soft);color:var(--pl-warning)}
.row-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pl-text)}
.row-meta{font-size:var(--pl-font-xs);color:var(--pl-text-muted);flex-shrink:0}
.row-arrow{color:var(--pl-text-muted);flex-shrink:0}
.selection-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:var(--pl-font-xs);color:var(--pl-text-secondary)}
.selection-bar strong{color:var(--pl-primary)}
.clear-btn{border:0;background:none;color:var(--pl-danger);font-size:var(--pl-font-xs);cursor:pointer}
.picker-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:48px 20px;color:var(--pl-text-muted);text-align:center;font-size:var(--pl-font-sm)}
.picker-empty.compact{padding:36px 20px}
.picker-empty strong{color:var(--pl-text-secondary);font-size:var(--pl-font-md)}
.picker-footer{display:flex;justify-content:flex-end;gap:8px}
.spinning{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
</style>
