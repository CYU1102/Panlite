import type Database from 'better-sqlite3'
import type { FileItem } from '../shared/types'

export interface DbSearchHistory {
  id: number
  account_id: string
  keyword: string
  result_count: number
  created_at: number
}

export function createFileSearchStore(getDb: () => Database.Database) {
  const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000 // 5 minutes

  function getCachedSearchResults(accountId: string, keyword: string): FileItem[] | null {
    const now = Date.now()
    const row = getDb().prepare(
      'SELECT results FROM search_cache WHERE account_id = ? AND keyword = ? AND expires_at > ?'
    ).get(accountId, keyword, now) as { results: string } | undefined
    if (!row) return null
    try {
      const results: unknown = JSON.parse(row.results)
      return Array.isArray(results) ? results : null
    } catch {
      return null
    }
  }

  function setCachedSearchResults(accountId: string, keyword: string, results: FileItem[]): void {
    const now = Date.now()
    const id = `${accountId}:${keyword}`
    getDb().prepare(`
      INSERT OR REPLACE INTO search_cache (id, account_id, keyword, results, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, accountId, keyword, JSON.stringify(results), now, now + SEARCH_CACHE_TTL_MS)
  }

  function clearExpiredSearchCache(): number {
    const result = getDb().prepare('DELETE FROM search_cache WHERE expires_at < ?').run(Date.now())
    return result.changes
  }

  function clearSearchCacheByAccount(accountId: string): number {
    const result = getDb().prepare('DELETE FROM search_cache WHERE account_id = ?').run(accountId)
    return result.changes
  }

  // ---- Search History CRUD ----

  function getSearchHistory(accountId: string, limit = 10): DbSearchHistory[] {
    return getDb().prepare(
      'SELECT * FROM search_history WHERE account_id = ? ORDER BY created_at DESC LIMIT ?'
    ).all(accountId, limit) as DbSearchHistory[]
  }

  function addSearchHistory(accountId: string, keyword: string, resultCount: number): void {
    const now = Date.now()
    // 先尝试更新已有记录
    const existing = getDb().prepare(
      'SELECT id FROM search_history WHERE account_id = ? AND keyword = ?'
    ).get(accountId, keyword) as { id: number } | undefined

    if (existing) {
      getDb().prepare(
        'UPDATE search_history SET result_count = ?, created_at = ? WHERE id = ?'
      ).run(resultCount, now, existing.id)
    } else {
      getDb().prepare(
        'INSERT INTO search_history (account_id, keyword, result_count, created_at) VALUES (?, ?, ?, ?)'
      ).run(accountId, keyword, resultCount, now)
    }
  }

  function clearSearchHistory(accountId: string): number {
    const result = getDb().prepare('DELETE FROM search_history WHERE account_id = ?').run(accountId)
    return result.changes
  }

  return { getCachedSearchResults, setCachedSearchResults, clearExpiredSearchCache, clearSearchCacheByAccount, getSearchHistory, addSearchHistory, clearSearchHistory }
}
