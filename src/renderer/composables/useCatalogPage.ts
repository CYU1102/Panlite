import { computed, ref, shallowRef } from 'vue'
import { useLatestRequest } from './useLatestRequest'

interface PageResult<T> {
  data: T
  total: number
  page: number
}

export function useCatalogPage<T>(initialPageSize: number) {
  const data = shallowRef<T>()
  const page = ref(1)
  const pageSize = ref(initialPageSize)
  const total = ref(0)
  const pages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))
  const loading = ref(false)
  const error = ref('')
  const request = useLatestRequest()

  async function load(target: number, read: (page: number, pageSize: number) => Promise<PageResult<T>>) {
    const version = request.start()
    const size = pageSize.value
    loading.value = true
    error.value = ''
    try {
      while (request.isCurrent(version)) {
        page.value = target
        const result = await read(target, size)
        if (!request.isCurrent(version)) return
        const lastPage = Math.max(1, Math.ceil(result.total / size))
        if (target > lastPage) {
          target = lastPage
          continue
        }
        data.value = result.data
        total.value = result.total
        page.value = result.page
        return
      }
    } catch (cause) {
      if (request.isCurrent(version)) {
        error.value = cause instanceof Error ? cause.message : String(cause)
        data.value = undefined
        total.value = 0
      }
    } finally {
      if (request.isCurrent(version)) loading.value = false
    }
  }

  function reset() {
    request.invalidate()
    data.value = undefined
    total.value = 0
    page.value = 1
    loading.value = false
    error.value = ''
  }

  return { data, page, pageSize, total, pages, loading, error, load, reset }
}
