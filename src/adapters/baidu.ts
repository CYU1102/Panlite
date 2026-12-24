import { writeDownloadResponse } from './download-response'
import { net, session, BrowserWindow } from 'electron'
import type { DriveAdapter, DriveDownloadSource } from './base'
import type { DriveAccount, FileItem, FileListResult, ShareInfo, ShareOptions, ShareDetail, ShareTaskPayload, TransferLinkInput, TransferResult, UploadOptions, UploadResult, DownloadOptions, DownloadResult } from '../shared/types'
import { sleep } from '../shared/utils'
import log from 'electron-log'
import { resolvePathInside, sanitizeFileName } from '../main/file-transfer'
import { getRequestSettings } from '../main/request-settings'
import { getSetCookieHeaders, mergeSetCookieHeaders } from '../main/baidu-cookie'
import { normalizeMembership } from '../shared/membership'

const BAIDU_API = 'https://pan.baidu.com/rest/2.0/xpan'
const BAIDU_BASE = 'https://pan.baidu.com'
const BAIDU_OAUTH_TOKEN = 'https://openapi.baidu.com/oauth/2.0/token'
// 参照 BaiduPanFilesTransfers constants.py 使用的 User-Agent
const BAIDU_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const BAIDU_REQUEST_TIMEOUT_MS = 30_000

let _clientId = process.env.BAIDU_CLIENT_ID || ''
let _clientSecret = process.env.BAIDU_CLIENT_SECRET || ''
let _redirectUri = process.env.BAIDU_REDIRECT_URI || 'oob'

export function setBaiduCredentials(clientId: string, clientSecret: string, redirectUri?: string) {
  _clientId = clientId.trim()
  _clientSecret = clientSecret.trim()
  const normalizedRedirect = redirectUri?.trim()
  // 早期版本错误地把二维码页面本身当成 redirect_uri。百度网盘的
  // 桌面/电视授权流程使用 oob，并在授权完成后直接展示授权码。
  _redirectUri = !normalizedRedirect || normalizedRedirect === 'https://openapi.baidu.com/qrcode/1'
    ? 'oob'
    : normalizedRedirect
}

function ensureBaiduCredentials(): void {
  if (!_clientId || !_clientSecret) {
    throw new Error('尚未配置百度 OAuth Client ID 和 Client Secret，请先前往“设置 → 百度网盘 API 配置”填写并保存。')
  }
}

// ── 百度错误码映射 ──

const BAIDU_ERROR_CODES: Record<number, string> = {
  [-1]: '链接错误，链接失效或缺少提取码',
  [-4]: '转存失败，无效登录。请退出账号在其他地方的登录',
  [-6]: '转存失败，请用浏览器无痕模式获取 Cookie 后再试',
  [-7]: '转存失败，转存文件夹名有非法字符',
  [-8]: '转存失败，目录中已有同名文件或文件夹存在',
  [-9]: '链接错误，提取码错误',
  [-10]: '转存失败，容量不足',
  [-12]: '链接错误，提取码错误',
  [-62]: '转存失败，链接访问次数过多，请稍后再试',
  [0]: '转存成功',
  [2]: '转存失败，目标目录不存在',
  [4]: '转存失败，目录中存在同名文件',
  [12]: '转存失败，转存文件数超过限制',
  [20]: '转存失败，容量不足',
  [105]: '链接错误，所访问的页面不存在',
  [404]: '转存失败，秒传无效',
  [9019]: '需要 OAuth 授权验证（当前 Cookie 账号不支持官方上传/下载，请在账号管理添加百度 OAuth 授权）',
}

function getBaiduErrorMessage(errno: number, action: string): string {
  const msg = BAIDU_ERROR_CODES[errno] || `未知错误 (errno=${errno})`
  return `${action}失败: ${msg}`
}

// ── 接口定义 ──

interface BaiduUserInfo { uk: string; baidu_name: string; netdisk_name: string; avatar_url: string; vip_type: number }
interface BaiduFileItem { fs_id: number; path: string; server_filename: string; isdir: number; size: number; local_ctime: number; local_mtime: number; server_ctime: number; server_mtime: number; category: number }
interface BaiduFileListData { list: BaiduFileItem[]; has_more: number; errno?: number }
interface BaiduSearchData { list: BaiduFileItem[]; has_more?: number; errno?: number }

function hasMoreBaiduFiles(items: BaiduFileItem[], pageSize: number, hasMore?: number | boolean): boolean {
  return hasMore === undefined ? items.length >= pageSize : Boolean(hasMore)
}
interface BaiduCreateData { fs_id: number; path: string; isdir: number; create_time: number }
interface BaiduFileOperateData { errno: number; errmsg?: string; info?: { path: string; newname?: string; errno?: number }[] }
interface BaiduFileMeta { dlink?: string; filename?: string; size?: number; fs_id?: number; errno?: number; errmsg?: string }
interface BaiduFileMetaResponse { list?: BaiduFileMeta[]; errno?: number; errmsg?: string; error_code?: number; error_msg?: string }

function checkBaiduFileOperation(result: BaiduFileOperateData, action: string): void {
  if (result.errno !== 0) throw new Error(`Baidu ${action} failed (errno=${result.errno}): ${result.errmsg || ''}`)
  const failed = result.info?.find(item => item.errno !== undefined && item.errno !== 0)
  if (failed) throw new Error(`Baidu ${action} failed (errno=${failed.errno}): ${failed.path}`)
}

// ── 链接标准化 ──

function normalizeBaiduLink(raw: string): string {
  let normalized = raw
  normalized = normalized.replace(/share\/init\?surl=/, 's/1')
  normalized = normalized.replace(/[?&]pwd=/g, ' ')
  normalized = normalized.replace(/提取码[：:]\s*/g, ' ')
  normalized = normalized.replace(/^.*?(https?:\/\/)/, 'https://')
  normalized = normalized.replace(/^http:\/\//, 'https://')
  normalized = normalized.replace(/\s+/g, ' ').trim()
  return normalized
}

function parseUrlAndCode(normalized: string): { url: string; password: string } {
  const parts = normalized.split(' ')
  const url = parts[0] || ''
  let password = (parts[1] || '').trim()
  if (password && !/^[a-zA-Z0-9]{4}$/.test(password)) {
    password = ''
  }
  return { url, password }
}

// ── HTML 解析 ──

const SHARE_ID_REGEX = /"shareid":(\d+?),"/
const USER_ID_REGEX = /"share_uk":"(\d+?)","/
const FS_ID_REGEX = /"fs_id":(\d+?),"/g
const SERVER_FILENAME_REGEX = /"server_filename":"(.+?)","/g
const ISDIR_REGEX = /"isdir":(\d+?),"/g

interface ParsedSharePage {
  shareid: string
  shareUk: string
  fsIds: string[]
  filenames: string[]
  isDirs: string[]
}

function parseSharePageHtml(html: string): ParsedSharePage | null {
  const shareidMatch = SHARE_ID_REGEX.exec(html)
  const userMatch = USER_ID_REGEX.exec(html)
  if (!shareidMatch || !userMatch) return null

  const fsIds: string[] = []
  const filenames: string[] = []
  const isDirs: string[] = []

  let match: RegExpExecArray | null
  while ((match = FS_ID_REGEX.exec(html)) !== null) fsIds.push(match[1])
  while ((match = SERVER_FILENAME_REGEX.exec(html)) !== null) filenames.push(match[1])
  while ((match = ISDIR_REGEX.exec(html)) !== null) isDirs.push(match[1])

  if (fsIds.length === 0) return null

  return {
    shareid: shareidMatch[1],
    shareUk: userMatch[1],
    fsIds,
    filenames: [...new Set(filenames)],
    isDirs,
  }
}

// ── Cookie 管理 ──

function generateRandomPwd(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let result = ''
  for (let i = 0; i < 4; i++) result += chars.charAt(Math.floor(Math.random() * chars.length))
  return result
}


// ── 网络请求层 ──

const BAIDU_SESSION = 'persist:baidu'

async function injectBaiduCookies(cookieStr: string): Promise<void> {
  const ses = session.fromPartition(BAIDU_SESSION)
  const pairs = cookieStr.split(';').map((p) => p.trim()).filter(Boolean)
  // 设置 cookie 1 年后过期（参照 BaiduPanFilesTransfers 长期保存 cookie）
  const longExpires = Date.now() + 365 * 24 * 60 * 60 * 1000
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=')
    if (eqIdx < 1) continue
    const name = pair.substring(0, eqIdx).trim()
    const value = pair.substring(eqIdx + 1).trim()
    if (!name) continue
    try {
      await ses.cookies.set({
        url: 'https://pan.baidu.com',
        name, value,
        domain: '.baidu.com',
        path: '/',
        secure: true,
        expirationDate: longExpires,
      })
    } catch { /* ignore */ }
  }
}

/**
 * 通过内置浏览器转存百度网盘分享文件
 * 完全模拟真实浏览器操作，解决 Electron HTTP 客户端 POST 请求兼容性问题
 */
