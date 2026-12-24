import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { ElMessage } from 'element-plus/es/components/message/index.mjs'
import type { FileItem } from '@shared/types'
import type { FileListResponse } from '@shared/file-search'
import { electronApi } from '../api/ipc'
import { useLatestRequest } from './useLatestRequest'

export interface DirectorySelection {
  accountId: string
  rootId: string
  rootPath: string
  rootName: string
  directoryIds: string[]
}

interface DirectoryBrowserOptions {
  rootName?: string
  selectEntries?: (files: FileItem[]) => FileItem[]
  listFiles?: (accountId: string, directoryId: string) => Promise<FileListResponse>
  inlineError?: boolean
}

export function useDirectoryBrowser(accountId: Readonly<Ref<string>>, {
  rootName = 'root',
  selectEntries = files => files,
  listFiles = electronApi.listFiles,
  inlineError = false,
}: DirectoryBrowserOptions = {}) {
  const rootDirectory = { id: '0', name: rootName, path: '/' }
  const navStack = ref([rootDirectory])
  const currentFolder = computed(() => navStack.value[navStack.value.length - 1])
  const listing = shallowRef<Extract<FileListResponse, { success: true }>>()
  const entries = computed(() => listing.value ? selectEntries(listing.value.files) : [])
  const loading = ref(false)
  const error = ref('')
  const request = useLatestRequest()
  const selection = computed<DirectorySelection | null>(() => {
    if (!listing.value) return null
    const { id, name, path } = currentFolder.value
    return { accountId: accountId.value, rootId: id, rootPath: path, rootName: name, directoryIds: navStack.value.map(folder => folder.id) }
  })

  async function refresh() {
    const version = request.start()
    const id = accountId.value
    const directoryId = currentFolder.value.id
    listing.value = undefined
    error.value = ''
    loading.value = !!id
    if (!id) return

    try {
      const result = await listFiles(id, directoryId)
      if (!request.isCurrent(version)) return
      if (!result.success) throw new Error(result.error || '加载目录失败')
      listing.value = result
    } catch (cause) {
      if (!request.isCurrent(version)) return
      error.value = cause instanceof Error ? cause.message : String(cause)
      if (!inlineError) ElMessage.error('加载目录失败: ' + String(cause))
    } finally {
      if (request.isCurrent(version)) loading.value = false
    }
  }

  watch(accountId, () => {
    navStack.value = [rootDirectory]
    void refresh()
  }, { immediate: true, flush: 'sync' })

  function enterDirectory({ id, name, path }: Pick<FileItem, 'id' | 'name' | 'path'>) {
    navStack.value.push({ id, name, path: path || `${currentFolder.value.path.replace(/\/$/, '')}/${name}` })
    void refresh()
  }

  function goToBreadcrumb(index: number) {
    if (index === navStack.value.length - 1) return
    navStack.value.splice(index + 1)
    void refresh()
  }

  function goBack() {
    if (navStack.value.length > 1) goToBreadcrumb(navStack.value.length - 2)
  }

  return { navStack, currentFolder, entries, listing, selection, loading, error, refresh, enterDirectory, goToBreadcrumb, goBack }
}
