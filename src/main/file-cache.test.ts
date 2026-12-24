import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { IPC_CHANNELS } from '../shared/constants'
import type { FileListResult } from '../shared/types'
import { clearFilesCache, fileCache, getCachedParentIdsForFiles, getDb, getSearchHistory, initDatabase, insertAccount, invalidateFilesCacheParents } from './db'
import { registerFilesIpcHandlers } from './ipc/files'
import type { IpcRegistrar } from './ipc/types'

const env = vi.hoisted(() => ({ directory: '' }))
const adapter = vi.hoisted(() => ({ searchFiles: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => env.directory } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../adapters/registry', () => ({ getAdapter: () => adapter }))
vi.mock('./task-runner', () => ({ createAndEnqueueTask: vi.fn() }))
vi.mock('./file-preview', () => ({ FilePreviewService: class {}, registerFilePreviewIpc: vi.fn() }))
vi.mock('./preview-download', () => ({ downloadPreviewSource: vi.fn() }))
vi.mock('./ipc/account-mapping', () => ({ dbAccountToDriveAccount: (row: { id: string; platform: string }) => row }))

const account = { id: 'account-1', platform: 'webdav' } as const
const parentId = 'docs'

function listing(ids: string[], hasMore = false): FileListResult {
  return { parentId, hasMore, files: ids.map(id => ({
    id, parentId, name: id, isDir: false, size: 1, createdAt: 1, updatedAt: 1, platform: account.platform, accountId: account.id,
  })) }
}

function delayedListing() {
  let resolve!: (list: FileListResult) => void
  const promise = new Promise<FileListResult>(done => { resolve = done })
  return { promise, resolve }
}

beforeAll(() => {
  env.directory = mkdtempSync(join(tmpdir(), 'panlite-file-cache-'))
  vi.useFakeTimers()
  initDatabase()
  vi.clearAllTimers()
  vi.useRealTimers()
  insertAccount({ id: account.id, platform: account.platform, nickname: 'fixture', login_type: 'password',
    encrypted_credential: 'opaque-fixture', user_agent: null, bind_machine: 1,
    status: 'active', created_at: 1, updated_at: 1, last_check_at: null })
})

it('uses the same file filter and history count for online and cached IPC search results', async () => {
  const handlers = new Map<string, Parameters<IpcRegistrar['handle']>[1]>()
  registerFilesIpcHandlers({ handle: (channel, handler) => { handlers.set(channel, handler) } })
  const search = handlers.get(IPC_CHANNELS.FILE_SEARCH)!
  const event = {} as IpcMainInvokeEvent
  adapter.searchFiles.mockResolvedValueOnce(listing(['notes.MD', 'image.png']).files)
  const options = { fileTypes: ['document'] }
  expect(await search(event, account.id, 'fixture', options)).toMatchObject({
    success: true, fromCache: false, files: [{ id: 'notes.MD' }],
  })
  expect(getSearchHistory(account.id)).toMatchObject([{ keyword: 'fixture', result_count: 1 }])
  expect(await search(event, account.id, 'fixture', options)).toMatchObject({
    success: true, fromCache: true, files: [{ id: 'notes.MD' }],
  })
  expect(adapter.searchFiles).toHaveBeenCalledOnce()
  expect(getSearchHistory(account.id)).toMatchObject([{ keyword: 'fixture', result_count: 1 }])
})

beforeEach(() => { clearFilesCache(account.id) })

afterAll(() => {
  getDb().close()
  rmSync(env.directory, { recursive: true, force: true })
})

describe('directory cache snapshots', () => {
  it('keeps the latest request when the previous request finishes last', async () => {
    const slow = delayedListing()
    const first = fileCache.refresh(account, parentId, () => slow.promise)
    await fileCache.refresh(account, parentId, async () => listing(['new']))
    slow.resolve(listing(['old']))
    await first
    expect(fileCache.read(account, parentId)?.files.map(file => file.id)).toEqual(['new'])
  })

  it('discards an in-flight directory result after invalidation and still caches an unrelated directory', async () => {
    const slow = delayedListing()
    const listingInFlight = fileCache.refresh(account, parentId, () => slow.promise)
    const otherDir = fileCache.refresh(account, 'other', () => slow.promise)
    invalidateFilesCacheParents(account.id, [parentId])
    slow.resolve(listing(['before-delete']))
    await Promise.all([listingInFlight, otherDir])
    expect(fileCache.read(account, parentId)).toBeNull()
    expect(fileCache.read(account, 'other')?.files.map(file => file.id)).toEqual(['before-delete'])
  })

  it('discards a pending read after the entire account cache is cleared', async () => {
    const slow = delayedListing()
    const pending = fileCache.refresh(account, parentId, () => slow.promise)
    clearFilesCache(account.id)
    slow.resolve(listing(['from-deleted-account']))
    await pending
    expect(fileCache.read(account, parentId)).toBeNull()
  })

  it('keeps a complete snapshot when the provider returns a partial result', async () => {
    const complete = listing(['a', 'b'])
    await fileCache.refresh(account, parentId, async () => complete)
    const partial = listing(['a'], true)
    expect(await fileCache.refresh(account, parentId, async () => partial)).toEqual(partial)
    expect(fileCache.read(account, parentId, 'offline')).toMatchObject({ ...complete, cached: true, offlineReason: 'offline' })
  })

  it('finds cached parents when the selection exceeds SQLite’s bind parameter limit', async () => {
    await fileCache.refresh(account, parentId, async () => listing(['selected']))
    const ids = Array.from({ length: 100_000 }, (_, index) => `file-${index}`)
    ids.push('selected')
    expect(getCachedParentIdsForFiles(account.id, ids)).toEqual([parentId])
  })

  it('distinguishes an empty snapshot from a cache miss and legacy rows from a complete snapshot', async () => {
    expect(fileCache.read(account, parentId)).toBeNull()
    await fileCache.refresh(account, parentId, async () => listing([]))
    expect(fileCache.read(account, parentId)).toMatchObject({ files: [], hasMore: false, cached: true })

    getDb().prepare(`INSERT INTO files_cache (id, account_id, platform, file_id, parent_id, filename, updated_at)
      VALUES ('legacy-row', ?, ?, 'x', 'legacy-dir', 'x', 5)`).run(account.id, account.platform)
    expect(fileCache.read(account, 'legacy-dir')).toMatchObject({ files: [{ id: 'x' }], hasMore: true, cacheTime: 5 })
  })
})
