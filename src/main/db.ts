import Database from 'better-sqlite3'
import { app } from 'electron'
import { join } from 'path'
import log from 'electron-log'
import { runMigrations } from './db-migrations'
export { getSupportedDatabaseMigrations } from './db-migrations'
import { createTaskStore } from './task-store'
export type { DbTask, TaskStatusTransitionOptions } from './task-store'
import { createFileCache } from './file-cache'
import { createFileSearchStore } from './file-search-store'
import { createShareTransferStore } from './share-transfer-store'
export type { DbShareLink, DbTransferRecord } from './share-transfer-store'
import { createSearchSourceStore } from './search-source-store'
export type { DbSearchSource, DbTgChannel, DbCrawlerSource, DbKkSource } from './search-source-store'
import { createSearchSourceSeeds } from './search-source-seeds'

let db: Database.Database

export function getDb(): Database.Database {
  if (!db) {
    throw new Error('Database not initialized')
  }
  return db
}

export const fileCache = createFileCache(getDb)
export const { invalidateFilesCacheParents, getCachedParentIdsForFiles, clearFilesCache } = fileCache
export const {
  getCachedSearchResults,
  setCachedSearchResults,
  clearExpiredSearchCache,
  clearSearchCacheByAccount,
  getSearchHistory,
  addSearchHistory,
  clearSearchHistory,
} = createFileSearchStore(getDb)

export const {
  insertShareLink,
  getShareLinkById,
  updateShareLinkStatus,
  listShareLinks,
  deleteShareLink,
  insertTransferRecord,
  listTransferRecords,
  deleteTransferRecord,
  updateTransferRecordStatus,
  markTransferRecordSuccess,
  markTransferRecordFailed,
  deleteShareLinksByAccount,
  deleteTransferRecordsByAccount,
} = createShareTransferStore(getDb)

export const {
  getAllSearchSources,
  getActiveSearchSources,
  insertSearchSource,
  updateSearchSource,
  deleteSearchSource,
  getAllTgChannels,
  getActiveTgChannels,
  insertTgChannel,
  updateTgChannel,
  deleteTgChannel,
  getAllCrawlerSources,
  getActiveCrawlerSources,
  insertCrawlerSource,
  updateCrawlerSource,
  deleteCrawlerSource,
  getAllKkSources,
  getActiveKkSources,
  insertKkSource,
  updateKkSource,
  deleteKkSource,
} = createSearchSourceStore(getDb)

const {
  seedDefaultSearchSources,
  seedCuratedSearchSources,
  seedDefaultTgChannels,
  seedDefaultKkSources,
  seedDefaultCrawlerSources,
} = createSearchSourceSeeds(getDb)

export const {
  insertTask,
  getAllTasks,
  getTaskById,
  applyTaskTransition,
  updateTaskProgressIfOwned,
  updateTaskPayloadIfOwned,
  recoverInterruptedTasks,
  getPendingTasks,
  getTasksByAccount,
  deleteTaskById,
  deleteTasksByAccount,
} = createTaskStore(getDb)

export function initDatabase(): void {
  const dbPath = join(app.getPath('userData'), 'panlite.db')
  log.info('Database path:', dbPath)

  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  createTables()
  runMigrations(db, { seedDefaultTgChannels, seedDefaultKkSources, seedDefaultCrawlerSources, seedCuratedSearchSources })

  // 清理过期的搜索缓存
  try {
    const cleared = clearExpiredSearchCache()
    if (cleared > 0) {
      log.info(`Cleared ${cleared} expired search cache entries`)
    }
  } catch (err) {
    log.warn('Failed to clear expired search cache:', err)
  }

  // 每小时清理一次过期缓存
  setInterval(() => {
    try {
      clearExpiredSearchCache()
    } catch {}
  }, 60 * 60 * 1000)
}

