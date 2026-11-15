// @vitest-environment jsdom
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ prepareFilePreview: vi.fn(), cleanupFilePreview: vi.fn(), cancelFilePreview: vi.fn() }))
vi.mock('../api/ipc', () => ({ electronApi: api }))
import FilePreviewDialog from './FilePreviewDialog.vue'

let wrapper: VueWrapper | undefined
beforeEach(() => {
  api.cleanupFilePreview.mockResolvedValue({ success: true })
  api.cancelFilePreview.mockResolvedValue({ success: true })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
})
afterEach(() => { wrapper?.unmount(); wrapper = undefined; vi.restoreAllMocks(); vi.resetAllMocks() })

function result(sessionId: string, kind = 'text', extra = {}) {
  return { success: true, preview: { sessionId, kind, fileName: 'sample.txt', size: 123, mimeType: 'text/plain', content: sessionId, expiresAt: Date.now() + 60000, ...extra } }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
async function render(props: Partial<{ modelValue: boolean; accountId: string; fileId: string; fileName: string; password: string }> = {}) {
  wrapper = mount(FilePreviewDialog, { props: { modelValue: true, accountId: 'account', fileId: 'one', fileName: 'sample.txt', ...props }, global: {
    stubs: { ElDialog: { props: ['fullscreen'], template: '<section :data-expanded="fullscreen"><slot name="header" titleId="preview-title" /><slot /><slot name="footer" /></section>' } },
  } })
  await flushPromises()
  return wrapper
}

describe('preview session lifecycle', () => {
  it('retries an encrypted archive with its exact password and passes it to extraction', async () => {
    api.prepareFilePreview.mockResolvedValueOnce({ success: false, error: '无法读取RAR文件内容' }).mockResolvedValueOnce(
      result('rar', 'archive', { archive: { format: 'rar', fileCount: 1, totalSize: 5, files: [], isEncrypted: true } }),
    )
    const view = await render({ fileName: 'encrypted.rar' })
    const input = view.get('input[aria-label="压缩包密码"]')
    expect(input.attributes('type')).toBe('password')
    await input.setValue(' 1234 ')
    await view.findAll('button').find(button => button.text() === '重试')!.trigger('click')
    await flushPromises()
    expect(api.prepareFilePreview.mock.calls[1][5]).toBe(' 1234 ')
    expect(api.prepareFilePreview.mock.calls[1][4]).not.toBe(api.prepareFilePreview.mock.calls[0][4])
    await view.findAll('button').find(button => button.text() === '打开解压功能')!.trigger('click')
    expect(view.emitted('openArchive')?.[0]).toEqual([{ fileId: 'one', fileName: 'encrypted.rar', password: ' 1234 ' }])
  })

  it('does not reuse a password when the selected account or file changes', async () => {
    api.prepareFilePreview.mockResolvedValue({ success: false, error: '无法读取' })
    const view = await render({ fileName: 'encrypted.rar', password: 'old-secret' })
    await view.setProps({ accountId: 'other', fileId: 'two' })
    await flushPromises()
    expect(api.prepareFilePreview.mock.calls[api.prepareFilePreview.mock.calls.length - 1][5]).toBeUndefined()
    expect((view.get('input[aria-label="压缩包密码"]').element as HTMLInputElement).value).toBe('')
  })
  it('discards and releases results arriving after a parent closes the dialog', async () => {
    const pending = deferred<ReturnType<typeof result>>()
    api.prepareFilePreview.mockReturnValue(pending.promise)
    const view = await render()
    const preparationId = api.prepareFilePreview.mock.calls[0][4]
    await view.setProps({ modelValue: false })
    expect(api.cancelFilePreview).toHaveBeenCalledWith(preparationId)
    pending.resolve(result('late'))
    await flushPromises()
    expect(api.cleanupFilePreview).toHaveBeenCalledWith('late')
    expect(view.find('.text-preview').exists()).toBe(false)
  })

  it('ignores an old failure after a newer file has loaded', async () => {
    const pending = deferred<ReturnType<typeof result>>()
    api.prepareFilePreview.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(result('new'))
    const view = await render()
    const firstPreparationId = api.prepareFilePreview.mock.calls[0][4]
    await view.setProps({ fileId: 'two', fileName: 'new.txt' })
    expect(api.cancelFilePreview).toHaveBeenCalledWith(firstPreparationId)
    expect(api.prepareFilePreview.mock.calls[1][4]).not.toBe(firstPreparationId)
    await flushPromises()
    pending.reject(new Error('old network failure'))
    await flushPromises()
    expect(view.get('.text-preview').text()).toBe('new')
    expect(view.text()).not.toContain('old network failure')
  })

  it('cancels pending work on unmount and still cleans a late result', async () => {
    const pending = deferred<ReturnType<typeof result>>()
    api.prepareFilePreview.mockReturnValue(pending.promise)
    const view = await render()
    const preparationId = api.prepareFilePreview.mock.calls[0][4]
    view.unmount(); wrapper = undefined
    expect(api.cancelFilePreview).toHaveBeenCalledWith(preparationId)
    pending.resolve(result('late-unmounted'))
    await flushPromises()
    expect(api.cleanupFilePreview).toHaveBeenCalledWith('late-unmounted')
  })

  it('does not allow late successful requests to replace the selected file', async () => {
    const pending = deferred<ReturnType<typeof result>>()
    api.prepareFilePreview.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(result('new'))
    const view = await render()
    await view.setProps({ fileId: 'two' })
    await flushPromises()
    pending.resolve(result('old'))
    await flushPromises()
    expect(view.get('.text-preview').text()).toBe('new')
    expect(api.cleanupFilePreview).toHaveBeenCalledWith('old')
    view.unmount()
    wrapper = undefined
    expect(api.cleanupFilePreview).toHaveBeenCalledWith('new')
  })

  it('releases unsafe assets and offers a fresh retry', async () => {
    api.prepareFilePreview.mockResolvedValueOnce(result('unsafe', 'image', { assetUrl: 'file:///C:/secret.png' })).mockResolvedValueOnce(result('retry'))
    const view = await render()
    expect(view.text()).toContain('不安全的预览地址')
    expect(view.find('img').exists()).toBe(false)
    expect(api.cleanupFilePreview).toHaveBeenCalledWith('unsafe')
    await view.findAll('button').find(button => button.text() === '重试')!.trigger('click')
    await flushPromises()
    expect(view.get('.text-preview').text()).toBe('retry')
  })
})

describe('preview content and playback', () => {
  it('ignores errors from a removed media element after another preview has loaded', async () => {
    api.prepareFilePreview.mockResolvedValueOnce(result('old-video', 'video', { assetUrl: 'panlite-preview://session/old-video' }))
      .mockResolvedValueOnce(result('new-audio', 'audio', { assetUrl: 'panlite-preview://session/new-audio' }))
    const view = await render()
    const oldVideo = view.get('video').element
    Object.defineProperty(oldVideo, 'error', { value: { code: 4 } })
    await view.setProps({ fileId: 'new-audio', fileName: 'new.wav' })
    await flushPromises()
    oldVideo.dispatchEvent(new Event('error'))
    await flushPromises()
    expect(view.find('audio').exists()).toBe(true)
    expect(view.text()).not.toContain('无法解码')
    expect(api.cleanupFilePreview).not.toHaveBeenCalledWith('new-audio')
  })

  it('supports playback speed and unloads media before releasing the session', async () => {
    api.prepareFilePreview.mockResolvedValue(result('video', 'video', { assetUrl: 'panlite-preview://session/video', delivery: 'stream' }))
    const view = await render()
    const media = view.get('video').element as HTMLVideoElement
    expect(media.preload).toBe('metadata')
    await view.get('select').setValue('1.5')
    await view.get('video').trigger('loadedmetadata')
    expect(media.playbackRate).toBe(1.5)
    expect(view.text()).toContain('在线按需加载')
    await view.setProps({ modelValue: false })
    expect(media.pause).toHaveBeenCalled()
    expect(media.hasAttribute('src')).toBe(false)
    expect(media.load).toHaveBeenCalled()
    expect(api.cleanupFilePreview).toHaveBeenCalledWith('video')
  })

  it('explains decoding errors and releases failed media', async () => {
    api.prepareFilePreview.mockResolvedValue(result('audio', 'audio', { assetUrl: 'panlite-preview://session/audio' }))
    const view = await render()
    Object.defineProperty(view.get('audio').element, 'error', { value: { code: 4 } })
    await view.get('audio').trigger('error')
    await flushPromises()
    expect(view.text()).toContain('无法解码')
    expect(view.find('audio').exists()).toBe(false)
    expect(api.cleanupFilePreview).toHaveBeenCalledWith('audio')
  })

  it('shows Office extraction limitations and treats embedded markup as text', async () => {
    api.prepareFilePreview.mockResolvedValue(result('office', 'office', { content: '<script>alert(1)</script>' }))
    const view = await render()
    expect(view.text()).toContain('不保留原文档排版')
    expect(view.get('.text-preview').text()).toBe('<script>alert(1)</script>')
    expect(view.find('script').exists()).toBe(false)
  })

  it('does not render executable links or HTML from Markdown', async () => {
    api.prepareFilePreview.mockResolvedValue(result('markdown', 'markdown', { content: '# 标题\n[安全](https://example.com) [危险](javascript:alert)\n<img src=x onerror=alert(1)>' }))
    const view = await render()
    expect(view.get('h1').text()).toBe('标题')
    expect(view.findAll('a')).toHaveLength(1)
    expect(view.get('a').attributes('href')).toBe('https://example.com/')
    expect(view.find('img').exists()).toBe(false)
  })
})


describe('image viewing controls', () => {
  it.each(['image', 'video'])('ignores the removed image error after a newer %s preview loads', async (kind) => {
    api.prepareFilePreview.mockResolvedValueOnce(result('old-image', 'image', { assetUrl: 'panlite-preview://session/old-image' }))
      .mockResolvedValueOnce(result('new-preview', kind, { assetUrl: 'panlite-preview://session/new-preview' }))
    const view = await render()
    const oldImage = view.get('img').element
    await view.setProps({ fileId: 'new-file', fileName: kind === 'image' ? 'new.png' : 'new.mp4' })
    await flushPromises()
    oldImage.dispatchEvent(new Event('error'))
    await flushPromises()
    expect(view.find(kind === 'image' ? 'img' : 'video').exists()).toBe(true)
    expect(view.text()).not.toContain('图片加载失败')
    expect(api.cleanupFilePreview).not.toHaveBeenCalledWith('new-preview')
  })

  it('retains the current image dimensions when a removed image finishes loading', async () => {
    api.prepareFilePreview.mockResolvedValueOnce(result('old-image', 'image', { assetUrl: 'panlite-preview://session/old-image' }))
      .mockResolvedValueOnce(result('new-image', 'image', { assetUrl: 'panlite-preview://session/new-image' }))
    const view = await render()
    const oldImage = view.get('img').element
    Object.defineProperties(oldImage, { naturalWidth: { value: 1600 }, naturalHeight: { value: 900 } })
    await view.setProps({ fileId: 'new-file', fileName: 'new.png' })
    await flushPromises()
    const newImage = view.get('img').element
    Object.defineProperties(newImage, { naturalWidth: { value: 400 }, naturalHeight: { value: 300 } })
    await view.get('img').trigger('load')
    oldImage.dispatchEvent(new Event('load'))
    await view.findAll('.image-controls button').find(button => button.text() === '原始尺寸')!.trigger('click')
    expect(view.get('img').attributes('style')).toContain('width: 400px')
  })

  it('releases a failed current image and retries with a fresh session', async () => {
    api.prepareFilePreview.mockResolvedValueOnce(result('failed-image', 'image', { assetUrl: 'panlite-preview://session/failed-image' }))
      .mockResolvedValueOnce(result('retried-image', 'image', { assetUrl: 'panlite-preview://session/retried-image' }))
    const view = await render()
    const failedImage = view.get('img').element
    await view.get('img').trigger('error')
    await flushPromises()
    expect(view.text()).toContain('图片加载失败')
    expect(view.find('img').exists()).toBe(false)
    expect(api.cleanupFilePreview).toHaveBeenCalledWith('failed-image')
    await view.findAll('button').find(button => button.text() === '重试')!.trigger('click')
    await flushPromises()
    expect(view.get('img').attributes('src')).toBe('panlite-preview://session/retried-image')
    failedImage.dispatchEvent(new Event('error'))
    await flushPromises()
    expect(view.find('img').exists()).toBe(true)
    expect(api.cleanupFilePreview).not.toHaveBeenCalledWith('retried-image')
  })

  it('bounds zoom, restores fit and resets viewing state for a new file', async () => {
    api.prepareFilePreview.mockResolvedValue(result('image', 'image', { assetUrl: 'panlite-preview://session/image' }))
    const view = await render()
    const image = view.get('img').element
    Object.defineProperties(image, { naturalWidth: { value: 1600 }, naturalHeight: { value: 900 } })
    await view.get('img').trigger('load')
    const controls = () => view.findAll('.image-controls button')
    await controls().find(button => button.text() === '原始尺寸')!.trigger('click')
    expect(view.get('img').attributes('style')).toContain('width: 1600px')
    for (let index = 0; index < 20; index++) await view.get('[aria-label="放大图片"]').trigger('click')
    expect(view.get('.image-scale').text()).toBe('400%')
    expect(view.get('[aria-label="放大图片"]').attributes('disabled')).toBeDefined()
    for (let index = 0; index < 20; index++) await view.get('[aria-label="缩小图片"]').trigger('click')
    expect(view.get('.image-scale').text()).toBe('10%')
    expect(view.get('[aria-label="缩小图片"]').attributes('disabled')).toBeDefined()
    await controls().find(button => button.text() === '适应窗口')!.trigger('click')
    expect(view.get('.image-stage').classes()).toContain('image-fit')
    await view.get('[aria-label="展开预览窗口"]').trigger('click')
    expect(view.get('section').attributes('data-expanded')).toBe('true')
    await view.setProps({ modelValue: false })
    await view.setProps({ modelValue: true, fileId: 'next' })
    await flushPromises()
    expect(view.get('.image-scale').text()).toBe('自适应')
    expect(view.get('section').attributes('data-expanded')).toBe('false')
  })
})
