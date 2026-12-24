import type Database from 'better-sqlite3'

export interface DbShareLink {
  id: string
  account_id: string
  platform: string
  share_url: string
  password: string | null
  title: string | null
  file_ids: string
  expired_at: number | null
  status: string
  created_at: number
  updated_at: number
}

export interface DbTransferRecord {
  id: string
  account_id: string
  platform: string
  source_url: string
  password: string | null
  target_dir_id: string | null
  target_path: string | null
  saved_count: number
  status: string
  error_message: string | null
  created_at: number
  updated_at: number
  finished_at: number | null
}

export function createShareTransferStore(getDb: () => Database.Database) {
  function insertShareLink(link: DbShareLink): void {
    const stmt = getDb().prepare(`
      INSERT INTO share_links (id, account_id, platform, share_url, password, title, file_ids, expired_at, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    stmt.run(
      link.id,
      link.account_id,
      link.platform,
      link.share_url,
      link.password,
      link.title,
      link.file_ids,
      link.expired_at,
      link.status,
      link.created_at,
      link.updated_at,
    )
  }

  function listShareLinks(filters?: { accountId?: string; platform?: string; status?: string; keyword?: string }): DbShareLink[] {
    const timestamp = Date.now()
    getDb().prepare(`
      UPDATE share_links
      SET status = 'expired', updated_at = ?
      WHERE status = 'active' AND expired_at IS NOT NULL AND expired_at <= ?
    `).run(timestamp, timestamp)

    let sql = 'SELECT sl.*, a.nickname as account_nickname FROM share_links sl LEFT JOIN accounts a ON sl.account_id = a.id WHERE 1=1'
    const params: unknown[] = []

    if (filters?.accountId) {
      sql += ' AND sl.account_id = ?'
      params.push(filters.accountId)
    }
    if (filters?.platform) {
      sql += ' AND sl.platform = ?'
      params.push(filters.platform)
    }
    if (filters?.status) {
      sql += ' AND sl.status = ?'
      params.push(filters.status)
    }
    if (filters?.keyword) {
      sql += ' AND (sl.title LIKE ? OR sl.share_url LIKE ?)'
      const kw = `%${filters.keyword}%`
      params.push(kw, kw)
    }

    sql += ' ORDER BY sl.created_at DESC'
    return getDb().prepare(sql).all(...params) as (DbShareLink & { account_nickname?: string })[]
  }

  function deleteShareLink(id: string): void {
    getDb().prepare('DELETE FROM share_links WHERE id = ?').run(id)
  }

  function insertTransferRecord(record: DbTransferRecord): void {
    const stmt = getDb().prepare(`
      INSERT INTO transfer_records (id, account_id, platform, source_url, password, target_dir_id, target_path, saved_count, status, error_message, created_at, updated_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    stmt.run(
      record.id,
      record.account_id,
      record.platform,
      record.source_url,
      record.password,
      record.target_dir_id,
      record.target_path,
      record.saved_count,
      record.status,
      record.error_message,
      record.created_at,
      record.updated_at,
      record.finished_at,
    )
  }

  function listTransferRecords(filters?: { accountId?: string; platform?: string; status?: string; keyword?: string }): DbTransferRecord[] {
    let sql = 'SELECT tr.*, a.nickname as account_nickname FROM transfer_records tr LEFT JOIN accounts a ON tr.account_id = a.id WHERE 1=1'
    const params: unknown[] = []

    if (filters?.accountId) {
      sql += ' AND tr.account_id = ?'
      params.push(filters.accountId)
    }
    if (filters?.platform) {
      sql += ' AND tr.platform = ?'
      params.push(filters.platform)
    }
    if (filters?.status) {
      sql += ' AND tr.status = ?'
      params.push(filters.status)
    }
    if (filters?.keyword) {
      sql += ' AND (tr.source_url LIKE ? OR tr.target_path LIKE ? OR tr.error_message LIKE ?)'
      const kw = `%${filters.keyword}%`
      params.push(kw, kw, kw)
    }

    sql += ' ORDER BY tr.created_at DESC'
    return getDb().prepare(sql).all(...params) as (DbTransferRecord & { account_nickname?: string })[]
  }

  function deleteTransferRecord(id: string): void {
    getDb().prepare('DELETE FROM transfer_records WHERE id = ?').run(id)
  }

  function updateTransferRecordStatus(id: string, status: string): void {
    getDb().prepare('UPDATE transfer_records SET status = ?, updated_at = ? WHERE id = ?').run(status, Date.now(), id)
  }

  function markTransferRecordSuccess(id: string, savedCount: number): void {
    const now = Date.now()
    getDb().prepare('UPDATE transfer_records SET status = ?, saved_count = ?, updated_at = ?, finished_at = ? WHERE id = ?')
      .run('success', savedCount, now, now, id)
  }

  function markTransferRecordFailed(id: string, errorMessage: string): void {
    const now = Date.now()
    getDb().prepare('UPDATE transfer_records SET status = ?, error_message = ?, updated_at = ?, finished_at = ? WHERE id = ?')
      .run('failed', errorMessage, now, now, id)
  }

  /**
   * Delete an account and all related data (files_cache, tasks, logs).
   * Returns counts of deleted rows per table.
   */
  function deleteShareLinksByAccount(accountId: string): number {
    const result = getDb().prepare('DELETE FROM share_links WHERE account_id = ?').run(accountId)
    return result.changes
  }

  function deleteTransferRecordsByAccount(accountId: string): number {
    const result = getDb().prepare('DELETE FROM transfer_records WHERE account_id = ?').run(accountId)
    return result.changes
  }

  function getShareLinkById(id: string): DbShareLink | undefined {
    return getDb().prepare('SELECT * FROM share_links WHERE id = ?').get(id) as DbShareLink | undefined
  }

  function updateShareLinkStatus(id: string, status: string): void {
    getDb().prepare('UPDATE share_links SET status = ?, updated_at = ? WHERE id = ?').run(status, Date.now(), id)
  }

  return {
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
  }
}
