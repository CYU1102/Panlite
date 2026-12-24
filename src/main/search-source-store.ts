import type Database from 'better-sqlite3'

export interface DbSearchSource {
  id: string
  name: string
  type: string
  platform: string
  url: string
  method: string
  params: string | null
  headers: string | null
  field_map: string | null
  html_selectors: string | null
  max_count: number
  weight: number
  status: number
  category?: string
  risk_level?: string
  capabilities?: string
  created_at: number
  updated_at: number
}

export interface DbTgChannel {
  id: string
  name: string
  channel: string
  platform: string
  max_count: number
  weight: number
  status: number
  created_at: number
  updated_at: number
}

export interface DbCrawlerSource {
  id: string
  name: string
  url: string
  platform: string
  max_count: number
  weight: number
  status: number

  // 与xinyue-search的html_item, html_title, html_url, html_url2对应
  // 格式: "tag+class" (如 "div+resource-item" 或 "h3+title")
  html_item: string
  html_title: string
  html_url: string
  html_url2: string

  // 与xinyue-search的html_type对应
  // 0: 从列表页直接提取链接
  // 1: 需要进入详情页提取链接
  html_type: number

  created_at: number
  updated_at: number
}

export interface DbKkSource {
  id: string
  name: string
  platform: string
  api_type: number
  max_count: number
  weight: number
  status: number
  created_at: number
  updated_at: number
}

