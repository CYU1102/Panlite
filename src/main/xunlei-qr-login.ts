import crypto from 'node:crypto'
import log from 'electron-log'
import { QrError, qrFetch, qrImage, type QrChallenge } from './qr-login'
import type { DriveCredential } from '../shared/types'

// 最终保存与网盘请求使用的网页端 OAuth 客户端（拥有完整目录、下载、上传、分享与迁移权限）
export const XUNLEI_QR_CLIENT = 'Xqp0kJBXWhwaTpB6'
// 迅雷官方登录中心（i.xunlei.com）使用的扫码 SSO 客户端
export const LEGACY_XUNLEI_QR_CLIENT = 'XW5SkOhLDjnOZP7J'

const XLUSER_ORIGIN = 'https://xluser-ssl.xunlei.com/v1'
const XUNLEI_DEVICE_ID = '925b7631473a13716b791d7f28289cad'
const PAN_OAUTH_REDIRECT_URI = 'https://pan.xunlei.com/login/?sso_sign_in_in_iframe='
const PAN_OAUTH_SCOPE = 'profile offline pan sso user'

function buildHeaders(clientId: string) {
  return {
    'x-client-id': clientId,
    'x-device-id': XUNLEI_DEVICE_ID,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  }
}

interface Token {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

async function request<T>(path: string, body: Record<string, string>, signal: AbortSignal, clientId: string) {
  const response = await qrFetch(XLUSER_ORIGIN + '/auth/' + path, signal, {
    method: 'POST',
    headers: buildHeaders(clientId),
    body: JSON.stringify({ client_id: clientId, ...body }),
  })
  const data = await response.json() as T & { error?: string }
  if (!response.ok && !data.error) throw new QrError('迅雷授权服务暂时不可用')
  return data
}

function credential(token: Token, userId: string, refreshToken?: string, clientId = XUNLEI_QR_CLIENT): DriveCredential {
  if (token.error || !token.access_token || !userId) throw new QrError('迅雷授权已失效，请重新扫码')
  return {
    clientId,
    userId,
    accessToken: token.access_token,
    refreshToken: token.refresh_token || refreshToken,
    expiresAt: Date.now() + (Number(token.expires_in) || 3600) * 1000,
  }
}

/**
 * 参照迅雷官网登录中心（i.xunlei.com）标准 OAuth 2.0 PKCE 流程：
 * 用扫码拿到的 SSO access_token（XW5SkOhLDjnOZP7J）向 /v1/user/authorize 申请授权码，
 * 再换取网页端（Xqp0kJBXWhwaTpB6）的完整网盘 access_token 与 refresh_token。
 */
async function exchangeSsoForPanToken(ssoAccessToken: string, signal: AbortSignal): Promise<Token> {
  const codeVerifier = crypto.randomBytes(32).toString('base64url')
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url')
  const state = 'state-' + crypto.randomBytes(6).toString('hex')

  const authRes = await qrFetch(XLUSER_ORIGIN + '/user/authorize', signal, {
    method: 'POST',
    headers: {
      ...buildHeaders(LEGACY_XUNLEI_QR_CLIENT),
      Authorization: 'Bearer ' + ssoAccessToken,
      Origin: 'https://i.xunlei.com',
      Referer: 'https://i.xunlei.com/',
    },
    body: JSON.stringify({
      client_id: XUNLEI_QR_CLIENT,
      response_type: 'code',
      redirect_uri: PAN_OAUTH_REDIRECT_URI,
      scope: PAN_OAUTH_SCOPE,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    }),
  })
  const authData = await authRes.json() as { code?: string; error?: string; error_description?: string }
  log.info(`Xunlei QR: user/authorize status=${authRes.status} hasCode=${Boolean(authData.code)} err=${authData.error || 'none'}`)
  if (!authRes.ok || !authData.code) {
    throw new QrError('迅雷网盘授权换票失败，请重试或选择网页登录')
  }

  const tokenData = await request<Token>('token', {
    grant_type: 'authorization_code',
    code: authData.code,
    redirect_uri: PAN_OAUTH_REDIRECT_URI,
    code_verifier: codeVerifier,
  }, signal, XUNLEI_QR_CLIENT)
  log.info(`Xunlei QR: pan token exchanged hasAccess=${Boolean(tokenData.access_token)} hasRefresh=${Boolean(tokenData.refresh_token)} err=${tokenData.error || 'none'}`)
  if (!tokenData.access_token || tokenData.error) {
    throw new QrError('迅雷网盘访问令牌获取失败，请重试')
  }
  return tokenData
}

export async function refreshXunleiQrToken(current: DriveCredential): Promise<DriveCredential> {
  if (!current.refreshToken || !current.userId) throw new QrError('迅雷授权已过期，请重新扫码')
  const clientId = current.clientId || XUNLEI_QR_CLIENT
  const data = await request<Token>('token', {
    grant_type: 'refresh_token',
    refresh_token: current.refreshToken,
  }, AbortSignal.timeout(15000), clientId)
  return credential(data, current.userId, current.refreshToken, clientId)
}

export async function startXunleiQrLogin(signal: AbortSignal): Promise<QrChallenge> {
  const grant = await request<{
    device_code: string; expires_in: number; interval: number; verification_uri_complete: string
  }>('device/code', { scope: 'user pan profile offline' }, signal, LEGACY_XUNLEI_QR_CLIENT)
  if (!grant.device_code || !grant.verification_uri_complete) throw new QrError('迅雷未返回登录二维码')
  const verification = new URL(grant.verification_uri_complete)
  if (verification.origin !== 'https://i.xunlei.com' || verification.searchParams.get('client_id') !== LEGACY_XUNLEI_QR_CLIENT ||
      !verification.searchParams.get('user_code')) throw new QrError('迅雷授权地址无效，请选择网页登录')

  return {
    qrCode: await qrImage(verification.href),
    interval: Number(grant.interval) || 2,
    expiresIn: Number(grant.expires_in) || 120,
    async poll() {
      const ssoToken = await request<Token>('token', {
        device_code: grant.device_code,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }, signal, LEGACY_XUNLEI_QR_CLIENT)
      if (ssoToken.error === 'authorization_pending') return 'pending'
      if (ssoToken.error === 'slow_down') return 'slow_down'
      if (ssoToken.error === 'expired_token') return { status: 'expired', error: '二维码已过期，请刷新' }
      if (ssoToken.error === 'access_denied') return { status: 'denied', error: '手机端已取消登录' }
      if (!ssoToken.access_token || ssoToken.error) throw new QrError('迅雷扫码授权失败，请重试')

      // 扫码确认后立即通过标准 OAuth2 PKCE 换成网页端（Xqp0kJBXWhwaTpB6）完整网盘凭据
      const panToken = await exchangeSsoForPanToken(ssoToken.access_token, signal)
      const response = await qrFetch(XLUSER_ORIGIN + '/user/me', signal, {
        headers: { ...buildHeaders(XUNLEI_QR_CLIENT), Authorization: 'Bearer ' + panToken.access_token },
      })
      const user = await response.json() as { id?: string; user_id?: string; sub?: string; name?: string; nickname?: string }
      const userId = user.id || user.user_id || user.sub
      if (!response.ok || !userId) throw new QrError('迅雷账号验证失败，请尝试网页登录')
      return {
        platform: 'xunlei',
        nickname: user.name || user.nickname || '迅雷用户',
        loginType: 'oauth',
        credential: credential(panToken, String(userId), panToken.refresh_token, XUNLEI_QR_CLIENT),
      }
    },
  }
}