async function baiduTransferViaBrowser(
  cookies: string,
  shareUrl: string,
  password: string | undefined,
  targetDirId: string,
  selectedFileIds?: string[],
): Promise<{ success: boolean; savedCount: number; savedFilePaths: string[]; error?: string }> {
  // 注入 cookie 到 session
  await injectBaiduCookies(cookies)

  return new Promise((resolve) => {
    let resolved = false

    const win = new BrowserWindow({
      width: 800,
      height: 600,
      show: true,
      title: '百度网盘转存中...',
      webPreferences: {
        partition: BAIDU_SESSION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    // 设置 User-Agent
    const ses = session.fromPartition(BAIDU_SESSION)
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      details.requestHeaders['User-Agent'] = BAIDU_UA
      callback({ requestHeaders: details.requestHeaders })
    })

    // 监听转存 API 响应
    ses.webRequest.onCompleted((details) => {
      if (details.url.includes('/share/transfer') && details.method === 'POST') {
        log.info(`Baidu browser: transfer response status=${details.statusCode}`)
      }
    })

    // 超时保护（60秒）
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true
        win.destroy()
        resolve({ success: false, savedCount: 0, savedFilePaths: [], error: '浏览器转存超时' })
      }
    }, 60000)

    function cleanup() {
      clearTimeout(timeout)
      if (!win.isDestroyed()) win.destroy()
    }

    // 加载分享页面
    log.info(`Baidu browser: loading ${shareUrl}`)
    win.loadURL(shareUrl)

    win.webContents.on('did-finish-load', async () => {
      try {
        const currentUrl = win.webContents.getURL()
        log.info(`Baidu browser: page loaded, url=${currentUrl}`)

        // 检查是否需要输入密码
        const needPwd = await win.webContents.executeJavaScript(`
          !!(document.querySelector('.pickpw') || document.querySelector('[class*="提取码"]') || document.querySelector('input[placeholder*="提取码"]'))
        `).catch(() => false)

        if (needPwd && password) {
          log.info('Baidu browser: filling password...')
          await win.webContents.executeJavaScript(`
            var input = document.querySelector('input[placeholder*="提取码"]') || document.querySelector('.pickpw input');
            if (input) {
              input.value = ${JSON.stringify(password)};
              input.dispatchEvent(new Event('input', { bubbles: true }));
            }
            var btn = document.querySelector('.pickpw-btn') || document.querySelector('button[class*="提取"]') || document.querySelector('.g-button');
            if (btn) btn.click();
          `).catch(() => {})
          // 等待密码验证完成
          await new Promise(r => setTimeout(r, 3000))
        }

        // 等待文件列表加载
        let retries = 0
        while (retries < 20) {
          const hasFiles = await win.webContents.executeJavaScript(`
            !!(document.querySelector('[class*="file-list"]') || document.querySelector('[class*="share-file"]') || document.querySelector('.module-fileList') || document.querySelector('[data-v-]') || document.querySelector('table'))
          `).catch(() => false)

          if (hasFiles) break
          await new Promise(r => setTimeout(r, 1000))
          retries++
        }

        // 获取 bdstoken
        const bdstoken = await win.webContents.executeJavaScript(`
          (function() {
            // 从 cookie 获取
            var match = document.cookie.match(/bdstoken=([^;]+)/);
            if (match) return match[1];
            // 从页面变量获取
            try { return window.locals && window.locals.bdstoken || ''; } catch(e) {}
            return '';
          })()
        `).catch(() => '')

        log.info(`Baidu browser: bdstoken=${bdstoken ? 'OK' : 'EMPTY'}`)

        // 从页面获取 shareid、uk、fs_id 列表
        const pageInfo = await win.webContents.executeJavaScript(`
          (function() {
            var result = { shareid: '', uk: '', fsIds: [], filenames: [] };
            try {
              // 从 URL 获取 shareid
              var match = location.pathname.match(/\\/s\\/([^/?]+)/);
              if (match) result.shareid = match[1];

              // 从页面 HTML 中提取参数
              var html = document.documentElement.innerHTML;
              var shareidMatch = html.match(/"shareid":(\\d+?),"/);
              if (shareidMatch) result.shareid = shareidMatch[1];
              var ukMatch = html.match(/"share_uk":"(\\d+?)","/);
              if (ukMatch) result.uk = ukMatch[1];

              // 提取 fs_id 列表
              var fsidRegex = /"fs_id":(\\d+?),"/g;
              var m;
              while ((m = fsidRegex.exec(html)) !== null) result.fsIds.push(m[1]);

              // 提取文件名
              var fnameRegex = /"server_filename":"(.+?)","/g;
              while ((m = fnameRegex.exec(html)) !== null) result.filenames.push(m[1]);
            } catch(e) {}
            return result;
          })()
        `).catch(() => ({ shareid: '', uk: '', fsIds: [], filenames: [] }))

        log.info(`Baidu browser: shareid=${pageInfo.shareid}, uk=${pageInfo.uk}, fsIds=${pageInfo.fsIds.length}`)

        const selected = selectedFileIds?.length
          ? pageInfo.fsIds.filter((id: string) => selectedFileIds.includes(id))
          : pageInfo.fsIds

        if (!pageInfo.shareid || selected.length === 0) {
          cleanup()
          resolved = true
          resolve({ success: false, savedCount: 0, savedFilePaths: [], error: '解析分享页面失败，可能链接已失效或需要提取码' })
          return
        }

        // 通过浏览器 fetch 调用转存 API（在页面上下文中执行，自动携带 cookie）
        const targetPath = targetDirId === '0' ? '/' : targetDirId
        const transferResult = await win.webContents.executeJavaScript(`
          (async function() {
            var params = new URLSearchParams({
              shareid: ${JSON.stringify(pageInfo.shareid)},
              from: ${JSON.stringify(pageInfo.uk)},
              bdstoken: ${JSON.stringify(bdstoken)},
              channel: 'chunlei',
              web: '1',
              clienttype: '0'
            });
            var body = new URLSearchParams({
              fsidlist: JSON.stringify(${JSON.stringify(selected)}),
              path: ${JSON.stringify(targetPath)}
            });
            try {
              var resp = await fetch('/share/transfer?' + params.toString(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: body.toString()
              });
              var data = await resp.json();
              return JSON.stringify(data);
            } catch(e) {
              return JSON.stringify({ errno: -1, errmsg: e.message });
            }
          })()
        `).catch((e: Error) => JSON.stringify({ errno: -1, errmsg: e.message }))

        log.info(`Baidu browser: transfer result=${transferResult}`)

        // 先设置 resolved 再 cleanup，避免 closed 事件覆盖结果
        resolved = true
        cleanup()

        try {
          const result = JSON.parse(transferResult)
          if (result.errno === 0 || result.errno === 4) {
            // errno=0 成功，errno=4 同名文件已存在（也算成功）
            const savedFilePaths: string[] = []
            if (result.info && Array.isArray(result.info)) {
              for (const item of result.info) {
                if (item.errno === 0 && item.path) savedFilePaths.push(item.path)
              }
            }
            // 从 duplicated 中提取路径
            if (result.duplicated?.list) {
              for (const item of result.duplicated.list) {
                if (item.path) savedFilePaths.push(item.path)
              }
            }
            resolve({
              success: true,
              savedCount: selected.length,
              savedFilePaths,
            })
          } else {
            resolve({
              success: false,
              savedCount: 0,
              savedFilePaths: [],
              error: getBaiduErrorMessage(result.errno, '转存'),
            })
          }
        } catch {
          resolve({
            success: false,
            savedCount: 0,
            savedFilePaths: [],
            error: `转存响应解析失败: ${transferResult.substring(0, 200)}`,
          })
        }
      } catch (err) {
        log.error('Baidu browser: error:', String(err))
        cleanup()
        if (!resolved) {
          resolved = true
          resolve({ success: false, savedCount: 0, savedFilePaths: [], error: String(err) })
        }
      }
    })

    win.webContents.on('did-fail-load', (_e, code, desc) => {
      log.error(`Baidu browser: load failed (${code}): ${desc}`)
      cleanup()
      if (!resolved) {
        resolved = true
        resolve({ success: false, savedCount: 0, savedFilePaths: [], error: `页面加载失败: ${desc}` })
      }
    })

    win.on('closed', () => {
      cleanup()
      if (!resolved) {
        resolved = true
        resolve({ success: false, savedCount: 0, savedFilePaths: [], error: '浏览器窗口已关闭' })
      }
    })
  })
}

/**
 * 百度 API 请求
 * 完全参照 BaiduPanFilesTransfers：headers 中直接包含 Cookie，用 net.request 发送
 * 不使用 session，不注入 cookie 到 session store
 */
async function baiduRequest<T>(
  url: string, accessToken: string,
  options: { method?: string; body?: Record<string, unknown> | string; params?: Record<string, string>; cookies?: string; userAgent?: string; onCookiesUpdated?: (cookies: string) => void; formBody?: boolean; extraHeaders?: Record<string, string> } = {},
): Promise<T> {
  const method = options.method || 'GET'
  const cleanedParams: Record<string, string> = {}
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== '' && v !== undefined && v !== null) cleanedParams[k] = v
    }
  }
  let fullUrl = url
  if (Object.keys(cleanedParams).length > 0) {
    const qs = new URLSearchParams(cleanedParams).toString()
    fullUrl += (fullUrl.includes('?') ? '&' : '?') + qs
  }

  return new Promise((resolve, reject) => {
    const request = net.request({ method, url: fullUrl })
    let settled = false
    const finish = (action: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      action()
    }
    const timeout = setTimeout(() => {
      request.abort()
      finish(() => reject(new Error('Baidu API 请求超时')))
    }, BAIDU_REQUEST_TIMEOUT_MS)

    // 完全参照 BaiduPanFilesTransfers headers：只设 User-Agent、Cookie
    request.setHeader('User-Agent', options.userAgent || BAIDU_UA)
    if (options.cookies) request.setHeader('Cookie', options.cookies)

    // 应用额外的 headers
    if (options.extraHeaders) {
      for (const [k, v] of Object.entries(options.extraHeaders)) {
        request.setHeader(k, v)
      }
    }

    if (options.body) {
      if (options.formBody) {
        // 参照 BaiduPanFilesTransfers: data=data (form-encoded)
        const formStr = new URLSearchParams(Object.entries(options.body).map(([k, v]) => [k, String(v)])).toString()
        if (!options.extraHeaders?.['Content-Type']) {
          request.setHeader('Content-Type', 'application/x-www-form-urlencoded')
        }
        request.write(formStr)
      } else if (typeof options.body === 'string') {
        // 字符串 body 直接发送
        if (!options.extraHeaders?.['Content-Type']) {
          request.setHeader('Content-Type', 'application/x-www-form-urlencoded')
        }
        request.write(options.body)
      } else {
        const bodyStr = JSON.stringify(options.body)
        if (!options.extraHeaders?.['Content-Type']) {
          request.setHeader('Content-Type', 'application/json')
        }
        request.write(bodyStr)
      }
    }

    let responseData = ''
    request.on('response', (response) => {
      const rotatedCookies = mergeSetCookieHeaders(options.cookies || '', getSetCookieHeaders(response.headers as Record<string, string[] | string | undefined>))
      response.on('data', (chunk) => { responseData += chunk.toString() })
      response.on('end', () => {
        if (rotatedCookies && rotatedCookies !== options.cookies) options.onCookiesUpdated?.(rotatedCookies)
        if ((response.statusCode || 0) >= 400) {
          finish(() => reject(new Error(`Baidu API 请求失败 (HTTP ${response.statusCode})`)))
          return
        }
        try {
          const parsed = JSON.parse(responseData) as T & { errno?: number; errmsg?: string; error_code?: number; error_msg?: string }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid response object')
          const errno = parsed.errno ?? parsed.error_code
          if ((response.statusCode || 0) >= 400 || (errno !== undefined && errno !== 0)) {
            let endpoint = url
            try { endpoint = new URL(url).pathname } catch { /* keep original */ }
            log.warn(`Baidu API response: ${method} ${endpoint} status=${response.statusCode || 0} errno=${errno ?? 'n/a'} errmsg=${parsed.errmsg || parsed.error_msg || 'n/a'} body=${responseData.substring(0, 200)}`)
          }
          finish(() => resolve(parsed as T))
        }
        catch { finish(() => reject(new Error(`Failed to parse Baidu API response: ${responseData.substring(0, 200)}`))) }
      })
      response.on('error', (err) => finish(() => reject(err)))
    })
    request.on('error', (err) => finish(() => reject(err)))
    request.end()
  })
}