export function createSearchSourceStore(getDb: () => Database.Database) {
  function getAllSearchSources(): DbSearchSource[] {
    return getDb().prepare('SELECT * FROM search_sources ORDER BY weight DESC, name ASC').all() as DbSearchSource[]
  }

  function getActiveSearchSources(platform?: string): DbSearchSource[] {
    if (platform) {
      return getDb().prepare('SELECT * FROM search_sources WHERE status = 1 AND (platform = ? OR platform = ?) ORDER BY weight DESC')
        .all(platform, 'all') as DbSearchSource[]
    }
    return getDb().prepare('SELECT * FROM search_sources WHERE status = 1 ORDER BY weight DESC').all() as DbSearchSource[]
  }

  function insertSearchSource(source: DbSearchSource): void {
    getDb().prepare(`
      INSERT INTO search_sources (id, name, type, platform, url, method, params, headers, field_map, html_selectors, max_count, weight, status, category, risk_level, capabilities, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      source.id, source.name, source.type, source.platform, source.url,
      source.method, source.params, source.headers, source.field_map,
      source.html_selectors, source.max_count, source.weight, source.status,
      source.category || '网盘搜索', source.risk_level || 'medium', source.capabilities || '[]',
      source.created_at, source.updated_at,
    )
  }

  function updateSearchSource(source: DbSearchSource): void {
    getDb().prepare(`
      UPDATE search_sources SET name=?, type=?, platform=?, url=?, method=?, params=?, headers=?, field_map=?, html_selectors=?, max_count=?, weight=?, status=?, category=?, risk_level=?, capabilities=?, updated_at=?
      WHERE id=?
    `).run(
      source.name, source.type, source.platform, source.url,
      source.method, source.params, source.headers, source.field_map,
      source.html_selectors, source.max_count, source.weight, source.status,
      source.category || '网盘搜索', source.risk_level || 'medium', source.capabilities || '[]',
      source.updated_at, source.id,
    )
  }

  function deleteSearchSource(id: string): void {
    getDb().prepare('DELETE FROM search_sources WHERE id = ?').run(id)
  }

  function getAllTgChannels(): DbTgChannel[] {
    return getDb().prepare('SELECT * FROM tg_channels ORDER BY weight DESC, name ASC').all() as DbTgChannel[]
  }

  function getActiveTgChannels(platform?: string): DbTgChannel[] {
    if (platform) {
      return getDb().prepare('SELECT * FROM tg_channels WHERE status = 1 AND platform = ? ORDER BY weight DESC')
        .all(platform) as DbTgChannel[]
    }
    return getDb().prepare('SELECT * FROM tg_channels WHERE status = 1 ORDER BY weight DESC').all() as DbTgChannel[]
  }

  function insertTgChannel(channel: DbTgChannel): void {
    getDb().prepare(`
      INSERT INTO tg_channels (id, name, channel, platform, max_count, weight, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      channel.id, channel.name, channel.channel, channel.platform,
      channel.max_count, channel.weight, channel.status,
      channel.created_at, channel.updated_at,
    )
  }

  function updateTgChannel(channel: DbTgChannel): void {
    getDb().prepare(`
      UPDATE tg_channels SET name=?, channel=?, platform=?, max_count=?, weight=?, status=?, updated_at=?
      WHERE id=?
    `).run(
      channel.name, channel.channel, channel.platform,
      channel.max_count, channel.weight, channel.status,
      channel.updated_at, channel.id,
    )
  }

  function deleteTgChannel(id: string): void {
    getDb().prepare('DELETE FROM tg_channels WHERE id = ?').run(id)
  }

  function getAllCrawlerSources(): DbCrawlerSource[] {
    return getDb().prepare('SELECT * FROM crawler_sources ORDER BY weight DESC, name ASC').all() as DbCrawlerSource[]
  }

  function getActiveCrawlerSources(platform?: string): DbCrawlerSource[] {
    if (platform) {
      return getDb().prepare('SELECT * FROM crawler_sources WHERE status = 1 AND platform = ? ORDER BY weight DESC')
        .all(platform) as DbCrawlerSource[]
    }
    return getDb().prepare('SELECT * FROM crawler_sources WHERE status = 1 ORDER BY weight DESC').all() as DbCrawlerSource[]
  }

  function insertCrawlerSource(source: DbCrawlerSource): void {
    getDb().prepare(`
      INSERT INTO crawler_sources (
        id, name, url, platform, max_count, weight, status,
        html_item, html_title, html_url, html_url2, html_type,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      source.id, source.name, source.url, source.platform,
      source.max_count, source.weight, source.status,
      source.html_item, source.html_title, source.html_url, source.html_url2,
      source.html_type,
      source.created_at, source.updated_at,
    )
  }

  function updateCrawlerSource(source: DbCrawlerSource): void {
    getDb().prepare(`
      UPDATE crawler_sources SET
        name=?, url=?, platform=?, max_count=?, weight=?, status=?,
        html_item=?, html_title=?, html_url=?, html_url2=?, html_type=?,
        updated_at=?
      WHERE id=?
    `).run(
      source.name, source.url, source.platform,
      source.max_count, source.weight, source.status,
      source.html_item, source.html_title, source.html_url, source.html_url2,
      source.html_type,
      source.updated_at, source.id,
    )
  }

  function deleteCrawlerSource(id: string): void {
    getDb().prepare('DELETE FROM crawler_sources WHERE id = ?').run(id)
  }

  function getAllKkSources(): DbKkSource[] {
    return getDb().prepare('SELECT * FROM kk_sources ORDER BY weight DESC, name ASC').all() as DbKkSource[]
  }

  function getActiveKkSources(platform?: string): DbKkSource[] {
    if (platform) {
      return getDb().prepare('SELECT * FROM kk_sources WHERE status = 1 AND platform = ? ORDER BY weight DESC')
        .all(platform) as DbKkSource[]
    }
    return getDb().prepare('SELECT * FROM kk_sources WHERE status = 1 ORDER BY weight DESC').all() as DbKkSource[]
  }

  function insertKkSource(source: DbKkSource): void {
    getDb().prepare(`
      INSERT INTO kk_sources (id, name, platform, api_type, max_count, weight, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      source.id, source.name, source.platform, source.api_type,
      source.max_count, source.weight, source.status,
      source.created_at, source.updated_at,
    )
  }

  function updateKkSource(source: DbKkSource): void {
    getDb().prepare(`
      UPDATE kk_sources SET name=?, platform=?, api_type=?, max_count=?, weight=?, status=?, updated_at=?
      WHERE id=?
    `).run(
      source.name, source.platform, source.api_type,
      source.max_count, source.weight, source.status,
      source.updated_at, source.id,
    )
  }

  function deleteKkSource(id: string): void {
    getDb().prepare('DELETE FROM kk_sources WHERE id = ?').run(id)
  }

  return {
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
  }
}
