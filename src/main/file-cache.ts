import type Database from 'better-sqlite3'
import log from 'electron-log'
import type { DriveAccount, FileListResult } from '../shared/types'

type CacheAccount = Pick<DriveAccount, 'id' | 'platform'>

interface CachedFile {
  file_id: string
  filename: string
  is_dir: number
  size: number
  created_at: number | null
  updated_at: number | null
  raw_json: string | null
}

function parseRaw(value: string | null): Record<string, unknown> | undefined {
  if (!value) return undefined
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

export function createFileCache(getDb: () => Database.Database) {
  const pending = new Map<string, Map<string, symbol>>()

  function read(account: CacheAccount, parentId: string, offlineReason?: string) {
    const database = getDb()
    const snapshot = database.prepare('SELECT updated_at FROM files_cache_snapshots WHERE account_id = ? AND parent_id = ?')
      .get(account.id, parentId) as { updated_at: number } | undefined
    const rows = database.prepare('SELECT * FROM files_cache WHERE account_id = ? AND parent_id = ? ORDER BY is_dir DESC, filename ASC')
      .all(account.id, parentId) as CachedFile[]
    const cacheTime = snapshot?.updated_at ?? rows.reduce<number | null>((latest, row) =>
      row.updated_at === null ? latest : Math.max(latest ?? row.updated_at, row.updated_at), null)
    if (cacheTime === null) return null

    const files = rows.map(file => ({
      id: file.file_id,
      parentId,
      name: file.filename,
      isDir: file.is_dir === 1,
      size: file.size,
      createdAt: file.created_at ?? 0,
      updatedAt: file.updated_at ?? 0,
      platform: account.platform,
      accountId: account.id,
      raw: parseRaw(file.raw_json),
    }))
    return { success: true as const, files, parentId, hasMore: !snapshot, cached: true as const, cacheTime, offlineReason }
  }

  function replace(account: CacheAccount, parentId: string, files: FileListResult['files']): void {
    const database = getDb()
    const deleteItems = database.prepare('DELETE FROM files_cache WHERE account_id = ? AND parent_id = ?')
    const insertItem = database.prepare(`INSERT OR REPLACE INTO files_cache
      (id, account_id, platform, file_id, parent_id, filename, is_dir, size, created_at, updated_at, raw_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    const upsertSnapshot = database.prepare(`INSERT INTO files_cache_snapshots (account_id, parent_id, updated_at)
      VALUES (?, ?, ?) ON CONFLICT(account_id, parent_id) DO UPDATE SET updated_at = excluded.updated_at`)
    database.transaction(() => {
      deleteItems.run(account.id, parentId)
      for (const file of files) {
        insertItem.run(`${account.id}_${file.id}`, account.id, account.platform, file.id, parentId, file.name,
          Number(file.isDir), file.size, file.createdAt, file.updatedAt, file.raw ? JSON.stringify(file.raw) : null)
      }
      upsertSnapshot.run(account.id, parentId, Date.now())
    })()
  }

  async function refresh(account: CacheAccount, parentId: string, list: () => Promise<FileListResult>): Promise<FileListResult> {
    const token = Symbol()
    const requests = pending.get(account.id) ?? new Map<string, symbol>()
    pending.set(account.id, requests)
    requests.set(parentId, token)
    const isLatest = () => pending.get(account.id)?.get(parentId) === token

    try {
      const result = await list()
      if (!result.hasMore && isLatest()) {
        try {
          replace(account, parentId, result.files)
        } catch (error) {
          log.warn('Failed to replace file cache snapshot:', String(error))
        }
      }
      return result
    } finally {
      if (isLatest()) {
        requests.delete(parentId)
        if (!requests.size) pending.delete(account.id)
      }
    }
  }

  function invalidateFilesCacheParents(accountId: string, parentIds: string[]): number {
    const ids = [...new Set(parentIds.filter(Boolean))]
    if (!ids.length) return 0
    const requests = pending.get(accountId)
    if (requests) {
      for (const id of ids) requests.delete(id)
      if (!requests.size) pending.delete(accountId)
    }
    const database = getDb()
    const deleteItems = database.prepare('DELETE FROM files_cache WHERE account_id = ? AND parent_id = ?')
    const deleteSnapshot = database.prepare('DELETE FROM files_cache_snapshots WHERE account_id = ? AND parent_id = ?')
    return database.transaction(() => {
      let changes = 0
      for (const id of ids) {
        changes += deleteItems.run(accountId, id).changes
        changes += deleteSnapshot.run(accountId, id).changes
      }
      return changes
    })()
  }

  function getCachedParentIdsForFiles(accountId: string, fileIds: string[]): string[] {
    if (!fileIds.length) return []
    const rows = getDb().prepare(`SELECT DISTINCT parent_id FROM files_cache
      WHERE account_id = ? AND file_id IN (SELECT value FROM json_each(?)) AND parent_id IS NOT NULL`)
      .all(accountId, JSON.stringify(fileIds)) as { parent_id: string }[]
    return rows.map(row => row.parent_id)
  }

  function clearFilesCache(accountId: string): number {
    pending.delete(accountId)
    const database = getDb()
    return database.transaction(() => {
      const items = database.prepare('DELETE FROM files_cache WHERE account_id = ?').run(accountId).changes
      database.prepare('DELETE FROM files_cache_snapshots WHERE account_id = ?').run(accountId)
      return items
    })()
  }

  return { read, refresh, invalidateFilesCacheParents, getCachedParentIdsForFiles, clearFilesCache }
}