function getFetchSetCookieHeaders(headers: Headers): string[] {
  const cookieHeaders = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof cookieHeaders.getSetCookie === 'function') return cookieHeaders.getSetCookie()
  const single = headers.get('set-cookie')
  return single ? [single] : []
}

/**
 * 原始 HTTP 请求（返回文本，用于获取 HTML 页面）
 * 参照 BaiduPanFilesTransfers get_transfer_params
 */
async function baiduRawRequest(
  url: string,
  options: { method?: string; cookies?: string } = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = net.request({ method: options.method || 'GET', url })
    let settled = false
    const finish = (action: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      action()
    }
    const timeout = setTimeout(() => {
      request.abort()
      finish(() => reject(new Error('Baidu API 请求超时')))
    }, BAIDU_REQUEST_TIMEOUT_MS)
    request.setHeader('User-Agent', BAIDU_UA)
    if (options.cookies) request.setHeader('Cookie', options.cookies)

    let responseData = ''
    request.on('response', (response) => {
      response.on('data', (chunk) => { responseData += chunk.toString() })
      response.on('end', () => {
        finish(() => resolve({ status: response.statusCode || 0, body: responseData }))
      })
      response.on('error', (err) => finish(() => reject(err)))
    })
    request.on('error', (err) => finish(() => reject(err)))
    request.end()
  })
}

// ── 工具函数 ──

function getParentPath(filePath: string): string {
  const idx = filePath.lastIndexOf('/'); if (idx <= 0) return '/'; return filePath.substring(0, idx)
}

function mapBaiduFile(f: BaiduFileItem, accountId: string): FileItem {
  return {
    id: f.path, path: f.path, parentId: getParentPath(f.path), name: f.server_filename,
    isDir: f.isdir === 1, size: f.size || 0,
    createdAt: (f.server_ctime || f.local_ctime) * 1000, updatedAt: (f.server_mtime || f.local_mtime) * 1000,
    platform: 'baidu', accountId, raw: { fs_id: f.fs_id },
  }
}

// ── 适配器 ──

export class BaiduAdapter implements DriveAdapter {
  private _onCredentialRefreshed?: (accountId: string, credential: DriveAccount['credential']) => void
  private _onSessionInvalidated?: (accountId: string) => void
  private _bdstokens = new Map<string, { token: string; cookies: string; expiresAt: number }>()
  private _keepaliveTimers: Map<string, ReturnType<typeof setInterval>> = new Map()

  setCredentialRefreshHandler(handler: (accountId: string, credential: DriveAccount['credential']) => void): void {
    this._onCredentialRefreshed = handler
  }

  setSessionInvalidatedHandler(handler: (accountId: string) => void): void {
    this._onSessionInvalidated = handler
  }

  private persistRotatedCookies(account: DriveAccount, cookies: string): void {
    if (!this.isCookieLogin(account) || !cookies || cookies === account.credential.cookies) return
    account.credential.cookies = cookies
    this._onCredentialRefreshed?.(account.id, account.credential)
    log.info(`Baidu: refreshed cookies for account ${account.id}`)
  }

  private accountUserAgent(account: DriveAccount): string {
    return account.userAgent || account.credential.userAgent || BAIDU_UA
  }

  private cookieRequestOptions(account: DriveAccount): { cookies?: string; userAgent?: string; onCookiesUpdated?: (cookies: string) => void } {
    if (!this.isCookieLogin(account)) return {}
    return {
      cookies: account.credential.cookies || '',
      userAgent: this.accountUserAgent(account),
      onCookiesUpdated: (cookies) => this.persistRotatedCookies(account, cookies),
    }
  }

  /**
   * 启动 Cookie 保活定时器
   * 启动时立即发起一次，之后每 4 分钟发一次轻量请求，防止百度服务端 session 过期
   */
  startKeepalive(account: DriveAccount): void {
    if (!this.isCookieLogin(account)) return
    if (!account.credential.cookies) return

    this.stopKeepalive(account.id)
    log.info(`Baidu: starting keepalive for account ${account.id}`)

    const keepalive = async () => {
      try {
        const params = { method: 'uinfo' }
        const beforeCookies = account.credential.cookies || ''
        let result = await baiduRequest<BaiduUserInfo & { errno?: number; errmsg?: string }>(
          `${BAIDU_API}/nas`, '', { params, ...this.cookieRequestOptions(account) },
        )
        const isAuthenticated = (data: BaiduUserInfo & { errno?: number }) =>
          data.errno === 0 || Boolean(data.baidu_name || data.netdisk_name)
        if (!isAuthenticated(result) && account.credential.cookies !== beforeCookies) {
          result = await baiduRequest<BaiduUserInfo & { errno?: number; errmsg?: string }>(
            `${BAIDU_API}/nas`, '', { params, ...this.cookieRequestOptions(account) },
          )
        }
        if (!isAuthenticated(result)) {
          throw new Error(`百度 Cookie 保活验证失败 (errno=${result.errno ?? 'unknown'}): ${result.errmsg || '未登录'}`)
        }
        log.info(`Baidu keepalive: session alive for ${account.nickname || account.id}`)
      } catch (err) {
        log.warn(`Baidu keepalive failed for ${account.nickname || account.id}:`, String(err))
        if (String(err).includes('Cookie') || String(err).includes('未登录') || String(err).includes('errno=-6')) {
          this._onSessionInvalidated?.(account.id)
        }
      }
    }

    // Refresh once immediately after startup, then keep the server-side session warm.
    void keepalive()
    const timer = setInterval(keepalive, 4 * 60 * 1000) // 每 4 分钟

    this._keepaliveTimers.set(account.id, timer)
  }

  /**
   * 停止 Cookie 保活定时器
   */
  stopKeepalive(accountId: string): void {
    const timer = this._keepaliveTimers.get(accountId)
    if (timer) {
      clearInterval(timer)
      this._keepaliveTimers.delete(accountId)
      log.info(`Baidu: stopped keepalive for account ${accountId}`)
    }
  }

  private isCookieLogin(account: DriveAccount): boolean {
    return !account.credential.accessToken && !!account.credential.cookies
  }

  private async ensureToken(account: DriveAccount): Promise<string> {
    const cred = account.credential
    if (!cred.accessToken) return ''
    if (!cred.expiresAt || cred.expiresAt > Date.now() + 5 * 60 * 1000) return cred.accessToken
    if (!cred.refreshToken) throw new Error('Access token expired and no refresh token available')
    log.info('Baidu: access token expired, refreshing...')
    const refreshResult = await baiduRefreshToken(cred.refreshToken)
    const newCredential: DriveAccount['credential'] = {
      ...cred,
      accessToken: refreshResult.access_token, refreshToken: refreshResult.refresh_token,
      expiresAt: Date.now() + refreshResult.expires_in * 1000,
    }
    log.info('Baidu: token refreshed successfully')
    account.credential = newCredential
    if (this._onCredentialRefreshed) this._onCredentialRefreshed(account.id, newCredential)
    return refreshResult.access_token
  }

  private getBaiduCookies(account: DriveAccount): string {
    const cookies = account.credential.cookies
    if (!cookies) throw new Error('百度分享/转存功能需要 Cookie 认证（BDUSS），请使用 Cookie 方式登录百度账号')
    return cookies
  }

  /**
   * 百度文件列表使用完整路径作为 FileItem.id，但 filemetas/download 接口要求 fs_id。
   * 兼容旧任务和渲染端传入的路径，同时保留直接传数字 fs_id 的快速路径。
   */
  private async resolveFileFsId(account: DriveAccount, fileId: string): Promise<string> {
    const normalized = String(fileId || '').trim()
    if (/^\d+$/.test(normalized)) return normalized
    if (!normalized.startsWith('/')) return normalized

    const parentPath = getParentPath(normalized)
    const parentId = parentPath === '/' ? '0' : parentPath
    const result = await this.listFiles(account, parentId)
    const item = result.files.find((file) => file.id === normalized || file.path === normalized)
    const fsId = item?.raw?.fs_id
    if (fsId !== undefined && fsId !== null && String(fsId).trim()) return String(fsId)
    throw new Error(`百度文件不存在或无法解析 fs_id: ${normalized}`)
  }

  /**
   * filemetas 在百度当前接口中位于 multimedia 资源下。
   * 旧版 /xpan/file 仍保留为兼容回退，因为部分账号的 API 网关版本不同。
   */
  private async fetchFileMeta(account: DriveAccount, fsId: string, token: string): Promise<BaiduFileMeta> {
    const params: Record<string, string> = {
      method: 'filemetas',
      fsids: JSON.stringify([Number(fsId)]),
      dlink: '1',
    }
    if (token) params.access_token = token

    const endpoints = [`${BAIDU_API}/multimedia`, `${BAIDU_API}/file`]
    const failures: string[] = []
    for (const endpoint of endpoints) {
      try {
        const res = await baiduRequest<BaiduFileMetaResponse>(endpoint, token, {
          params,
          ...this.cookieRequestOptions(account),
        })
        const item = res.list?.[0]
        if (item?.dlink) {
          log.info(`Baidu filemetas succeeded via ${endpoint.replace(BAIDU_BASE, '')}, fs_id=${fsId}`)
          return item
        }
        failures.push(`${endpoint.replace(BAIDU_BASE, '')}: errno=${res.errno ?? res.error_code ?? 'n/a'} ${res.errmsg || res.error_msg || ''}`.trim())
      } catch (err) {
        failures.push(`${endpoint.replace(BAIDU_BASE, '')}: ${String(err)}`)
      }
    }

    const detail = failures.join('；')
    // 百度已逐步收紧 Cookie 下载权限。9019/need verify 表示当前会话
    // 没有官方开放平台的 netdisk 授权，继续重试网页接口也不会得到 dlink。
    if (/9019|need verify/i.test(detail)) {
      throw new Error('百度官方下载需要 OAuth 授权（9019 need verify）。当前 Cookie 登录只能用于网页操作，请在账号管理中新增并完成“百度 OAuth 授权”账号后再进行云端迁移。')
    }
    throw new Error(`百度 filemetas 未返回下载链接（fs_id=${fsId}）。${detail}`)
  }

  private appendAccessToken(url: string, token: string): string {
    if (!token || /(?:^|[?&])access_token=/.test(url)) return url
    return `${url}${url.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`
  }

