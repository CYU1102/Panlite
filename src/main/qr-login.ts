import { randomUUID } from 'node:crypto'
import QRCode from 'qrcode'
import type { WebContents } from 'electron'
import type { AddAccountParams } from '../shared/types'
import { qrApps, type QrFailure, type QrPlatform, type QrProgress, type QrStart } from '../shared/qr-login'

export interface QrChallenge {
  qrCode: string
  expiresIn: number
  interval: number
  poll: () => Promise<AddAccountParams | QrFailure | 'pending' | 'slow_down'>
}

export const qrImage = (url: string) => QRCode.toDataURL(url, { width: 256, margin: 4, errorCorrectionLevel: 'M' })

export function qrFetch(url: string, signal: AbortSignal, options: RequestInit = {}) {
  return fetch(url, { ...options, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) })
}

export class QrError extends Error {}

function failure(error: unknown): QrFailure {
  // 网络异常可能包含带临时授权码的 URL，只返回受控提示。
  return { status: 'failed', error: error instanceof QrError ? error.message : '扫码服务暂时不可用，请重试或选择网页登录' }
}

interface Session {
  id: string
  controller: AbortController
  dispose: () => void
  challenge?: QrChallenge
  nextPoll: number
  busy: boolean
}

export function createQrManager(
  begin: (platform: QrPlatform, signal: AbortSignal) => Promise<QrChallenge>,
  save: (account: AddAccountParams) => void,
) {
  const sessions = new Map<WebContents, Session>()
  const expired: QrFailure = { status: 'expired', error: '二维码已失效，请刷新' }

  async function start(owner: WebContents, platform: QrPlatform): Promise<QrStart> {
    if (!Object.prototype.hasOwnProperty.call(qrApps, platform)) return { status: 'failed', error: '该网盘不支持扫码登录' }
    sessions.get(owner)?.dispose()
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const dispose = () => {
      if (controller.signal.aborted) return
      clearTimeout(timer)
      sessions.delete(owner)
      owner.removeListener('destroyed', dispose)
      owner.removeListener('did-start-loading', dispose)
      controller.abort()
    }
    const session: Session = { id: randomUUID(), controller, dispose, nextPoll: 0, busy: false }
    sessions.set(owner, session)
    owner.once('destroyed', dispose)
    owner.once('did-start-loading', dispose)
    try {
      const challenge = await begin(platform, controller.signal)
      if (controller.signal.aborted) return expired
      const { qrCode, expiresIn, interval } = challenge
      session.challenge = challenge
      session.nextPoll = Date.now() + interval * 1000
      timer = setTimeout(dispose, expiresIn * 1000)
      return { status: 'ready', sessionId: session.id, qrCode, expiresIn, interval }
    } catch (err) {
      dispose()
      return failure(err)
    }
  }

  async function poll(owner: WebContents, sessionId: string): Promise<QrProgress> {
    const session = sessions.get(owner)
    if (!session?.challenge || session.id !== sessionId) return expired
    const { challenge, controller, dispose } = session
    if (session.busy || Date.now() < session.nextPoll) return { status: 'pending', interval: challenge.interval }
    session.busy = true
    try {
      const result = await challenge.poll()
      if (controller.signal.aborted) return expired
      if (result === 'pending' || result === 'slow_down') {
        if (result === 'slow_down') challenge.interval += 5
        session.nextPoll = Date.now() + challenge.interval * 1000
        return { status: 'pending', interval: challenge.interval }
      }
      dispose()
      if ('status' in result) return result
      save(result)
      return { status: 'saved', nickname: result.nickname }
    } catch (err) {
      dispose()
      return failure(err)
    } finally {
      session.busy = false
    }
  }

  function cancel(owner: WebContents, sessionId: string) {
    const session = sessions.get(owner)
    if (session?.id === sessionId) session.dispose()
  }
  return { start, poll, cancel }
}
