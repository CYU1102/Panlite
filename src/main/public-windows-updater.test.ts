import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AppUpdateController } from './app-update-controller'
import { PublicWindowsUpdater } from './public-windows-updater'

const bytes = Buffer.from('PanLite synthetic installer bytes')
const digest = createHash('sha256').update(bytes).digest('hex')
const assetName = 'PanLite-Setup-0.3.0.exe'
const source = `https://github.com/CYU1102/Panlite/releases/download/v0.3.0/${assetName}`
const launch = vi.fn(async (_installer: string) => {})
let workspace: string

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'panlite-updater-test-'))
  launch.mockClear()
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(workspace, { recursive: true, force: true })
})

function fixture(payload: Uint8Array, confirm = async () => true, redirect = 'https://release-assets.githubusercontent.com/fixture') {
  const fetch = vi.fn(async (url: string | URL) => {
    if (String(url).startsWith('https://api.github.com/')) return Response.json({ tag_name: 'v0.3.0', assets: [
      { name: assetName, size: bytes.length, digest: `sha256:${digest}` },
    ] })
    expect(String(url)).toBe(source)
    return Object.defineProperty(new Response(new Uint8Array(payload)), 'url', { value: redirect })
  })
  vi.stubGlobal('fetch', fetch)
  const engine = new PublicWindowsUpdater('0.2.3', workspace, launch)
  const controller = new AppUpdateController(engine, vi.fn(), () => false, confirm)
  return { controller, fetch }
}

it('downloads the public installer, verifies it and launches the verified local file only after confirmation', async () => {
  const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const { controller } = fixture(bytes, confirm)
  expect((await controller.check()).state).toMatchObject({ phase: 'available', version: '0.3.0' })
  expect((await controller.download()).state).toMatchObject({ phase: 'downloaded', percent: 100 })
  expect(launch).not.toHaveBeenCalled()
  expect((await controller.install()).state.phase).toBe('downloaded')
  expect(launch).not.toHaveBeenCalled()
  expect((await controller.install()).state.phase).toBe('installing')
  const [localPath] = launch.mock.calls[0]
  expect(await readFile(localPath)).toEqual(bytes)
  if (process.platform === 'win32') expect(await readFile(`${localPath}:Zone.Identifier`, 'utf8')).toContain('ZoneId=3')
})

it('rejects corrupted downloads and removes their temporary files', async () => {
  const corrupt = Buffer.from(bytes)
  corrupt[0] ^= 1
  const { controller } = fixture(corrupt)
  await controller.check()
  expect((await controller.download()).state.phase).toBe('error')
  expect(await readdir(workspace)).toEqual([])
  expect(launch).not.toHaveBeenCalled()
})

it('does not save an installer returned from an unexpected host', async () => {
  const { controller, fetch } = fixture(bytes, undefined, 'https://example.test/untrusted')
  await controller.check()
  expect((await controller.download()).state.phase).toBe('error')
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(await readdir(workspace)).toEqual([])
})

it('rechecks the cached installer after confirmation and refuses a changed file', async () => {
  const { controller } = fixture(bytes)
  await controller.check()
  expect((await controller.download()).success).toBe(true)
  const [directory] = await readdir(workspace)
  await writeFile(join(workspace, directory, assetName), 'changed file')
  expect((await controller.install()).state.phase).toBe('error')
  expect(launch).not.toHaveBeenCalled()
})
