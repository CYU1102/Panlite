import type { FileItem, Platform } from './types'
import type { FileSearchFilters } from './file-search'

export interface GlobalSearchFilters extends FileSearchFilters {
  accountIds?: string[]
  platforms?: Platform[]
}

export interface GlobalSearchQuery {
  keyword: string
  filters: GlobalSearchFilters
}

export interface GlobalSearchResult extends FileItem {
  accountNickname: string
}

export interface GlobalSearchFailure {
  accountId: string
  accountNickname: string
  platform: Platform
  error: string
}

export interface GlobalSearchHistoryEntry {
  id: string
  query: GlobalSearchQuery
  resultCount: number
  failureCount: number
  createdAt: number
}

export interface SavedGlobalSearch {
  id: string
  name: string
  query: GlobalSearchQuery
  createdAt: number
  updatedAt: number
}

function uniqueStrings(values: string[] | undefined): string[] | undefined {
  if (!values?.length) return undefined
  return [...new Set(values)]
}

export function normalizeGlobalSearchQuery(query: GlobalSearchQuery): GlobalSearchQuery {
  const filters = query.filters || {}
  return {
    keyword: query.keyword.trim(),
    filters: {
      accountIds: uniqueStrings(filters.accountIds),
      platforms: uniqueStrings(filters.platforms) as Platform[] | undefined,
      minSize: filters.minSize,
      maxSize: filters.maxSize,
      fileTypes: uniqueStrings(filters.fileTypes),
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
    },
  }
}

function queryKey(query: GlobalSearchQuery): string {
  const normalized = normalizeGlobalSearchQuery(query)
  return JSON.stringify({
    keyword: normalized.keyword.toLocaleLowerCase(),
    filters: normalized.filters,
  })
}

export function addGlobalSearchHistory(
  history: GlobalSearchHistoryEntry[],
  entry: GlobalSearchHistoryEntry,
  limit = 30,
): GlobalSearchHistoryEntry[] {
  const key = queryKey(entry.query)
  return [entry, ...history.filter((item) => queryKey(item.query) !== key)]
    .slice(0, Math.max(0, limit))
}

export function upsertSavedGlobalSearch(
  savedSearches: SavedGlobalSearch[],
  savedSearch: SavedGlobalSearch,
): SavedGlobalSearch[] {
  const normalized = {
    ...savedSearch,
    name: savedSearch.name.trim(),
    query: normalizeGlobalSearchQuery(savedSearch.query),
  }
  if (!normalized.name) throw new Error('保存条件名称不能为空')
  return [normalized, ...savedSearches.filter((item) => item.id !== normalized.id)]
}