  private async fetchBaiduDownload(url: string, account: DriveAccount, token: string, signal?: AbortSignal): Promise<Response> {
    const downloadUrl = this.appendAccessToken(url, token)
    const response = await fetch(downloadUrl, {
      signal,
      redirect: 'follow',
      headers: {
        // 百度 dlink 对 Referer 和桌面端 UA 较敏感；开源 bdcli/baidupcsapi 也会显式设置这些头。
        'User-Agent': this.accountUserAgent(account),
        Referer: 'https://pan.baidu.com/disk/home',
        ...(this.isCookieLogin(account) ? { Cookie: account.credential.cookies || '' } : {}),
      },
    })
    let finalUrl = response.url
    try { finalUrl = new URL(response.url).origin + new URL(response.url).pathname } catch { /* ignore */ }
    log.info(`Baidu download response: status=${response.status} url=${finalUrl}`)
    if (!response.ok) {
      throw new Error(`百度下载请求失败 (${response.status} ${response.statusText})`)
    }
    return response
  }

  private async fetchBdstoken(account: DriveAccount): Promise<string> {
    const cached = this._bdstokens.get(account.id)
    if (cached && cached.cookies === account.credential.cookies && cached.expiresAt > Date.now()) {
      return cached.token
    }
    this._bdstokens.delete(account.id)

    const params = {
      clienttype: '0',
      app_id: '38824127',
      web: '1',
      fields: '["bdstoken","token","uk","isdocuser","servertime"]',
    }

    const qs = new URLSearchParams(params).toString()
    const url = `${BAIDU_BASE}/api/gettemplatevariable?${qs}`

    try {
      const beforeCookies = account.credential.cookies || ''
      let res = await baiduRequest<{ errno: number; result?: { bdstoken?: string } }>(
        url, '', this.cookieRequestOptions(account),
      )
      if (res.errno === -6 && account.credential.cookies !== beforeCookies) {
        res = await baiduRequest<{ errno: number; result?: { bdstoken?: string } }>(
          url, '', this.cookieRequestOptions(account),
        )
      }
      if (res.errno === 0 && res.result?.bdstoken) {
        // bdstoken 属于当前账号的 Cookie 会话，不能跨账号或重新登录后复用。
        this._bdstokens.set(account.id, {
          token: res.result.bdstoken,
          cookies: account.credential.cookies || '',
          expiresAt: Date.now() + 5 * 60 * 1000,
        })
        log.info('Baidu: bdstoken fetched successfully')
        return res.result.bdstoken
      }
      if (res.errno === -6) {
        // Cookie 失效，清除 bdstoken 缓存
        this._bdstokens.delete(account.id)
        throw new Error('百度 Cookie 已失效，请在账号管理中删除并重新添加百度账号')
      }
      throw new Error(`获取 bdstoken 失败 (errno=${res.errno})`)
    } catch (err) {
      log.warn('Baidu fetchBdstoken failed:', String(err))
      throw err
    }
  }

  private async fetchAllPages(
    token: string, method: 'list' | 'search', baseParams: Record<string, string>,
    opts: { pageSize?: number; maxPages?: number; cookies?: string } = {},
  ): Promise<BaiduFileItem[]> {
    const { baiduPageSize, requestDelayMs } = getRequestSettings()
    const pageSize = opts.pageSize ?? baiduPageSize; const maxPages = opts.maxPages || 100
    const allItems: BaiduFileItem[] = []
    let complete = false
    for (let page = 0; page < maxPages; page++) {
      const params: Record<string, string> = { ...baseParams }
      if (method === 'list') { params.start = String(page * pageSize); params.limit = String(pageSize) }
      else { params.page = String(page + 1); params.num = String(pageSize) }
      if (!params.access_token) delete params.access_token
      const res = await baiduRequest<BaiduFileListData | BaiduSearchData>(
        `${BAIDU_API}/file`, token || '', { params, cookies: opts.cookies },
      )
      const resAny = res as any
      if (resAny.errno !== undefined && resAny.errno !== 0) {
        const errMsg = resAny.errmsg || resAny.error || `errno=${resAny.errno}`
        throw new Error(`Baidu ${method} failed: ${errMsg}`)
      }
      const list = resAny.list
      if (!Array.isArray(list)) throw new Error('百度文件列表响应无效')
      allItems.push(...list)
      if (!hasMoreBaiduFiles(list, pageSize, resAny.has_more)) { complete = true; break }
      if (requestDelayMs > 0) await sleep(requestDelayMs)
    }
    if (!complete) throw new Error('百度文件列表或搜索达到分页上限，结果不完整')
    return allItems
  }

  async checkLogin(account: DriveAccount): Promise<boolean> {
    try {
      const token = await this.ensureToken(account)
      const params: Record<string, string> = { method: 'uinfo' }
      if (token) params.access_token = token
      const res = await baiduRequest<BaiduUserInfo>(`${BAIDU_API}/nas`, token || '', { params, ...this.cookieRequestOptions(account) })
      const data = res as any
      return data.errno === 0 || !!data.baidu_name || !!data.netdisk_name
    } catch (err) { log.warn('Baidu checkLogin failed:', String(err)); return false }
  }

  async getUserInfo(account: DriveAccount): Promise<{ nickname: string; avatar?: string }> {
    const token = await this.ensureToken(account)
    const params: Record<string, string> = { method: 'uinfo' }
    if (token) params.access_token = token
    const res = await baiduRequest<BaiduUserInfo>(`${BAIDU_API}/nas`, token || '', { params, ...this.cookieRequestOptions(account) })
    const data = res as any
    if (data.errno !== 0 && !data.baidu_name && !data.netdisk_name)
      throw new Error(`Baidu getUserInfo failed: ${data.errmsg || 'unknown error'}`)
    return { nickname: data.baidu_name || data.netdisk_name || '百度用户', avatar: data.avatar_url }
  }

  async listFiles(account: DriveAccount, parentId: string): Promise<FileListResult> {
    const cookies = this.isCookieLogin(account) ? account.credential.cookies : undefined
    const dir = parentId === '0' ? '/' : parentId

    if (cookies) {
      const bdstoken = await this.fetchBdstoken(account)
      const { baiduPageSize: pageSize, requestDelayMs } = getRequestSettings()
      const allItems: BaiduFileItem[] = []
      let complete = false
      for (let page = 1; page <= 100; page++) {
        const params = {
          order: 'time', desc: '1', showempty: '0', web: '1',
          page: String(page), num: String(pageSize), dir, bdstoken,
        }
        const res = await baiduRequest<{ errno: number; list?: BaiduFileItem[]; errmsg?: string; has_more?: number | boolean }>(
          `${BAIDU_BASE}/api/list`, '', { params, ...this.cookieRequestOptions(account) },
        )
        if (res.errno !== 0) throw new Error(`Baidu list failed: errno=${res.errno}`)
        const items = res.list
        if (!Array.isArray(items)) throw new Error('百度文件列表响应无效')
        allItems.push(...items)
        if (!hasMoreBaiduFiles(items, pageSize, res.has_more)) { complete = true; break }
        if (requestDelayMs > 0) await sleep(requestDelayMs)
      }
      if (!complete) throw new Error('百度文件列表达到分页上限，结果不完整')
      return { files: allItems.map((f) => mapBaiduFile(f, account.id)), parentId, hasMore: false }
    }

    const token = await this.ensureToken(account)
    const rawItems = await this.fetchAllPages(token, 'list', {
      method: 'list', access_token: token, dir, order: 'time', desc: '1', web: '1',
    })
    return { files: rawItems.map((f) => mapBaiduFile(f, account.id)), parentId, hasMore: false }
  }

  async searchFiles(account: DriveAccount, keyword: string): Promise<FileItem[]> {
    const cookies = this.isCookieLogin(account) ? account.credential.cookies : undefined
    if (cookies) {
      const bdstoken = await this.fetchBdstoken(account)
      const { baiduPageSize: pageSize, requestDelayMs } = getRequestSettings()
      const allItems: BaiduFileItem[] = []
      let complete = false
      for (let page = 1; page <= 100; page++) {
        const params = {
          key: keyword, dir: '/', web: '1', recursion: '1',
          page: String(page), num: String(pageSize), bdstoken,
        }
        const res = await baiduRequest<{ errno: number; list?: BaiduFileItem[]; has_more?: number | boolean }>(
          `${BAIDU_BASE}/api/search`, '', { params, ...this.cookieRequestOptions(account) },
        )
        if (res.errno !== 0) throw new Error(`Baidu search failed: errno=${res.errno}`)
        const items = res.list
        if (!Array.isArray(items)) throw new Error('百度搜索列表响应无效')
        allItems.push(...items)
        if (!hasMoreBaiduFiles(items, pageSize, res.has_more)) { complete = true; break }
        if (requestDelayMs > 0) await sleep(requestDelayMs)
      }
      if (!complete) throw new Error('百度搜索达到分页上限，结果不完整')
      return allItems.map((f) => mapBaiduFile(f, account.id))
    }
    const token = await this.ensureToken(account)
    const rawItems = await this.fetchAllPages(token, 'search', {
      method: 'search', access_token: token, key: keyword, dir: '/', web: '1', recursion: '1',
    })
    return rawItems.map((f) => mapBaiduFile(f, account.id))
  }

  async mkdir(account: DriveAccount, parentId: string, name: string): Promise<FileItem> {
    const cookies = this.isCookieLogin(account) ? account.credential.cookies : undefined
    const path = parentId === '0' ? `/${name}` : `${parentId}/${name}`
    if (cookies) {
      const bdstoken = await this.fetchBdstoken(account)
      const res = await baiduRequest<{ errno: number; path?: string; fs_id?: number }>(
        `${BAIDU_BASE}/api/create`, '', {
          method: 'POST', params: { a: 'commit', bdstoken }, ...this.cookieRequestOptions(account),
          formBody: true, body: { path, isdir: '1', block_list: '[]' },
        },
      )
      if (res.errno !== 0) throw new Error(`Baidu mkdir failed: errno=${res.errno}`)
      return {
        id: res.path || path, path: res.path || path, parentId: parentId === '0' ? '/' : parentId, name, isDir: true, size: 0,
        createdAt: Date.now(), updatedAt: Date.now(), platform: 'baidu', accountId: account.id, raw: { fs_id: res.fs_id },
      }
    }
    const token = await this.ensureToken(account)
    const res = await baiduRequest<BaiduCreateData>(`${BAIDU_API}/file`, token, {
      method: 'POST', formBody: true,
      params: { method: 'create', access_token: token },
      body: { path, isdir: '1', size: '0', block_list: '[]', rtype: '1' },
    })
    const data = res as any
    if (data.errno !== 0) throw new Error(`Baidu mkdir failed: ${data.errmsg}`)
    if (typeof data.path !== 'string' || !data.path.startsWith('/')) throw new Error('百度新建文件夹响应缺少有效路径')
    return {
      id: data.path, path: data.path, parentId: parentId === '0' ? '/' : parentId, name, isDir: true, size: 0,
      createdAt: (data.create_time || Math.floor(Date.now() / 1000)) * 1000, updatedAt: Date.now(),
      platform: 'baidu', accountId: account.id, raw: { fs_id: data.fs_id },
    }
  }

