import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createQrManager, type QrChallenge } from './qr-login'

const owner = () => new EventEmitter() as WebContents
const account = { platform: 'quark', loginType: 'cookie', credential: { cookies: 'private' }, nickname: '测试' } as const
const challenge = (poll: QrChallenge['poll']) => ({ qrCode: 'image', interval: 2, expiresIn: 60, poll })

describe('QR session ownership and lifecycle', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('allows one save only and never exposes credentials over IPC', async () => {
    const save = vi.fn()
    const poll = vi.fn().mockResolvedValueOnce('slow_down').mockResolvedValueOnce(account)
    const manager = createQrManager(async () => challenge(poll), save)
    const sender = owner()
    const start = await manager.start(sender, 'quark')
    if (start.status !== 'ready') throw new Error('Expected QR')
    const id = start.sessionId
    expect(await manager.poll(owner(), id)).toMatchObject({ status: 'expired' })
    await manager.poll(sender, id)
    expect(poll).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2000)
    expect(await manager.poll(sender, id)).toEqual({ status: 'pending', interval: 7 })
    await vi.advanceTimersByTimeAsync(7000)
    expect(await manager.poll(sender, id)).toEqual({ status: 'saved', nickname: '测试' })
    expect(await manager.poll(sender, id)).toMatchObject({ status: 'expired' })
    expect(save).toHaveBeenCalledExactlyOnceWith(account)
    expect(sender.listenerCount('destroyed')).toBe(0)
  })

  it.each(['cancel', 'expired', 'destroyed', 'did-start-loading', 'replaced'])('ignores a late login after %s', async action => {
    const save = vi.fn()
    let complete!: (result: typeof account) => void
    const delayed = new Promise<typeof account>(resolve => { complete = resolve })
    const poll = vi.fn().mockReturnValue(delayed)
    const begin = vi.fn(async (_platform: string, _signal: AbortSignal) => challenge(poll))
    const manager = createQrManager(begin, save)
    const sender = owner()
    const start = await manager.start(sender, 'quark')
    if (start.status !== 'ready') throw new Error('Expected QR')
    await vi.advanceTimersByTimeAsync(2000)
    const pending = manager.poll(sender, start.sessionId)
    await manager.poll(sender, start.sessionId)
    expect(poll).toHaveBeenCalledOnce()
    if (action === 'cancel') manager.cancel(sender, start.sessionId)
    else if (action === 'expired') await vi.advanceTimersByTimeAsync(60000)
    else if (action === 'replaced') await manager.start(sender, 'uc')
    else sender.emit(action)
    expect(begin.mock.calls[0][1].aborted).toBe(true)
    complete(account)
    expect(await pending).toMatchObject({ status: 'expired' })
    expect(save).not.toHaveBeenCalled()
  })

  it('does not expose request URLs on network errors', async () => {
    const manager = createQrManager(async () => { throw new Error('https://example.test/?token=private') }, vi.fn())
    expect((await manager.start(owner(), 'baidu'))).toMatchObject({ status: 'failed', error: expect.not.stringContaining('private') })
  })
})
