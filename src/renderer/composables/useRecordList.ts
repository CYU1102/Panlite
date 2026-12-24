import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import { ElMessage } from 'element-plus/es/components/message/index.mjs'
import { ElMessageBox } from 'element-plus/es/components/message-box/index.mjs'
import type { SimpleResult } from '../api/ipc'

const emptyFilters = { platform: '', status: '', keyword: '' }
type RecordFilters = Partial<typeof emptyFilters>

export const recordPlatformFilters = [
  { value: '', label: '全部' },
  { value: 'quark', label: '夸克' },
  { value: 'baidu', label: '百度' },
  { value: 'uc', label: 'UC' },
  { value: 'xunlei', label: '迅雷' },
  { value: 'aliyun_web', label: '阿里网页版' },
]

export function useRecordList<Row extends { id: string; status: string }>(
  list: (query: RecordFilters) => Promise<SimpleResult>,
  resultKey: 'links' | 'records',
  deleteRecord: (id: string) => Promise<SimpleResult>,
  recordName: string,
) {
  const rows = reactive<Row[]>([]) as Row[]
  const selectedRows = shallowRef<Row[]>([])
  const filters = reactive({ ...emptyFilters })
  const loading = ref(false)
  const busyRowIds = reactive(new Set<string>())
  const hasActiveFilters = computed(() => Boolean(filters.platform || filters.status || filters.keyword.trim()))
  // Successful mutations also apply to list responses that were already in flight.
  const deletedIds = new Set<string>()
  const rowChanges = new Map<string, Partial<Row>>()
  let query: RecordFilters = {}
  let version = 0
  let disposed = false

  function onSelectionChange(selection: Row[]) {
    const selectedIds = new Set(selection.map(row => row.id))
    selectedRows.value = rows.filter(row => selectedIds.has(row.id))
  }

  function replaceRows(nextRows: Row[]) {
    // Keep the table's data array identity so it retains selections by row key.
    rows.splice(0, rows.length)
    for (const row of nextRows) rows.push(row)
    onSelectionChange(selectedRows.value)
  }

  function rowClassName({ row }: { row: Row }) {
    return selectedRows.value.some(selected => selected.id === row.id) ? 'is-row-selected' : ''
  }

  async function refresh(filters: RecordFilters, errorMessage = '加载失败') {
    const request = ++version
    loading.value = true
    try {
      const result = await list(filters)
      if (disposed || request !== version) return
      const records: unknown = result[resultKey]
      if (!result.success || !Array.isArray(records)) throw new Error(result.error || '读取记录失败')
      replaceRows((records as Row[])
        .filter(row => !deletedIds.has(row.id))
        .map(row => rowChanges.has(row.id) ? { ...row, ...rowChanges.get(row.id) } : row)
        .filter(row => !filters.status || row.status === filters.status))
    } catch (error) {
      if (!disposed && request === version) ElMessage.error(`${errorMessage}：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      if (!disposed && request === version) loading.value = false
    }
  }

  function loadData() {
    query = {}
    if (filters.platform) query.platform = filters.platform
    if (filters.status) query.status = filters.status
    const keyword = filters.keyword.trim()
    if (keyword) query.keyword = keyword
    return refresh(query)
  }

  function resetFilters() {
    Object.assign(filters, emptyFilters)
    return loadData()
  }

  async function confirmMutation(
    ids: string[],
    message: string,
    title: string,
    run: () => Promise<void>,
    confirmButtonText = '删除',
    cancelButtonText = '取消',
  ) {
    if (!ids.length || disposed || ids.some(id => deletedIds.has(id) || busyRowIds.has(id))) return
    ids.forEach(id => busyRowIds.add(id))
    try {
      try {
        await ElMessageBox.confirm(message, title, { type: 'warning', confirmButtonText, cancelButtonText })
      } catch { return }
      if (!disposed) await run()
    } finally {
      ids.forEach(id => busyRowIds.delete(id))
    }
  }

  function updateRow(id: string, changes: Partial<Row>) {
    rowChanges.set(id, changes)
    replaceRows(rows
      .map(row => row.id === id ? { ...row, ...changes } : row)
      .filter(row => !query.status || row.status === query.status))
  }

  function removeRows(ids: string[]) {
    for (const id of ids) {
      deletedIds.add(id)
      rowChanges.delete(id)
    }
    replaceRows(rows.filter(row => !deletedIds.has(row.id)))
  }

  function onDelete(row: Row) {
    return confirmMutation([row.id], `确定要删除这条${recordName}吗？`, '确认删除', async () => {
      try {
        const result = await deleteRecord(row.id)
        if (disposed) return
        if (!result.success) {
          ElMessage.error(result.error || '删除失败')
          return
        }
        removeRows([row.id])
        ElMessage.success('已删除')
      } catch (error) {
        if (!disposed) ElMessage.error('删除失败：' + String(error))
      }
    })
  }

  function onBatchDelete() {
    const ids = selectedRows.value.map(row => row.id)
    return confirmMutation(ids, `确定要删除选中的 ${ids.length} 条记录吗？`, '批量删除', async () => {
      const deleted: string[] = []
      for (const id of ids) {
        if (disposed) return
        try {
          if ((await deleteRecord(id)).success) deleted.push(id)
        } catch { /* Continue deleting the other selected records. */ }
      }
      if (disposed) return
      if (deleted.length) removeRows(deleted)
      const failed = ids.length - deleted.length
      if (!failed) {
        ElMessage.success(`已删除 ${deleted.length} 条记录`)
      } else if (!deleted.length) {
        ElMessage.error(`${failed} 条记录删除失败，请重试`)
      } else {
        ElMessage.warning(`已删除 ${deleted.length} 条记录，${failed} 条删除失败，请重试失败项`)
        await refresh(query, '列表刷新失败，请点击刷新重试')
      }
    })
  }

  onMounted(loadData)
  onBeforeUnmount(() => { disposed = true })

  return {
    rows, selectedRows, filters, loading, busyRowIds, hasActiveFilters,
    loadData, resetFilters, rowClassName, onSelectionChange, onDelete, onBatchDelete,
    confirmMutation, updateRow, isActive: () => !disposed,
  }
}