  async rename(account: DriveAccount, fileId: string, newName: string): Promise<void> {
    if (!fileId || !fileId.startsWith('/')) throw new Error(`Baidu rename: invalid file path "${fileId}"`)
    const filelist = JSON.stringify([{ path: fileId, newname: newName }])
    if (this.isCookieLogin(account)) {
      const bdstoken = await this.fetchBdstoken(account)
      const res = await baiduRequest<BaiduFileOperateData>(`${BAIDU_BASE}/api/filemanager`, '', {
        method: 'POST', params: { opera: 'rename', bdstoken }, ...this.cookieRequestOptions(account),
        formBody: true, body: { async: 0, filelist },
      })
      checkBaiduFileOperation(res, 'rename')
      return
    }
    const token = await this.ensureToken(account)
    const res = await baiduRequest<BaiduFileOperateData>(`${BAIDU_API}/file`, token, {
      method: 'POST', params: { method: 'filemanager', access_token: token, opera: 'rename' },
      formBody: true,
      body: { async: 0, filelist },
    })
    checkBaiduFileOperation(res, 'rename')
  }

  async move(account: DriveAccount, fileIds: string[], targetDirId: string): Promise<void> {
    for (const fid of fileIds) if (!fid || !fid.startsWith('/')) throw new Error(`Baidu move: invalid file path "${fid}"`)
    const dest = targetDirId === '0' ? '/' : targetDirId
    const filelist = JSON.stringify(fileIds.map((filePath) => ({ path: filePath, dest, newname: '' })))
    if (this.isCookieLogin(account)) {
      const bdstoken = await this.fetchBdstoken(account)
      const res = await baiduRequest<BaiduFileOperateData>(`${BAIDU_BASE}/api/filemanager`, '', {
        method: 'POST', params: { opera: 'move', bdstoken }, ...this.cookieRequestOptions(account),
        formBody: true, body: { async: 0, filelist },
      })
      checkBaiduFileOperation(res, 'move')
      return
    }
    const token = await this.ensureToken(account)
    const res = await baiduRequest<BaiduFileOperateData>(`${BAIDU_API}/file`, token, {
      method: 'POST', params: { method: 'filemanager', access_token: token, opera: 'move' },
      formBody: true,
      body: { async: 0, filelist },
    })
    checkBaiduFileOperation(res, 'move')
  }

  async delete(account: DriveAccount, fileIds: string[]): Promise<void> {
    for (const fid of fileIds) if (!fid || !fid.startsWith('/')) throw new Error(`Baidu delete: invalid file path "${fid}"`)
    const filelist = JSON.stringify(fileIds)
    if (this.isCookieLogin(account)) {
      const bdstoken = await this.fetchBdstoken(account)
      const res = await baiduRequest<BaiduFileOperateData>(`${BAIDU_BASE}/api/filemanager`, '', {
        method: 'POST', params: { opera: 'delete', bdstoken }, ...this.cookieRequestOptions(account),
        formBody: true, body: { async: 0, filelist },
      })
      checkBaiduFileOperation(res, 'delete')
      return
    }
    const token = await this.ensureToken(account)
    const res = await baiduRequest<BaiduFileOperateData>(`${BAIDU_API}/file`, token, {
      method: 'POST', params: { method: 'filemanager', access_token: token, opera: 'delete' },
      formBody: true,
      body: { async: 0, filelist },
    })
    checkBaiduFileOperation(res, 'delete')
  }

  // ── 分享 ──

