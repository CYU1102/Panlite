import { onMounted, reactive, ref, shallowRef, type Ref } from 'vue'
import { ElMessage } from 'element-plus/es/components/message/index.mjs'
import type { SimpleResult } from '../api/ipc'

interface SourceManagerOptions<T> {
  label: string
  defaults: T
  list: () => Promise<SimpleResult & { sources?: unknown[]; channels?: unknown[] }>
  save: (draft: T) => Promise<SimpleResult>
  remove: (id: string) => Promise<SimpleResult>
}

export function useSourceManager<T extends { id: string }>(options: SourceManagerOptions<T>) {
  const rows = shallowRef<T[]>([])
  const selectedRows = shallowRef<T[]>([])
  const draft = ref({ ...options.defaults }) as Ref<T>
  const dialogVisible = ref(false)

  async function load() {
    try {
      const result = await options.list()
      const items = result.sources ?? result.channels
      if (result.success && items) rows.value = items as T[]
    } catch (error) {
      console.error(`Failed to load ${options.label}:`, error)
    }
  }

  function openEdit(row: T) {
    draft.value = { ...options.defaults, ...row }
    dialogVisible.value = true
  }

  function openAdd() {
    openEdit(options.defaults)
  }

  async function save() {
    try {
      const result = await options.save({ ...draft.value })
      if (!result.success) {
        ElMessage.error(result.error || '保存失败')
        return
      }
      dialogVisible.value = false
      ElMessage.success(`${options.label}已保存`)
      await load()
    } catch (error) {
      ElMessage.error('保存失败: ' + String(error))
    }
  }

  function setSelection(selection: T[]) {
    selectedRows.value = selection
  }

  async function deleteRows(ids: string[], batch: boolean) {
    if (!ids.length) return
    let deleted = 0
    let firstError = ''
    for (const id of ids) {
      try {
        const result = await options.remove(id)
        if (result.success) deleted++
        else firstError ||= result.error || '删除失败'
      } catch (error) {
        firstError ||= '删除失败: ' + String(error)
      }
    }

    if (firstError) {
      ElMessage.error(batch ? `已删除 ${deleted} 个${options.label}，${ids.length - deleted} 个失败：${firstError}` : firstError)
    } else {
      ElMessage.success(batch ? `已删除 ${deleted} 个${options.label}` : '已删除')
    }
    if (deleted) {
      if (batch) selectedRows.value = []
      await load()
    }
  }

  function deleteRow(row: T) { return deleteRows([row.id], false) }
  function deleteSelected() { return deleteRows(selectedRows.value.map(row => row.id), true) }

  onMounted(load)
  return reactive({ rows, selectedRows, draft, dialogVisible, load, openAdd, openEdit, save, setSelection, deleteRow, deleteSelected })
}
