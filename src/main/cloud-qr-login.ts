import { randomUUID } from 'node:crypto'
import { mergeSetCookieHeaders } from './baidu-cookie'
import { QrError, qrFetch, qrImage, type QrChallenge } from './qr-login'

const providers = {
  quark: {
    auth: 'https://uop.quark.cn/cas/ajax/',
    site: 'https://pan.quark.cn/',
    verify: 'https://drive-pc.quark.cn/1/clouddrive/config?pr=ucpro&fr=pc&uc_param_str=',
    client: '532',
    link: 'https://su.quark.cn/4_eMHBJ',
    params: { ssb: 'weblogin', uc_param_str: '', uc_biz_str: 'S:custom|OPT:SAREA@0|OPT:IMMERSIVE@1|OPT:BACK_BTN_STYLE@0' },
  },
  uc: {
    auth: 'https://api.open.uc.cn/cas/ajax/',
    site: 'https://drive.uc.cn/',
    verify: 'https://pc-api.uc.cn/1/clouddrive/member?pr=UCBrowser&fr=pc',
    client: '381',
    link: 'https://su.uc.cn/1_n0ZCv',
    params: { uc_param_str: 'dsdnfrpfbivesscpgimibtbmnijblauputogpintnwktprchmt', uc_biz_str: 'S:custom|C:titlebar_fix' },
  },
}
const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

interface CasResult {
  status: number
  data?: { members?: { token?: string; service_ticket?: string } }
}

function updateCookies(cookies: string, response: Response) {
  const headers = response.headers
  const values = headers.getSetCookie?.() ?? [headers.get('set-cookie') ?? '']
  return mergeSetCookieHeaders(cookies, values.flatMap(value => value.split(/,\s*(?=[^;,=\s]+=)/)))
}

export async function startCloudQrLogin(platform: keyof typeof providers, signal: AbortSignal): Promise<QrChallenge> {
  const config = providers[platform]
  const started = Date.now()
  const headers = { 'User-Agent': userAgent, Referer: config.site, Accept: 'application/json' }

  async function cas(token?: string): Promise<CasResult> {
    const now = Date.now()
    const fields = new URLSearchParams({
      client_id: config.client, v: '1.2', request_id: platform === 'uc' ? String(now) : randomUUID(),
    })
    if (token) fields.set('token', token)
    const url = config.auth + (token ? 'getServiceTicketByQrcodeToken' : 'getTokenForQrcodeLogin')
    const response = platform === 'uc'
      ? await qrFetch(url + '?__dt=' + (now - started) + '&__t=' + now, signal, { method: 'POST', headers, body: fields })
      : await qrFetch(url + '?' + fields, signal, { headers })
    if (!response.ok) throw new QrError('扫码服务暂时不可用，请稍后重试')
    return await response.json() as CasResult
  }

  const initial = await cas()
  const token = initial.data?.members?.token
  if (initial.status !== 2000000 || !token) throw new QrError('无法获取登录二维码，请刷新')
  const params = new URLSearchParams({ token, client_id: config.client, ...config.params })
  return {
    qrCode: await qrImage(config.link + '?' + params),
    expiresIn: 300,
    interval: 2,
    async poll() {
      const result = await cas(token)
      if (result.status === 50004001) return 'pending'
      if (result.status === 50004002) return { status: 'expired', error: '二维码已过期，请刷新' }
      if (result.status === 50004004) return { status: 'denied', error: '手机端已取消登录' }
      const ticket = result.data?.members?.service_ticket
      if (result.status !== 2000000 || !ticket) throw new QrError('扫码授权失败，请刷新后再试')

      const query = new URLSearchParams({ st: ticket })
      if (platform === 'quark') query.set('lw', 'scan')
      const response = await qrFetch(config.site + 'account/info?' + query, signal, { headers })
      const info = await response.json() as { success?: boolean; data?: { nickname?: string; username?: string; uid?: number } }
      const cookies = updateCookies('', response)
      if (!response.ok || !info.success || !info.data || !cookies) throw new QrError('未取得有效的登录凭证，请重新扫码')

      const verification = await qrFetch(config.verify, signal, { headers: { ...headers, Cookie: cookies } })
      const check = await verification.json() as { code?: number; status?: number }
      if (!verification.ok || check.code !== 0 || (check.status != null && check.status !== 200)) {
        throw new QrError('网盘未通过登录验证，请尝试网页登录')
      }
      const nickname = info.data.nickname || info.data.username || (platform === 'quark' ? '夸克用户' : 'UC用户')
      return { platform, loginType: 'cookie', nickname, userAgent, credential: { cookies: updateCookies(cookies, verification), userAgent } }
    },
  }
}