  /**
   * 创建分享链接
   * 使用浏览器方案（参照 BaiduPanFilesTransfers create_share）
   * 百度 /share/set 是 POST 请求，net.request 有兼容性问题，改用浏览器内执行
   */
  async createShare(account: DriveAccount, items: ShareTaskPayload['items'], options?: ShareOptions): Promise<ShareInfo> {
    const cookies = this.getBaiduCookies(account)
    const title = options?.title || (items.length === 1 ? (items[0].name || '分享文件') : `分享 ${items.length} 个文件`)
    const pwd = options?.password || generateRandomPwd()
    const expireDays = options?.expireDays || 0

    const fsIds = items.map((item) => item.raw?.fs_id != null ? Number(item.raw.fs_id) : Number(item.fileId))
    if (fsIds.some((id) => !Number.isFinite(id))) throw new Error('分享失败：文件 ID 无效')

    log.info(`Baidu createShare(browser): fileCount=${fsIds.length}, period=${expireDays}`)

    // 注入 cookie 到 session
    await injectBaiduCookies(cookies)

    return new Promise((resolve, reject) => {
      let resolved = false

      const win = new BrowserWindow({
        width: 800,
        height: 600,
        show: true,
        title: '百度网盘分享中...',
        webPreferences: {
          partition: BAIDU_SESSION,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      })

      const timeout = setTimeout(() => {
        if (!resolved) {
          resolved = true
          win.destroy()
          reject(new Error('分享超时'))
        }
      }, 30000)

      function cleanup() {
        clearTimeout(timeout)
        if (!win.isDestroyed()) win.destroy()
      }

      // 加载百度网盘主页
      win.loadURL('https://pan.baidu.com/disk/main')

      win.webContents.on('did-finish-load', async () => {
        const currentUrl = win.webContents.getURL()
        log.info(`Baidu createShare(browser): page loaded, url=${currentUrl}`)

        // 等待页面加载完成
        await new Promise(r => setTimeout(r, 2000))

        try {
          // 获取 bdstoken（从 cookie 或页面变量）
          const bdstoken = await win.webContents.executeJavaScript(`
            (function() {
              // 方法1：从 cookie 获取
              var match = document.cookie.match(/bdstoken=([^;]+)/);
              if (match) return match[1];
              // 方法2：从页面隐藏元素获取
              try {
                var el = document.querySelector('input[name="bdstoken"]');
                if (el) return el.value;
              } catch(e) {}
              // 方法3：从 window 变量获取
              try { if (window.locals && window.locals.bdstoken) return window.locals.bdstoken; } catch(e) {}
              return '';
            })()
          `).catch(() => '')

          log.info(`Baidu createShare(browser): bdstoken=${bdstoken ? 'OK' : 'EMPTY'}`)

          // 如果没有 bdstoken，尝试从 API 获取
          let finalBdstoken = bdstoken
          if (!finalBdstoken) {
            try {
              const apiRes = await win.webContents.executeJavaScript(`
                (async function() {
                  var resp = await fetch('/api/gettemplatevariable?clienttype=0&app_id=38824127&web=1&fields=%5B%22bdstoken%22%5D');
                  var data = await resp.json();
                  return data.result && data.result.bdstoken ? data.result.bdstoken : '';
                })()
              `)
              if (apiRes) {
                finalBdstoken = apiRes
                log.info(`Baidu createShare(browser): got bdstoken from API: ${finalBdstoken}`)
              }
            } catch { /* ignore */ }
          }

          // 调用 /share/set 创建分享（在浏览器上下文中，自动携带 cookie）
          const shareResult = await win.webContents.executeJavaScript(`
            (async function() {
              var params = new URLSearchParams({
                channel: 'chunlei',
                bdstoken: ${JSON.stringify(finalBdstoken)},
                clienttype: '0',
                app_id: '250528',
                web: '1'
              });
              var body = new URLSearchParams({
                period: ${JSON.stringify(String(expireDays))},
                pwd: ${JSON.stringify(pwd)},
                eflag_disable: 'true',
                channel_list: '[]',
                schannel: '4',
                fid_list: JSON.stringify(${JSON.stringify(fsIds)})
              });
              try {
                var resp = await fetch('/share/set?' + params.toString(), {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                  body: body.toString()
                });
                var text = await resp.text();
                try {
                  return JSON.parse(text);
                } catch(e) {
                  return { errno: -1, errmsg: 'Not JSON: ' + text.substring(0, 200) };
                }
              } catch(e) {
                return { errno: -1, errmsg: e.message };
              }
            })()
          `).catch((e: Error) => ({ errno: -1, errmsg: e.message }))

          log.info(`Baidu createShare(browser): share/set result=${JSON.stringify(shareResult || {}).substring(0, 500)}`)

          if (!shareResult || shareResult.errno !== 0) {
            cleanup()
            resolved = true
            reject(new Error(getBaiduErrorMessage(shareResult?.errno || -1, '创建分享')))
            return
          }

          const shareId = shareResult.shareid
          if (!shareId) {
            cleanup()
            resolved = true
            reject(new Error('分享失败：未返回 shareid'))
            return
          }

          // 获取分享链接（/share/password）
          const pwdResult = await win.webContents.executeJavaScript(`
            (async function() {
              var params = new URLSearchParams({
                channel: 'chunlei',
                bdstoken: ${JSON.stringify(finalBdstoken)},
                clienttype: '0',
                app_id: '250528',
                web: '1'
              });
              try {
                var resp = await fetch('/share/password?' + params.toString(), {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                  body: new URLSearchParams({ share_id: ${JSON.stringify(shareId)} }).toString()
                });
                var text = await resp.text();
                try {
                  return JSON.parse(text);
                } catch(e) {
                  return { errno: -1, errmsg: 'Not JSON: ' + text.substring(0, 200) };
                }
              } catch(e) {
                return { errno: -1, errmsg: e.message };
              }
            })()
          `).catch((e: Error) => ({ errno: -1, errmsg: e.message }))

          log.info(`Baidu createShare(browser): share/password result=${JSON.stringify(pwdResult || {}).substring(0, 300)}`)

          cleanup()
          resolved = true

          // 构建分享链接（参照 BaiduPanFilesTransfers create_share 返回格式）
          // /share/set 返回的 link 或 short_url 就是正确的分享链接
          let shareUrl = ''
          if (shareResult.link) {
            shareUrl = shareResult.link
            log.info(`Baidu createShare(browser): got link from share/set`)
          } else if (shareResult.short_url) {
            shareUrl = shareResult.short_url
            log.info(`Baidu createShare(browser): got short_url from share/set`)
          } else if (pwdResult?.errno === 0 && pwdResult?.share_url) {
            shareUrl = pwdResult.share_url
            log.info(`Baidu createShare(browser): got share_url from share/password`)
          } else {
            // 最后才用构造的 URL（这个格式不对，百度不用纯数字 ID）
            shareUrl = `https://pan.baidu.com/s/${shareId}`
            log.warn(`Baidu createShare(browser): no URL from API, using constructed URL (may not work)`)
          }

          // 如果有密码，拼接到 URL 后面（参照 BaiduPanFilesTransfers）
          if (pwd) {
            shareUrl = shareUrl.includes('?') ? `${shareUrl}&pwd=${pwd}` : `${shareUrl}?pwd=${pwd}`
          }

          log.info(`Baidu createShare(browser): final url=${shareUrl}`)
          cleanup()
          resolved = true
          resolve({
            id: String(shareId),
            platform: 'baidu',
            accountId: account.id,
            fileIds: fsIds.map(String),
            title,
            shareUrl,
            password: pwd,
            createdAt: Date.now(),
            expiredAt: expireDays > 0 ? Date.now() + expireDays * 86_400_000 : undefined,
            raw: pwdResult,
          })
        } catch (err) {
          log.error('Baidu createShare(browser) error:', String(err))
          cleanup()
          if (!resolved) {
            resolved = true
            reject(err)
          }
        }
      })

      win.webContents.on('did-fail-load', (_e, code, desc) => {
        log.error(`Baidu createShare(browser): load failed (${code}): ${desc}`)
        cleanup()
        if (!resolved) {
          resolved = true
          reject(new Error(`页面加载失败: ${desc}`))
        }
      })
    })
  }

  async cancelShare(account: DriveAccount, shareId: string): Promise<void> {
    if (!/^\d+$/.test(shareId)) throw new Error('取消分享失败：分享 ID 无效')
    if (!this.isCookieLogin(account)) throw new Error('取消百度分享需要使用 Cookie 登录的账号')

    const bdstoken = await this.fetchBdstoken(account)
    const result = await baiduRequest<{ errno: number; errmsg?: string }>(
      `${BAIDU_BASE}/share/cancel`,
      '',
      {
        method: 'POST',
        params: { channel: 'chunlei', bdstoken },
        ...this.cookieRequestOptions(account),
        formBody: true,
        body: { shareid_list: JSON.stringify([shareId]) },
      },
    )
    if (result.errno !== 0) throw new Error(getBaiduErrorMessage(result.errno, '取消分享'))
    log.info(`Baidu cancelShare success: shareId=${shareId}`)
  }

  async parseShareLink(url: string, password?: string): Promise<{ shareId: string; password?: string; raw?: unknown }> {
    const normalized = normalizeBaiduLink(url)
    const { url: cleanUrl, password: extractedPwd } = parseUrlAndCode(normalized + (password ? ` ${password}` : ''))

    let match = cleanUrl.match(/pan\.baidu\.com\/s\/([a-zA-Z0-9_-]+)/)
    if (match) return { shareId: match[1], password: password || extractedPwd || undefined, raw: undefined }
    match = cleanUrl.match(/pan\.baidu\.com\/share\/init\?.*surl=([a-zA-Z0-9_-]+)/)
    if (match) return { shareId: match[1], password: password || extractedPwd || undefined, raw: undefined }
    throw new Error('无法解析百度分享链接，请确认链接格式正确')
  }

  async getShareDetail(account: DriveAccount, input: TransferLinkInput): Promise<ShareDetail> {
    const cookies = this.getBaiduCookies(account)
    const parsed = await this.parseShareLink(input.url, input.password)

    // 跳过 verify 步骤，直接获取分享页面
    const augmentedCookies = cookies

    const sharePageUrl = `https://pan.baidu.com/s/${parsed.shareId}`
    const pageRes = await baiduRawRequest(sharePageUrl, { cookies: augmentedCookies })

    const parsed_page = parseSharePageHtml(pageRes.body)
    if (!parsed_page) throw new Error('解析分享页面失败，可能链接已失效或需要提取码')

    const files: ShareDetail['files'] = []
    for (let i = 0; i < parsed_page.fsIds.length; i++) {
      files.push({
        fileId: parsed_page.fsIds[i],
        name: parsed_page.filenames[i] || `file_${parsed_page.fsIds[i]}`,
        isDir: parsed_page.isDirs[i] === '1',
        raw: { fs_id: parsed_page.fsIds[i] },
      })
    }
    return { platform: 'baidu', shareId: parsed_page.shareid, title: parsed_page.filenames[0] || '', files, raw: parsed_page }
  }

  /**
   * 转存分享文件
   * 使用内置浏览器方案，解决 Electron HTTP 客户端 POST 请求兼容性问题
   */
  async saveSharedFiles(account: DriveAccount, input: TransferLinkInput, targetDirId: string): Promise<TransferResult> {
    const cookies = this.getBaiduCookies(account)
    log.info(`Baidu saveSharedFiles(browser): url=${input.url}, targetDirId=${targetDirId}`)

    const result = await baiduTransferViaBrowser(cookies, input.url, input.password, targetDirId, input.fileIds)

    if (!result.success) {
      throw new Error(result.error || '转存失败')
    }

    return {
      platform: 'baidu',
      accountId: account.id,
      sourceUrl: input.url,
      success: true,
      savedCount: result.savedCount,
      targetDirId,
      savedFilePaths: result.savedFilePaths.length > 0 ? result.savedFilePaths : undefined,
    }
  }

  /**
   * 上传文件
   */
  async upload(
    account: DriveAccount,
    localFilePath: string,
    targetDirId: string,
    options?: UploadOptions,
  ): Promise<UploadResult> {
    const fs = require('fs')
    const path = require('path')
    const crypto = require('crypto')
    options?.signal?.throwIfAborted()

    const token = await this.ensureToken(account)
    const fileName = options?.fileName || path.basename(localFilePath)
    const fileSize = fs.statSync(localFilePath).size

    if (fileSize === 0) {
      throw new Error('百度网盘不支持上传空文件')
    }

    // 流式计算文件 MD5（避免将整个文件读入内存）
    const fileMd5 = await new Promise<string>((resolve, reject) => {
      const hash = crypto.createHash('md5')
      const stream = fs.createReadStream(localFilePath)
      stream.on('data', (chunk: Buffer) => hash.update(chunk))
      stream.on('end', () => resolve(hash.digest('hex')))
      stream.on('error', reject)
    })

    // 计算分片 MD5（每 4MB 一个分片）
    const sliceSize = 4 * 1024 * 1024
    const sliceMd5List: string[] = []
    const totalSlices = Math.ceil(fileSize / sliceSize)
    const fd = fs.openSync(localFilePath, 'r')
    const sliceBuf = Buffer.alloc(sliceSize)
    try {
      for (let i = 0; i < totalSlices; i++) {
        options?.signal?.throwIfAborted()
        const start = i * sliceSize
        const end = Math.min(start + sliceSize, fileSize)
        const chunkSize = end - start
        const bytesRead = fs.readSync(fd, sliceBuf, 0, chunkSize, start)
        const sliceMd5 = crypto.createHash('md5').update(sliceBuf.subarray(0, bytesRead)).digest('hex')
        sliceMd5List.push(sliceMd5)
      }
    } finally {
      fs.closeSync(fd)
    }

    const targetPath = targetDirId === '0' ? `/${fileName}` : `${targetDirId}/${fileName}`
    const completedUpload = (remotePath: string): UploadResult => {
      options?.signal?.throwIfAborted()
      options?.onProgress?.({ loaded: fileSize, total: fileSize, percent: 100, speed: 0 })
      return { success: true, fileId: remotePath, fileName: path.basename(remotePath), fileSize }
    }
    options?.signal?.throwIfAborted()

    // Cookie 登录直接走百度网盘网页端 /api/precreate + PCS superfile2(app_id=250528) + /api/create，免 OAuth
    if (this.isCookieLogin(account)) {
      const cookies = this.getBaiduCookies(account)
      const bdstoken = await this.fetchBdstoken(account)
      const webHeaders = {
        Cookie: cookies,
        'User-Agent': 'pan.baidu.com',
        Referer: 'https://pan.baidu.com/disk/home',
      }
      const preBody = new URLSearchParams({
        path: targetPath,
        size: String(fileSize),
        isdir: '0',
        autoinit: '1',
        rtype: options?.overwrite ? '2' : '0',
        block_list: JSON.stringify(sliceMd5List),
      }).toString()
      const preRes = await fetch(`${BAIDU_BASE}/api/precreate?app_id=250528&web=1&bdstoken=${encodeURIComponent(bdstoken)}`, {
        method: 'POST',
        signal: options?.signal,
        headers: { ...webHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: preBody,
      })
      const preData = await preRes.json() as any
      options?.signal?.throwIfAborted()
      if (!preRes.ok || preData.errno !== 0) {
        throw new Error(`预创建失败: ${getBaiduErrorMessage(Number(preData.errno ?? -1), '上传')}`)
      }
      if (preData.return_type === 2) {
        log.info(`Baidu(cookie): rapid upload success (return_type=2) for ${fileName}`)
        return completedUpload(typeof preData.path === 'string' && preData.path.startsWith('/') ? preData.path : targetPath)
      }
      const uploadId = preData.uploadid
      const blockList = preData.block_list
      if (typeof uploadId !== 'string' || !uploadId || !Array.isArray(blockList)
        || blockList.some(value => !Number.isInteger(value) || value < 0 || value >= totalSlices)) {
        throw new Error('百度预创建响应缺少有效的上传 ID 或分片列表')
      }

      const locRes = await fetch(
        `https://d.pcs.baidu.com/rest/2.0/pcs/file?method=locateupload&app_id=250528&es=1&esl=1&ver=4.0&dtype=1&ehps=0&path=${encodeURIComponent(targetPath)}&uploadid=${encodeURIComponent(uploadId)}`,
        { signal: options?.signal, headers: webHeaders },
      )
      const locData = await locRes.json().catch(() => ({})) as { host?: string }
      const uploadHost = locData.host || 'c.pcs.baidu.com'

      const uploadFd = fs.openSync(localFilePath, 'r')
      const pendingSlices = Array.from({ length: totalSlices }, (_, idx) => idx).filter(idx => blockList.includes(idx))
      const uploadConcurrency = Math.min(3, Math.max(1, pendingSlices.length))
      const uploadStartedAt = Date.now()
      const batchController = new AbortController()
      const onParentAbort = (): void => batchController.abort(options?.signal?.reason)
      if (options?.signal?.aborted) onParentAbort()
      else options?.signal?.addEventListener('abort', onParentAbort, { once: true })
      let sliceCursor = 0
      let uploadedBytes = 0

      const uploadSliceWorker = async (): Promise<void> => {
        while (true) {
          batchController.signal.throwIfAborted()
          const pos = sliceCursor++
          if (pos >= pendingSlices.length) return
          const i = pendingSlices[pos]
          const start = i * sliceSize
          const end = Math.min(start + sliceSize, fileSize)
          const chunkSize = end - start
          const slice = Buffer.allocUnsafe(chunkSize)
          const bytesRead = fs.readSync(uploadFd, slice, 0, chunkSize, start)
          if (bytesRead !== chunkSize) throw new Error('上传文件在读取过程中发生变化')
          const boundary = '----WebKitFormBoundary' + Math.random().toString(36).substring(2)
          const multipart = Buffer.concat([
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="blob"\r\nContent-Type: application/octet-stream\r\n\r\n`),
            slice,
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ])
          const upRes = await fetch(
            `https://${uploadHost}/rest/2.0/pcs/superfile2?method=upload&app_id=250528&type=tmpfile&path=${encodeURIComponent(targetPath)}&uploadid=${encodeURIComponent(uploadId)}&partseq=${i}`,
            {
              method: 'POST',
              signal: batchController.signal,
              headers: { ...webHeaders, 'Content-Type': `multipart/form-data; boundary=${boundary}` },
              body: multipart,
            },
          )
          if (!upRes.ok) throw new Error(`上传分片 ${i + 1} 失败 (HTTP ${upRes.status})`)
          const upJson = await upRes.json() as { error_code?: number; errno?: number; error_msg?: string; errmsg?: string; md5?: string }
          if (upJson.error_code || upJson.errno) {
            throw new Error(`上传分片 ${i + 1} 失败: ${upJson.error_msg || upJson.errmsg || 'unknown'}`)
          }
          if (typeof upJson.md5 !== 'string' || upJson.md5.toLowerCase() !== sliceMd5List[i]) {
            throw new Error(`上传分片 ${i + 1} 未返回匹配的 MD5`)
          }
          uploadedBytes += chunkSize
          const elapsedSec = Math.max(0.1, (Date.now() - uploadStartedAt) / 1000)
          options?.onProgress?.({
            loaded: uploadedBytes,
            total: fileSize,
            percent: fileSize > 0 ? Math.min(99, Math.round((uploadedBytes / fileSize) * 100)) : 0,
            speed: Math.round(uploadedBytes / elapsedSec),
          })
        }
      }

      try {
        await Promise.all(Array.from({ length: uploadConcurrency }, () => uploadSliceWorker().catch((err) => {
          batchController.abort(err)
          throw err
        })))
      } finally {
        options?.signal?.removeEventListener('abort', onParentAbort)
        fs.closeSync(uploadFd)
      }

      options?.signal?.throwIfAborted()
      const createBody = new URLSearchParams({
        path: targetPath,
        size: String(fileSize),
        isdir: '0',
        rtype: options?.overwrite ? '2' : '0',
        uploadid: uploadId,
        block_list: JSON.stringify(sliceMd5List),
      }).toString()
      const createRes = await fetch(`${BAIDU_BASE}/api/create?a=commit&app_id=250528&web=1&bdstoken=${encodeURIComponent(bdstoken)}`, {
        method: 'POST',
        signal: options?.signal,
        headers: { ...webHeaders, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: createBody,
      })
      const createData = await createRes.json() as any
      if (!createRes.ok || createData.errno !== 0) {
        throw new Error(`创建文件失败: ${getBaiduErrorMessage(Number(createData.errno ?? -1), '上传')}`)
      }
      if (typeof createData.path !== 'string' || !createData.path.startsWith('/')) {
        throw new Error('百度创建文件响应缺少有效路径')
      }
      log.info(`Baidu(cookie): upload success for ${fileName} -> ${createData.path}`)
      return completedUpload(createData.path)
    }

    // 1. 尝试秒传
    try {
      const rapidRes = await baiduRequest<any>(
        `${BAIDU_API}/file`, token, {
          params: {
            method: 'rapidupload',
            access_token: token,
          },
          method: 'POST',
          body: `path=${encodeURIComponent(targetPath)}&size=${fileSize}&block_list=${encodeURIComponent(JSON.stringify([fileMd5]))}`,
          extraHeaders: { 'Content-Type': 'application/x-www-form-urlencoded' },
          ...this.cookieRequestOptions(account),
        },
      )

      options?.signal?.throwIfAborted()
      if (rapidRes.errno === 0 && rapidRes.fs_id) {
        log.info(`Baidu: rapid upload success for ${fileName}`)
        return completedUpload(typeof rapidRes.path === 'string' && rapidRes.path.startsWith('/') ? rapidRes.path : targetPath)
      }
    } catch (err) {
      options?.signal?.throwIfAborted()
      log.warn('Baidu: rapid upload failed, falling back to normal upload:', String(err))
    }

    // 2. 预创建
    const precreateRes = await baiduRequest<any>(
      `${BAIDU_API}/file`, token, {
        params: {
          method: 'precreate',
          access_token: token,
        },
        method: 'POST',
        body: `path=${encodeURIComponent(targetPath)}&size=${fileSize}&isdir=0&autoinit=1&rtype=${options?.overwrite ? 2 : 0}&block_list=${encodeURIComponent(JSON.stringify(sliceMd5List))}&content-md5=${fileMd5}`,
        extraHeaders: { 'Content-Type': 'application/x-www-form-urlencoded' },
        ...this.cookieRequestOptions(account),
      },
    )

    options?.signal?.throwIfAborted()
    if (precreateRes.errno !== 0) {
      throw new Error(`预创建失败: ${getBaiduErrorMessage(precreateRes.errno, '上传')}`)
    }

    // 如果 return_type=2，表示秒传成功
    if (precreateRes.return_type === 2) {
      log.info(`Baidu: rapid upload success (return_type=2) for ${fileName}`)
      return completedUpload(typeof precreateRes.path === 'string' && precreateRes.path.startsWith('/') ? precreateRes.path : targetPath)
    }

    const uploadId = precreateRes.uploadid
    const blockList = precreateRes.block_list
    if (typeof uploadId !== 'string' || !uploadId || !Array.isArray(blockList)
      || blockList.some(value => !Number.isInteger(value) || value < 0 || value >= totalSlices)) throw new Error('百度预创建响应缺少有效的上传 ID 或分片列表')

    // 3. 上传分片（按需读取，避免将整个文件加载到内存）
    const uploadFd = fs.openSync(localFilePath, 'r')
    const uploadBuf = Buffer.alloc(sliceSize)
    try {
    for (let i = 0; i < totalSlices; i++) {
      options?.signal?.throwIfAborted()
      if (!blockList.includes(i)) continue // 跳过已上传的分片

      const start = i * sliceSize
      const end = Math.min(start + sliceSize, fileSize)
      const chunkSize = end - start
      const bytesRead = fs.readSync(uploadFd, uploadBuf, 0, chunkSize, start)
      if (bytesRead !== chunkSize) throw new Error('上传文件在读取过程中发生变化')
      const slice = uploadBuf.subarray(0, bytesRead)

      // 获取上传 URL
      const locateRes = await baiduRequest<any>(
        `https://d.pcs.baidu.com/rest/2.0/pcs/file`, token, {
          params: {
            method: 'locateupload',
            access_token: token,
          },
          ...this.cookieRequestOptions(account),
        },
      )

      const uploadHost = locateRes.host || 'd.pcs.baidu.com'

      // 上传分片
      await new Promise<void>((resolve, reject) => {
        const boundary = '----WebKitFormBoundary' + Math.random().toString(36).substring(2)
        const bodyParts: Buffer[] = []

        bodyParts.push(Buffer.from(`--${boundary}\r\n`))
        bodyParts.push(Buffer.from(`Content-Disposition: form-data; name="file"; filename="blob"\r\n`))
        bodyParts.push(Buffer.from(`Content-Type: application/octet-stream\r\n\r\n`))
        bodyParts.push(slice)
        bodyParts.push(Buffer.from(`\r\n--${boundary}--\r\n`))

        const body = Buffer.concat(bodyParts)

        const request = net.request({
          method: 'POST',
          url: `https://${uploadHost}/rest/2.0/pcs/superfile2?method=upload&access_token=${token}&type=tmpfile&path=${encodeURIComponent(targetPath)}&uploadid=${uploadId}&partseq=${i}`,
        })
        const abortRequest = () => request.abort()
        const cleanup = () => options?.signal?.removeEventListener('abort', abortRequest)
        const finish = () => { cleanup(); resolve() }
        const fail = (error: unknown) => {
          cleanup()
          reject(error instanceof Error ? error : new Error('上传已取消'))
        }
        if (options?.signal?.aborted) {
          request.abort()
          fail(options.signal.reason)
          return
        }
        options?.signal?.addEventListener('abort', abortRequest, { once: true })
        request.setHeader('Content-Type', `multipart/form-data; boundary=${boundary}`)
        request.setHeader('User-Agent', this.accountUserAgent(account))
        if (account.credential.cookies) request.setHeader('Cookie', account.credential.cookies)
        request.write(body)
        request.on('response', (response) => {
          const rotatedCookies = mergeSetCookieHeaders(
            account.credential.cookies || '',
            getSetCookieHeaders(response.headers as Record<string, string[] | string | undefined>),
          )
          if (rotatedCookies && rotatedCookies !== account.credential.cookies) {
            this.persistRotatedCookies(account, rotatedCookies)
          }
          let responseData = ''
          response.on('data', (chunk) => { responseData += chunk.toString() })
          response.on('end', () => {
            try {
              if ((response.statusCode || 0) >= 400) throw new Error(`上传分片 ${i + 1} 失败 (HTTP ${response.statusCode})`)
              const result = JSON.parse(responseData)
              if (!result || typeof result !== 'object') throw new Error(`上传分片 ${i + 1} 响应无效`)
              if (result.error_code || result.errno) {
                fail(new Error(`Upload slice ${i + 1} failed: ${result.error_msg || result.errmsg || 'unknown'}`))
              } else {
                if (typeof result.md5 !== 'string' || result.md5.toLowerCase() !== sliceMd5List[i]) throw new Error(`上传分片 ${i + 1} 未返回匹配的 MD5`)
                finish()
              }
            } catch (error) {
              fail(new Error(`上传分片 ${i + 1} 确认失败: ${error instanceof Error ? error.message : String(error)}`))
            }
          })
          response.on('error', fail)
        })
        request.on('error', fail)
        request.end()
      })

      // 报告进度
      options?.onProgress?.({
        loaded: end,
        total: fileSize,
        percent: fileSize > 0 ? Math.min(99, Math.round((end / fileSize) * 100)) : 0,
        speed: 0,
      })
    }
    } finally {
      fs.closeSync(uploadFd)
    }

    // 4. 创建文件
    options?.signal?.throwIfAborted()
    const createRes = await baiduRequest<any>(
      `${BAIDU_API}/file`, token, {
        params: {
          method: 'create',
          access_token: token,
        },
        method: 'POST',
        body: `path=${encodeURIComponent(targetPath)}&size=${fileSize}&isdir=0&rtype=${options?.overwrite ? 2 : 0}&uploadid=${uploadId}&block_list=${encodeURIComponent(JSON.stringify(sliceMd5List))}`,
        extraHeaders: { 'Content-Type': 'application/x-www-form-urlencoded' },
        ...this.cookieRequestOptions(account),
      },
    )

    if (createRes.errno !== 0) {
      throw new Error(`创建文件失败: ${getBaiduErrorMessage(createRes.errno, '上传')}`)
    }

    log.info(`Baidu: upload success for ${fileName} -> ${createRes.fs_id}`)

    if (typeof createRes.path !== 'string' || !createRes.path.startsWith('/')) throw new Error('百度创建文件响应缺少有效路径')
    return completedUpload(createRes.path)
  }

  /**
   * 复制文件
   */
  async copy(account: DriveAccount, fileIds: string[], targetDirId: string): Promise<void> {
    const token = await this.ensureToken(account)
    const cookies = this.isCookieLogin(account) ? account.credential.cookies : undefined

    const body = fileIds.map(fid => ({
      path: fid,
      dest: targetDirId === '0' ? '/' : targetDirId,
      newname: '',
    }))

    if (cookies) {
      const bdstoken = await this.fetchBdstoken(account)
      const result = await baiduRequest<BaiduFileOperateData>(`${BAIDU_BASE}/api/filemanager`, '', {
        params: {
          opera: 'copy',
          bdstoken,
        },
        method: 'POST',
        body: { async: 0, filelist: JSON.stringify(body) },
        formBody: true,
        ...this.cookieRequestOptions(account),
      })
      checkBaiduFileOperation(result, 'copy')
    } else {
      const result = await baiduRequest<BaiduFileOperateData>(`${BAIDU_API}/file`, token || '', {
        params: { method: 'filemanager', opera: 'copy', async: '0', access_token: token || '' },
        method: 'POST',
        body: { async: 0, filelist: JSON.stringify(body) },
        formBody: true,
      })
      checkBaiduFileOperation(result, 'copy')
    }
  }

  /**
   * 百度 Cookie 登录使用 PCS 接口（app_id=250528）直接获取下载直链，无需 OAuth，支持 Range 206 断点续传与流式预览。
   */
  private async getCookieDownloadUrl(account: DriveAccount, fileId: string): Promise<string> {
    const cookies = this.getBaiduCookies(account)
    const filePath = fileId.startsWith('/') ? fileId : `/${fileId}`
    const pcsUa = 'netdisk;P2SP;3.0.0.8;netdisk;11.12.3;PC;PC-Windows;android-android;11.0;JSbridge4.4.0'
    try {
      const res = await fetch(
        `https://d.pcs.baidu.com/rest/2.0/pcs/file?method=locatedownload&app_id=250528&ver=4.0&path=${encodeURIComponent(filePath)}`,
        {
          headers: { Cookie: cookies, 'User-Agent': pcsUa },
          signal: AbortSignal.timeout(15_000),
        },
      )
      if (res.ok) {
        const data = await res.json() as { urls?: Array<{ url?: string }> }
        const firstUrl = data.urls?.find(item => typeof item?.url === 'string' && item.url.startsWith('http'))?.url
        if (firstUrl) return firstUrl
      }
    } catch (err) {
      log.warn('Baidu cookie locatedownload failed, falling back to direct PCS download:', String(err))
    }
    return `https://d.pcs.baidu.com/rest/2.0/pcs/file?method=download&app_id=250528&path=${encodeURIComponent(filePath)}`
  }

  /**
   * 获取下载链接
   */
  async getDownloadSource(account: DriveAccount, fileId: string): Promise<DriveDownloadSource> {
    return {
      url: await this.getDownloadUrl!(account, fileId),
      headers: { 'User-Agent': this.accountUserAgent(account), Referer: 'https://pan.baidu.com/disk/home', ...(this.isCookieLogin(account) ? { Cookie: account.credential.cookies || '' } : {}) },
    }
  }

  async getDownloadUrl(account: DriveAccount, fileId: string): Promise<string> {
    if (this.isCookieLogin(account)) {
      return this.getCookieDownloadUrl(account, fileId)
    }
    const token = await this.ensureToken(account)
    const fsId = await this.resolveFileFsId(account, fileId)
    const info = await this.fetchFileMeta(account, fsId, token)
    return this.appendAccessToken(info.dlink || '', token)
  }

  /**
   * 下载文件到本地
   */
  async download(
    account: DriveAccount,
    fileId: string,
    localDirPath: string,
    options?: DownloadOptions,
  ): Promise<DownloadResult> {
    options?.signal?.throwIfAborted()

    if (this.isCookieLogin(account)) {
      const downloadUrl = await this.getCookieDownloadUrl(account, fileId)
      const fileName = options?.fileName || fileId.split('/').filter(Boolean).pop() || 'download'
      const localPath = resolvePathInside(localDirPath, sanitizeFileName(fileName))
      const response = await this.fetchBaiduDownload(downloadUrl, account, '', options?.signal)
      const rotatedCookies = mergeSetCookieHeaders(
        account.credential.cookies || '',
        getFetchSetCookieHeaders(response.headers),
      )
      if (rotatedCookies && rotatedCookies !== account.credential.cookies) {
        this.persistRotatedCookies(account, rotatedCookies)
      }
      const totalSize = Number(response.headers.get('content-length')) || 0
      const loaded = await writeDownloadResponse(response, localPath, options, totalSize)
      return { success: true, localPath, fileName, fileSize: loaded }
    }

    const token = await this.ensureToken(account)
    const fsId = await this.resolveFileFsId(account, fileId)
    const fileInfo = await this.fetchFileMeta(account, fsId, token)

    const fileName = options?.fileName || fileInfo.filename || `file_${fsId}`
    const fileSize = fileInfo.size || 0
    const downloadUrl = fileInfo.dlink || ''
    const localPath = resolvePathInside(localDirPath, sanitizeFileName(fileName))

    // dlink 可能先返回 302 到 CDN，fetch 会跟随重定向；OAuth dlink 需附带 access_token。
    const response = await this.fetchBaiduDownload(downloadUrl, account, token, options?.signal)

    if (!response.ok) {
      throw new Error(`下载失败: ${response.statusText}`)
    }

    const loaded = await writeDownloadResponse(response, localPath, options, fileSize)
    return { success: true, localPath, fileName, fileSize: loaded }
  }

  async getQuota(account: DriveAccount): Promise<{ used: number; total: number }> {
    const token = await this.ensureToken(account)
    const cookies = this.isCookieLogin(account) ? account.credential.cookies || '' : undefined

    if (cookies) {
      // Cookie 模式
      const bdstoken = await this.fetchBdstoken(account)
      const params: Record<string, string> = { checkfree: '1', checkexpire: '1' }
      if (bdstoken) params.bdstoken = bdstoken
      const data = await baiduRequest<any>('https://pan.baidu.com/api/quota', '', { params, ...this.cookieRequestOptions(account) })
      return {
        used: data.used || 0,
        total: data.total || 0,
      }
    } else {
      // OAuth 模式
      const params: Record<string, string> = { method: 'info' }
      if (token) params.access_token = token
      const data = await baiduRequest<any>(`${BAIDU_API}/quota`, token || '', { params })
      return {
        used: data.used || 0,
        total: data.total || 0,
      }
    }
  }

  async getMembership(account: DriveAccount) {
    const token = await this.ensureToken(account)
    const params: Record<string, string> = { method: 'uinfo' }
    if (token) params.access_token = token
    const data = await baiduRequest<BaiduUserInfo & Record<string, unknown>>(
      `${BAIDU_API}/nas`, token || '', { params, ...this.cookieRequestOptions(account) },
    )
    return normalizeMembership(data, '百度')
  }
}

export const baiduAdapter = new BaiduAdapter()

function parseBaiduTokenResponse(text: string, status: number | undefined): { access_token: string; refresh_token: string; expires_in: number } {
  if ((status || 0) >= 400) throw new Error(`百度授权失败 (HTTP ${status})`)
  let parsed: any
  try { parsed = JSON.parse(text) } catch { throw new Error('百度授权响应无效，请重新授权') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('百度授权响应无效，请重新授权')
  if (parsed.error) throw new Error(`百度授权失败: ${parsed.error_description || parsed.error}`)
  if (typeof parsed.access_token !== 'string' || !parsed.access_token.trim()
    || typeof parsed.refresh_token !== 'string' || !parsed.refresh_token.trim()
    || !Number.isFinite(parsed.expires_in) || parsed.expires_in <= 0) throw new Error('百度授权响应缺少有效令牌或有效期，请重新授权')
  return parsed
}

export async function baiduExchangeCode(code: string): Promise<{ access_token: string; refresh_token: string; expires_in: number }> {
  ensureBaiduCredentials()
  const url = `${BAIDU_OAUTH_TOKEN}?grant_type=authorization_code&code=${code}&client_id=${_clientId}&client_secret=${_clientSecret}&redirect_uri=${encodeURIComponent(_redirectUri)}`
  return new Promise((resolve, reject) => {
    const request = net.request({ method: 'GET', url })
    let responseData = ''
    request.on('response', (response) => {
      response.on('data', (chunk) => { responseData += chunk.toString() })
      response.on('end', () => {
        try {
          resolve(parseBaiduTokenResponse(responseData, response.statusCode))
        } catch (error) { reject(error) }
      })
      response.on('error', (err) => reject(err))
    })
    request.on('error', (err) => reject(err)); request.end()
  })
}

export async function baiduRefreshToken(refreshToken: string): Promise<{ access_token: string; refresh_token: string; expires_in: number }> {
  ensureBaiduCredentials()
  const url = `${BAIDU_OAUTH_TOKEN}?grant_type=refresh_token&refresh_token=${refreshToken}&client_id=${_clientId}&client_secret=${_clientSecret}`
  return new Promise((resolve, reject) => {
    const request = net.request({ method: 'GET', url })
    let responseData = ''
    request.on('response', (response) => {
      response.on('data', (chunk) => { responseData += chunk.toString() })
      response.on('end', () => {
        try {
          resolve(parseBaiduTokenResponse(responseData, response.statusCode))
        } catch (error) { reject(error) }
      })
      response.on('error', (err) => reject(err))
    })
    request.on('error', (err) => reject(err)); request.end()
  })
}

export function baiduGetAuthUrl(): string {
  ensureBaiduCredentials()
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: _clientId,
    redirect_uri: _redirectUri,
    scope: 'basic,netdisk',
    display: 'tv',
    qrcode: '1',
    force_login: '1',
  })
  return `https://openapi.baidu.com/oauth/2.0/authorize?${params.toString()}`
}
