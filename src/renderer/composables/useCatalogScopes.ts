import { computed, ref, watch } from 'vue'
import type { CatalogFileType, CatalogScope } from '@shared/catalog'
import { catalogApi } from '../api/catalog'
import { useLatestRequest } from './useLatestRequest'

export const emptyCatalogScopeFilters = { accountId: '', scopeId: '', fileType: '' as CatalogFileType | '' }

export function useCatalogScopes(filters: typeof emptyCatalogScopeFilters) {
  const scopes = ref<CatalogScope[]>([])
  const loading = ref(false)
  const error = ref('')
  const request = useLatestRequest()
  const availableScopes = computed(() => scopes.value.filter(scope => !filters.accountId || scope.accountId === filters.accountId))
  const missingScope = computed(() => !!filters.scopeId && !availableScopes.value.some(scope => scope.id === filters.scopeId))
  const scopeQuery = computed(() => ({
    ...(filters.accountId ? { accountIds: [filters.accountId] } : {}),
    ...(filters.scopeId ? { scopeIds: [filters.scopeId] } : {}),
    ...(filters.fileType ? { fileTypes: [filters.fileType] } : {}),
  }))

  watch(() => filters.accountId, () => {
    if (missingScope.value) filters.scopeId = ''
  }, { flush: 'sync' })

  async function loadScopes() {
    const version = request.start()
    loading.value = true
    try {
      const result = await catalogApi.listScopes()
      if (!request.isCurrent(version)) return false
      if (!result.success) throw new Error(result.error)
      scopes.value = result.scopes
      error.value = ''
      return true
    } catch (cause) {
      if (request.isCurrent(version)) error.value = cause instanceof Error ? cause.message : String(cause)
      return false
    } finally {
      if (request.isCurrent(version)) loading.value = false
    }
  }

  return { scopes, availableScopes, missingScope, scopeQuery, loading, error, loadScopes }
}
