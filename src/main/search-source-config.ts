import type { DbCrawlerSource, DbKkSource, DbTgChannel } from './db'
import type { CrawlerSourceConfig } from './crawler-engine'
import type { KkSearchConfig } from './kk-crawler'
import type { TgChannelConfig } from './tg-crawler'

/** 将数据库TG频道配置转换为爬虫配置 */
export function dbTgChannelToConfig(channel: DbTgChannel): TgChannelConfig {
  return {
    name: channel.name,
    channel: channel.channel,
    platform: channel.platform,
    maxCount: channel.max_count,
    weight: channel.weight,
    status: channel.status,
  }
}

/** 将数据库爬虫源配置转换为爬虫配置 */
export function dbCrawlerSourceToConfig(source: DbCrawlerSource): CrawlerSourceConfig {
  return {
    name: source.name,
    url: source.url,
    platform: source.platform,
    maxCount: source.max_count,
    weight: source.weight,
    status: source.status,
    htmlItem: source.html_item,
    htmlTitle: source.html_title,
    htmlUrl: source.html_url,
    htmlUrl2: source.html_url2,
    htmlType: source.html_type,
  }
}

/** 将数据库KK源配置转换为KK搜索配置 */
export function dbKkSourceToConfig(source: DbKkSource): KkSearchConfig {
  return {
    name: source.name,
    platform: source.platform,
    apiType: source.api_type,
    maxCount: source.max_count,
    weight: source.weight,
    status: source.status,
  }
}