function createTables(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      nickname TEXT,
      login_type TEXT NOT NULL,
      encrypted_credential TEXT NOT NULL,
      user_agent TEXT,
      status TEXT DEFAULT 'active',
      bind_machine INTEGER DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_check_at INTEGER
    );

    -- Last successful directory snapshots used for offline fallback.
    CREATE TABLE IF NOT EXISTS files_cache (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      file_id TEXT NOT NULL,
      parent_id TEXT,
      filename TEXT NOT NULL,
      is_dir INTEGER DEFAULT 0,
      size INTEGER DEFAULT 0,
      created_at INTEGER,
      updated_at INTEGER,
      raw_json TEXT
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      task_type TEXT NOT NULL,
      title TEXT,
      payload TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      progress INTEGER DEFAULT 0,
      retry_count INTEGER DEFAULT 0,
      error_message TEXT,
      execution_token TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      finished_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS logs (
      id TEXT PRIMARY KEY,
      level TEXT NOT NULL,
      module TEXT,
      message TEXT NOT NULL,
      detail TEXT,
      created_at INTEGER NOT NULL,
      account_id TEXT,
      task_id TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_files_cache_account ON files_cache(account_id);
    CREATE INDEX IF NOT EXISTS idx_files_cache_parent ON files_cache(parent_id);

    -- A separate marker is required because an empty directory is still a valid
    -- successful snapshot and therefore has no row in files_cache.
    CREATE TABLE IF NOT EXISTS files_cache_snapshots (
      account_id TEXT NOT NULL,
      parent_id TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, parent_id)
    );
    CREATE INDEX IF NOT EXISTS idx_files_cache_snapshots_account ON files_cache_snapshots(account_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_account ON tasks(account_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_list_order ON tasks(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_logs_created ON logs(created_at);

    -- 搜索缓存表
    CREATE TABLE IF NOT EXISTS search_cache (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      keyword TEXT NOT NULL,
      results TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_search_cache_account ON search_cache(account_id);
    CREATE INDEX IF NOT EXISTS idx_search_cache_keyword ON search_cache(keyword);
    CREATE INDEX IF NOT EXISTS idx_search_cache_expires ON search_cache(expires_at);

    -- 搜索历史表
    CREATE TABLE IF NOT EXISTS search_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      keyword TEXT NOT NULL,
      result_count INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_search_history_account ON search_history(account_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_search_history_keyword ON search_history(account_id, keyword);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      encrypted INTEGER DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS share_links (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      share_url TEXT NOT NULL,
      password TEXT,
      title TEXT,
      file_ids TEXT NOT NULL,
      expired_at INTEGER,
      status TEXT DEFAULT 'active',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transfer_records (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      source_url TEXT NOT NULL,
      password TEXT,
      target_dir_id TEXT,
      target_path TEXT,
      saved_count INTEGER DEFAULT 0,
      status TEXT DEFAULT 'pending',
      error_message TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      finished_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_share_links_account ON share_links(account_id);
    CREATE INDEX IF NOT EXISTS idx_transfer_records_account ON transfer_records(account_id);

    CREATE TABLE IF NOT EXISTS search_sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      platform TEXT NOT NULL,
      url TEXT NOT NULL,
      method TEXT DEFAULT 'GET',
      params TEXT,
      headers TEXT,
      field_map TEXT,
      html_selectors TEXT,
      max_count INTEGER DEFAULT 20,
      weight INTEGER DEFAULT 0,
      status INTEGER DEFAULT 1,
      category TEXT NOT NULL DEFAULT '网盘搜索',
      risk_level TEXT NOT NULL DEFAULT 'medium',
      capabilities TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_search_sources_status ON search_sources(status);
  `)

  // 预置搜索源（首次运行时插入）
  seedDefaultSearchSources()
}

// ---- Account CRUD ----

export interface DbAccount {
  id: string
  platform: string
  nickname: string | null
  login_type: string
  encrypted_credential: string
  user_agent: string | null
  status: string
  bind_machine: number
  created_at: number
  updated_at: number
  last_check_at: number | null
}

export function insertAccount(account: DbAccount): void {
  const stmt = getDb().prepare(`
    INSERT INTO accounts (id, platform, nickname, login_type, encrypted_credential, user_agent, status, bind_machine, created_at, updated_at, last_check_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  stmt.run(
    account.id,
    account.platform,
    account.nickname,
    account.login_type,
    account.encrypted_credential,
    account.user_agent,
    account.status,
    account.bind_machine,
    account.created_at,
    account.updated_at,
    account.last_check_at,
  )
}

export function getAllAccounts(): DbAccount[] {
  return getDb().prepare('SELECT * FROM accounts ORDER BY created_at DESC').all() as DbAccount[]
}

export function getAccountById(id: string): DbAccount | undefined {
  return getDb().prepare('SELECT * FROM accounts WHERE id = ?').get(id) as DbAccount | undefined
}

export function deleteAccountById(id: string): void {
  getDb().prepare('DELETE FROM accounts WHERE id = ?').run(id)
}

export function updateAccountStatus(id: string, status: string, lastCheckAt: number): void {
  getDb().prepare('UPDATE accounts SET status = ?, last_check_at = ?, updated_at = ? WHERE id = ?').run(
    status,
    lastCheckAt,
    Date.now(),
    id,
  )
}

export function updateAccountCredential(id: string, encryptedCredential: string): void {
  getDb().prepare('UPDATE accounts SET encrypted_credential = ?, updated_at = ? WHERE id = ?').run(
    encryptedCredential,
    Date.now(),
    id,
  )
}

// ---- Log CRUD ----

export interface DbLog {
  id: string
  level: string
  module: string | null
  message: string
  detail: string | null
  created_at: number
  account_id?: string | null
  task_id?: string | null
}

export function insertLog(logEntry: DbLog): void {
  const stmt = getDb().prepare(`
    INSERT INTO logs (id, level, module, message, detail, created_at, account_id, task_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  stmt.run(
    logEntry.id,
    logEntry.level,
    logEntry.module,
    logEntry.message,
    logEntry.detail,
    logEntry.created_at,
    logEntry.account_id ?? null,
    logEntry.task_id ?? null,
  )
}

export function getLogsByTaskId(taskId: string): DbLog[] {
  return getDb().prepare('SELECT * FROM logs WHERE task_id = ? ORDER BY created_at ASC').all(taskId) as DbLog[]
}

export function getRecentLogs(limit: number = 100): DbLog[] {
  return getDb().prepare('SELECT * FROM logs ORDER BY created_at DESC LIMIT ?').all(limit) as DbLog[]
}

export function deleteLogsByAccount(accountId: string): number {
  const result = getDb().prepare('DELETE FROM logs WHERE account_id = ?').run(accountId)
  return result.changes
}

export function deleteLogsByTaskId(taskId: string): number {
  const result = getDb().prepare('DELETE FROM logs WHERE task_id = ?').run(taskId)
  return result.changes
}

// ---- Settings CRUD ----

export function getSetting(key: string): { value: string; encrypted: number } | undefined {
  return getDb().prepare('SELECT value, encrypted FROM settings WHERE key = ?').get(key) as { value: string; encrypted: number } | undefined
}

export function setSetting(key: string, value: string, encrypted: boolean = false): void {
  const ts = Date.now()
  getDb().prepare(`
    INSERT INTO settings (key, value, encrypted, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, encrypted = excluded.encrypted, updated_at = excluded.updated_at
  `).run(key, value, encrypted ? 1 : 0, ts)
}

export function deleteSetting(key: string): boolean {
  return getDb().prepare('DELETE FROM settings WHERE key = ?').run(key).changes > 0
}

export function getAllSettings(): { key: string; value: string; encrypted: number }[] {
  return getDb().prepare('SELECT key, value, encrypted FROM settings').all() as { key: string; value: string; encrypted: number }[]
}

// ── Share subscriptions ──

export interface ShareSubscriptionRow {
  id: string
  account_id: string
  platform: string
  url: string
  password: string | null
  title: string | null
  target_dir_id: string
  target_dir_path: string | null
  status: string
  last_signature: string | null
  seen_file_ids: string | null
  last_error: string | null
  last_checked_at: number | null
  last_synced_at: number | null
  created_at: number
  updated_at: number
}

function mapSubscription(row: ShareSubscriptionRow): Record<string, unknown> {
  return {
    id: row.id,
    accountId: row.account_id,
    platform: row.platform,
    url: row.url,
    password: row.password || '',
    title: row.title || '',
    targetDirId: row.target_dir_id,
    targetDirPath: row.target_dir_path || '',
    status: row.status,
    lastError: row.last_error || '',
    lastCheckedAt: row.last_checked_at || undefined,
    lastSyncedAt: row.last_synced_at || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function listShareSubscriptions(): Array<Record<string, unknown>> {
  const rows = getDb().prepare('SELECT * FROM share_subscriptions ORDER BY created_at DESC').all() as ShareSubscriptionRow[]
  return rows.map(mapSubscription)
}

export function getShareSubscription(id: string): ShareSubscriptionRow | undefined {
  return getDb().prepare('SELECT * FROM share_subscriptions WHERE id = ?').get(id) as ShareSubscriptionRow | undefined
}

export function insertShareSubscription(input: {
  id: string
  account_id: string
  platform: string
  url: string
  password?: string
  title?: string
  target_dir_id: string
  target_dir_path?: string
}): void {
  const now = Date.now()
  getDb().prepare(`
    INSERT INTO share_subscriptions (id, account_id, platform, url, password, title, target_dir_id, target_dir_path, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
  `).run(input.id, input.account_id, input.platform, input.url, input.password || null, input.title || null,
    input.target_dir_id, input.target_dir_path || null, now, now)
}

export function deleteShareSubscription(id: string): void {
  getDb().prepare('DELETE FROM share_subscriptions WHERE id = ?').run(id)
}

export function setShareSubscriptionStatus(id: string, status: 'active' | 'paused'): void {
  getDb().prepare('UPDATE share_subscriptions SET status = ?, last_error = NULL, updated_at = ? WHERE id = ?').run(status, Date.now(), id)
}

export function markShareSubscriptionChecked(id: string, lastError?: string): void {
  getDb().prepare('UPDATE share_subscriptions SET last_checked_at = ?, last_error = ?, updated_at = ? WHERE id = ?')
    .run(Date.now(), lastError || null, Date.now(), id)
}

export function markShareSubscriptionSynced(id: string, signature: string, seenFileIds: string[]): void {
  getDb().prepare('UPDATE share_subscriptions SET last_signature = ?, seen_file_ids = ?, last_synced_at = ?, last_checked_at = ?, last_error = NULL, updated_at = ? WHERE id = ?')
    .run(signature, JSON.stringify(seenFileIds), Date.now(), Date.now(), Date.now(), id)
}

export function markShareSubscriptionError(id: string, error: string): void {
  getDb().prepare('UPDATE share_subscriptions SET status = ?, last_error = ?, last_checked_at = ?, updated_at = ? WHERE id = ?')
    .run('error', error, Date.now(), Date.now(), id)
}

export function deleteAccountCascade(id: string): { accounts: number; files: number; tasks: number; logs: number; shares: number; transfers: number; searchCache: number; searchHistory: number } {
  const txn = getDb().transaction(() => {
    // The IPC precheck can precede asynchronous session cleanup. Recheck in this
    // transaction so work queued during that await cannot lose its account or evidence.
    const active = getTasksByAccount(id).filter(task => ['pending', 'running', 'paused'].includes(task.status))
    if (active.length) throw new Error(`该账号还有 ${active.length} 个未结束任务，请先取消后再删除账号`)
    const retained = getDb().prepare(`SELECT count(*) AS count FROM file_backup_snapshots s
      JOIN file_backup_plans p ON p.id=s.plan_id
      WHERE json_extract(p.data,'$.target.accountId')=? AND s.status<>'deleted'`).get(id) as { count: number }
    if (retained.count) throw new Error(`该账号仍关联 ${retained.count} 个保留备份版本，请先到文件版本备份处理这些版本，避免失去恢复入口`)
    const files = clearFilesCache(id)
    const logs = deleteLogsByAccount(id)
    const tasks = deleteTasksByAccount(id)
    const shares = deleteShareLinksByAccount(id)
    const transfers = deleteTransferRecordsByAccount(id)
    const searchCache = clearSearchCacheByAccount(id)
    const searchHistory = clearSearchHistory(id)
    const accountResult = getDb().prepare('DELETE FROM accounts WHERE id = ?').run(id)
    return { accounts: accountResult.changes, files, tasks, logs, shares, transfers, searchCache, searchHistory }
  })
  return txn()
}
