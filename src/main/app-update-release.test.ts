import { afterEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { checkPublicWindowsRelease } from './app-update-release'

afterEach(() => vi.unstubAllGlobals())

it('accepts a newer stable Windows release and constructs the official page URL', async () => {
  const fetchRelease = vi.fn(async () => Response.json({ tag_name: 'v0.2.10', html_url: 'https://example.test/not-used',
    assets: [{ name: 'PanLite-Setup-0.2.10.exe' }] }))
  vi.stubGlobal('fetch', fetchRelease)
  await expect(checkPublicWindowsRelease('0.2.9')).resolves.toEqual({
    version: '0.2.10', releaseUrl: 'https://github.com/CYU1102/Panlite/releases/tag/v0.2.10',
  })
  expect(fetchRelease).toHaveBeenCalledWith('https://api.github.com/repos/CYU1102/Panlite/releases/latest', expect.objectContaining({ redirect: 'error' }))
})

it('uses the versioned release feed during an API rate limit', async () => {
  const hash = createHash('sha512').update('fixture').digest()
  const feed = Object.defineProperty(new Response(`version: 0.3.0\nfiles:\n  - url: PanLite-Setup-0.3.0.exe\n    size: 7\n    sha512: ${hash.toString('base64')}\n`),
    'url', { value: 'https://release-assets.githubusercontent.com/fixture-feed' })
  const fetchRelease = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(feed)
  vi.stubGlobal('fetch', fetchRelease)
  await expect(checkPublicWindowsRelease('0.2.3')).resolves.toMatchObject({
    version: '0.3.0', installer: { url: 'https://github.com/CYU1102/Panlite/releases/download/v0.3.0/PanLite-Setup-0.3.0.exe',
      algorithm: 'sha512', digest: hash.toString('hex'), size: 7 },
  })
  expect(String(fetchRelease.mock.calls[1][0])).toBe('https://github.com/CYU1102/Panlite/releases/latest/download/latest.yml')
})

it.each([
  { tag_name: 'v0.2.2', assets: [{ name: 'PanLite-Setup-0.2.2.exe' }] },
  { tag_name: 'v0.2.3', assets: [{ name: 'PanLite-Setup-0.2.3.exe' }] },
  { tag_name: 'v0.3.0', assets: [{ name: 'PanLite-0.3.0-arm64.dmg' }] },
  { tag_name: 'v0.3.0', draft: true, assets: [{ name: 'PanLite-Setup-0.3.0.exe' }] },
  { tag_name: 'v0.3.0', prerelease: true, assets: [{ name: 'PanLite-Setup-0.3.0.exe' }] },
])('ignores releases without an eligible Windows installer', async release => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(release)))
  await expect(checkPublicWindowsRelease('0.2.3')).resolves.toBeNull()
})
