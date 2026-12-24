import type Database from 'better-sqlite3'
import log from 'electron-log'

export function createSearchSourceSeeds(getDb: () => Database.Database) {
  /** 预置常用搜索源 */
  function seedDefaultSearchSources(): void {
    const count = (getDb().prepare('SELECT COUNT(*) as cnt FROM search_sources').get() as { cnt: number }).cnt
    if (count > 0) return // 已有数据，不重复插入

    const ts = Date.now()
    const defaults = [
      // ── 迅雷网盘资源站（影视娱乐类） ──
      {
        id: 'preset_xunjiso',
        name: '迅极搜',
        type: 'api',
        platform: 'xunlei',
        url: 'https://www.xunjiso.com',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 100,
      },
      {
        id: 'preset_yunso',
        name: '云搜',
        type: 'api',
        platform: 'xunlei',
        url: 'https://www.yunso.net',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 95,
      },
      {
        id: 'preset_iizhi',
        name: '毕方铺',
        type: 'api',
        platform: 'quark',
        url: 'https://www.iizhi.cn',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 85,
      },

      // ── 百度网盘资源站（学习教育类） ──
      {
        id: 'preset_xinjuc',
        name: '新剧资源',
        type: 'api',
        platform: 'baidu',
        url: 'https://www.xinjuc.com',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 80,
      },
      {
        id: 'preset_qupanshe',
        name: '趣盘社',
        type: 'api',
        platform: 'baidu',
        url: 'https://www.qupanshe.com',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 75,
      },
      {
        id: 'preset_xuebapan',
        name: '学霸盘',
        type: 'api',
        platform: 'baidu',
        url: 'https://www.xuebapan.com',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 70,
      },

      // ── 夸克网盘资源站 ──
      {
        id: 'preset_kuafuzys',
        name: '夸父资源',
        type: 'api',
        platform: 'quark',
        url: 'https://www.kuafuzys.com',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 78,
      },
      {
        id: 'preset_funletu',
        name: '趣盘搜',
        type: 'api',
        platform: 'quark',
        url: 'https://pan.funletu.com',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 76,
      },

      // ── 通用资源站（全平台） ──
      {
        id: 'preset_qkpanso',
        name: '夸克盘搜',
        type: 'api',
        platform: 'quark',
        url: 'https://www.qkpanso.com',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 65,
      },
      {
        id: 'preset_fastsoso',
        name: '快搜搜',
        type: 'api',
        platform: 'quark',
        url: 'https://www.fastsoso.cc',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 63,
      },
      {
        id: 'preset_xibuluo',
        name: '西部落',
        type: 'api',
        platform: 'quark',
        url: 'https://www.xibuluo.com',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 55,
      },
      {
        id: 'preset_buyutu',
        name: '捕娱兔',
        type: 'api',
        platform: 'quark',
        url: 'https://www.buyutu.com',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 53,
      },
      {
        id: 'preset_kkxz',
        name: '快快下载',
        type: 'api',
        platform: 'quark',
        url: 'https://www.kkxz.vip',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 50,
      },
      {
        id: 'preset_xiongdipan',
        name: '兄弟盘',
        type: 'api',
        platform: 'baidu',
        url: 'https://www.xiongdipan.com',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 48,
      },
      {
        id: 'preset_yunpanziyuan',
        name: '云盘资源网',
        type: 'api',
        platform: 'quark',
        url: 'https://www.yunpanziyuan.xyz',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 45,
      },

      // ── PanSearch 备用 ──
      {
        id: 'preset_pansearch_quark',
        name: 'PanSearch 夸克',
        type: 'api',
        platform: 'quark',
        url: 'https://www.pansearch.me',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 40,
      },
      {
        id: 'preset_pansearch_baidu',
        name: 'PanSearch 百度',
        type: 'api',
        platform: 'baidu',
        url: 'https://www.pansearch.me',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 38,
      },
      {
        id: 'preset_pansearch_uc',
        name: 'PanSearch UC',
        type: 'api',
        platform: 'uc',
        url: 'https://www.pansearch.me',
        method: 'GET',
        field_map: JSON.stringify({ list_path: 'data', fields: { title: 'title', url: 'url' } }),
        weight: 36,
      },
      // ── 更多资源站 ──
      {
        id: 'preset_upyunso',
        name: 'UP云搜',
        type: 'browser',
        platform: 'quark',
        url: 'https://www.upyunso.com',
        method: 'GET',
        weight: 72,
      },
      {
        id: 'preset_yiso',
        name: '易搜',
        type: 'browser',
        platform: 'quark',
        url: 'https://yiso.fun',
        method: 'GET',
        weight: 70,
      },
      {
        id: 'preset_niceban',
        name: '好搜',
        type: 'browser',
        platform: 'quark',
        url: 'https://www.niceban.com',
        method: 'GET',
        weight: 68,
      },
      {
        id: 'preset_pansearch_me',
        name: '盘搜索',
        type: 'browser',
        platform: 'quark',
        url: 'https://pansearch.me',
        method: 'GET',
        weight: 66,
      },
      {
        id: 'preset_hunhepan',
        name: '混合盘',
        type: 'browser',
        platform: 'quark',
        url: 'https://www.hunhepan.com',
        method: 'GET',
        weight: 64,
      },
      {
        id: 'preset_soupan',
        name: '搜盘',
        type: 'browser',
        platform: 'baidu',
        url: 'https://www.soupan.info',
        method: 'GET',
        weight: 62,
      },
      {
        id: 'preset_duoduo',
        name: '多多搜索',
        type: 'browser',
        platform: 'baidu',
        url: 'https://www.duoduozy.com',
        method: 'GET',
        weight: 60,
      },
    ]

    const stmt = getDb().prepare(`
      INSERT OR IGNORE INTO search_sources (id, name, type, platform, url, method, params, headers, field_map, html_selectors, max_count, weight, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `)

    const insertMany = getDb().transaction(() => {
      for (const s of defaults) {
        stmt.run(s.id, s.name, s.type, s.platform, s.url, s.method, null, null, s.field_map, null, 20, s.weight, ts, ts)
      }
    })
    insertMany()
    log.info('Seeded default search sources')
  }

  /**
   * 用户确认过的内置资源目录。
   * 这些站点以浏览器入口为主，不伪装成稳定 JSON API；资源搜索页负责分组、风险提示和安全打开。
   */
  function seedCuratedSearchSources(): void {
    const ts = Date.now()
    const defaults = [
      {
        id: 'builtin_xuebapan', name: '学霸盘', type: 'browser', platform: 'baidu',
        url: 'https://www.xuebapan.com/', category: '网盘搜索', riskLevel: 'medium', weight: 100,
        capabilities: ['学习资料', '课程', '考试', '电子书', '百度网盘'],
      },
      {
        id: 'builtin_qkpanso', name: '夸克盘搜', type: 'browser', platform: 'quark',
        url: 'https://qkpanso.com/', category: '网盘搜索', riskLevel: 'medium', weight: 95,
        capabilities: ['夸克网盘', '影视', '动漫', '课程', '电子书'],
      },
      {
        id: 'builtin_ruancang', name: '软仓', type: 'browser', platform: 'all',
        url: 'https://www.ruancang.net/', category: '软件与技术资源', riskLevel: 'high', weight: 80,
        capabilities: ['办公软件', 'Adobe', 'CAD', '三维建模', '设计工程'],
      },
      {
        id: 'builtin_yxzhi', name: '鸭先知', type: 'browser', platform: 'all',
        url: 'https://www.yxzhi.com/', category: '软件与技术资源', riskLevel: 'medium', weight: 78,
        capabilities: ['软件教程', '脚本插件', '效率工具', '技术分享'],
      },
      {
        id: 'builtin_fireoa', name: 'Fireoa Tools', type: 'browser', platform: 'all',
        url: 'https://fireoa.com/zh-cn', category: '在线工具', riskLevel: 'low', weight: 75,
        capabilities: ['开发工具', '隐私安全', '文档PDF', '图像音视频', '本地处理'],
      },
      {
        id: 'builtin_weidus', name: '维度导航', type: 'browser', platform: 'all',
        url: 'https://www.weidus.com/?ref=kuaf', category: '综合导航', riskLevel: 'medium', weight: 70,
        capabilities: ['网盘入口', 'AI工具', '影音', '资源分享', '在线工具'],
      },
    ]

    const stmt = getDb().prepare(`
      INSERT INTO search_sources (
        id, name, type, platform, url, method, params, headers, field_map, html_selectors,
        max_count, weight, status, category, risk_level, capabilities, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'GET', NULL, NULL, NULL, NULL, 20, ?, 1, ?, ?, ?, ?, ?)
    `)
    const insertMany = getDb().transaction(() => {
      for (const source of defaults) {
        stmt.run(
          source.id, source.name, source.type, source.platform, source.url, source.weight,
          source.category, source.riskLevel, JSON.stringify(source.capabilities), ts, ts,
        )
      }
    })
    insertMany()
    log.info(`Seeded ${defaults.length} curated built-in resource sources`)
  }

  /** 预置默认TG频道 */
  function seedDefaultTgChannels(): void {
    const count = (getDb().prepare('SELECT COUNT(*) as cnt FROM tg_channels').get() as { cnt: number }).cnt
    if (count > 0) return // 已有数据，不重复插入

    const ts = Date.now()
    const defaults = [
      { id: 'tg_quark_share', name: '夸克资源分享', channel: 'quark_share', platform: 'quark', max_count: 20, weight: 100 },
      { id: 'tg_quark_resources', name: '夸克网盘资源', channel: 'quark_resources', platform: 'quark', max_count: 20, weight: 90 },
      { id: 'tg_baidu_share', name: '百度资源分享', channel: 'baidu_share', platform: 'baidu', max_count: 20, weight: 100 },
      { id: 'tg_baidu_resources', name: '百度网盘资源', channel: 'baidu_resources', platform: 'baidu', max_count: 20, weight: 90 },
      { id: 'tg_uc_share', name: 'UC资源分享', channel: 'uc_share', platform: 'uc', max_count: 20, weight: 100 },
      { id: 'tg_xunlei_share', name: '迅雷资源分享', channel: 'xunlei_share', platform: 'xunlei', max_count: 20, weight: 100 },
      { id: 'tg_pan_resources', name: '网盘资源合集', channel: 'pan_resources', platform: 'quark', max_count: 20, weight: 80 },
      { id: 'tg_movie_share', name: '影视资源分享', channel: 'movie_share', platform: 'quark', max_count: 20, weight: 70 },
    ]

    const stmt = getDb().prepare(`
      INSERT OR IGNORE INTO tg_channels (id, name, channel, platform, max_count, weight, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `)

    const insertMany = getDb().transaction(() => {
      for (const ch of defaults) {
        stmt.run(ch.id, ch.name, ch.channel, ch.platform, ch.max_count, ch.weight, ts, ts)
      }
    })
    insertMany()
    log.info('Seeded default TG channels')
  }

  /** 预置默认KK搜索源 */
  function seedDefaultKkSources(): void {
    const count = (getDb().prepare('SELECT COUNT(*) as cnt FROM kk_sources').get() as { cnt: number }).cnt
    if (count > 0) return // 已有数据，不重复插入

    const ts = Date.now()
    const defaults = [
      { id: 'kk_quark_all', name: 'KK夸克全部', platform: 'quark', api_type: 0, max_count: 20, weight: 100 },
      { id: 'kk_quark_juzi', name: 'KK夸克句子', platform: 'quark', api_type: 1, max_count: 20, weight: 90 },
      { id: 'kk_quark_search', name: 'KK夸克搜索', platform: 'quark', api_type: 2, max_count: 20, weight: 80 },
      { id: 'kk_baidu_all', name: 'KK百度全部', platform: 'baidu', api_type: 0, max_count: 20, weight: 100 },
      { id: 'kk_baidu_juzi', name: 'KK百度句子', platform: 'baidu', api_type: 1, max_count: 20, weight: 90 },
      { id: 'kk_baidu_search', name: 'KK百度搜索', platform: 'baidu', api_type: 2, max_count: 20, weight: 80 },
    ]

    const stmt = getDb().prepare(`
      INSERT OR IGNORE INTO kk_sources (id, name, platform, api_type, max_count, weight, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `)

    const insertMany = getDb().transaction(() => {
      for (const s of defaults) {
        stmt.run(s.id, s.name, s.platform, s.api_type, s.max_count, s.weight, ts, ts)
      }
    })
    insertMany()
    log.info('Seeded default KK sources')
  }

  /** 预置默认网页爬虫源 */
  function seedDefaultCrawlerSources(): void {
    const count = (getDb().prepare('SELECT COUNT(*) as cnt FROM crawler_sources').get() as { cnt: number }).cnt
    if (count > 0) return // 已有数据，不重复插入

    const ts = Date.now()
    const defaults = [
      // 磁力资源站
      {
        id: 'crawler_cilibao',
        name: '磁力宝',
        url: 'https://www.cilibao.me/search/{keyword}',
        platform: 'all',
        max_count: 20,
        weight: 90,
        html_item: 'div+search-item',
        html_title: 'a+title',
        html_url: 'a+',
        html_url2: 'div+info',
        html_type: 0,
      },
      // 资源搜索站
      {
        id: 'crawler_upyunso',
        name: 'UP云搜',
        url: 'https://www.upyunso.com/search?keyword={keyword}',
        platform: 'quark',
        max_count: 20,
        weight: 85,
        html_item: 'div+search-result',
        html_title: 'a+title',
        html_url: 'a+link',
        html_url2: 'div+desc',
        html_type: 0,
      },
      // 夸克资源站
      {
        id: 'crawler_quarkso',
        name: '夸克搜',
        url: 'https://www.quarkso.com/search?keyword={keyword}',
        platform: 'quark',
        max_count: 20,
        weight: 80,
        html_item: 'div+result-item',
        html_title: 'a+title',
        html_url: 'a+',
        html_url2: 'div+meta',
        html_type: 0,
      },
      // 百度网盘资源站
      {
        id: 'crawler_baiduso',
        name: '百度搜',
        url: 'https://www.baiduso.com/search?keyword={keyword}',
        platform: 'baidu',
        max_count: 20,
        weight: 75,
        html_item: 'div+search-item',
        html_title: 'a+title',
        html_url: 'a+',
        html_url2: 'div+info',
        html_type: 0,
      },
    ]

    const stmt = getDb().prepare(`
      INSERT OR IGNORE INTO crawler_sources (id, name, url, platform, max_count, weight, status, html_item, html_title, html_url, html_url2, html_type, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
    `)

    const insertMany = getDb().transaction(() => {
      for (const s of defaults) {
        stmt.run(s.id, s.name, s.url, s.platform, s.max_count, s.weight, s.html_item, s.html_title, s.html_url, s.html_url2, s.html_type, ts, ts)
      }
    })
    insertMany()
    log.info('Seeded default crawler sources')
  }

  return {
    seedDefaultSearchSources,
    seedCuratedSearchSources,
    seedDefaultTgChannels,
    seedDefaultKkSources,
    seedDefaultCrawlerSources,
  }
}
