import { load } from 'js-yaml'

const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
const RELEASE_API = 'https://api.github.com/repos/CYU1102/Panlite/releases/latest'
const RELEASES = 'https://github.com/CYU1102/Panlite/releases'
const UPDATE_HOSTS = new Set(['api.github.com', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'])

export type ReleaseRequest = (url: string, options: RequestInit) => Promise<Response>

export interface PublicWindowsRelease {
  version: string
  releaseUrl: string
  installer?: { name: string; url: string; size: number; algorithm: 'sha256' | 'sha512'; digest: string }
}

function isNewer(version: string, currentVersion: string) {
  const [currentCore] = currentVersion.split(/[+-]/)
  const current = currentCore.split('.').map(Number)
  const difference = version.split('.').map((part, index) => Number(part) - current[index]).find(value => value !== 0)
  return difference === undefined ? currentVersion.split('+')[0].includes('-') : difference > 0
}

export function isUpdateRequestUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return url.protocol === 'https:' && UPDATE_HOSTS.has(url.host) && !url.username && !url.password
}

export async function fetchReleaseAsset(source: string, timeout: number, request: ReleaseRequest = fetch): Promise<Response> {
  if (!isUpdateRequestUrl(source)) throw new Error('Unexpected Windows update download host')
  const response = await request(source, { redirect: 'follow', signal: AbortSignal.timeout(timeout) })
  if (response.url && !isUpdateRequestUrl(response.url)) {
    await response.body?.cancel()
    throw new Error('Unexpected Windows update download host')
  }
  return response
}

async function checkPublicReleaseFeed(currentVersion: string, request: ReleaseRequest): Promise<PublicWindowsRelease | null> {
  const response = await fetchReleaseAsset(`${RELEASES}/latest/download/latest.yml`, 15_000, request)
  if (response.status === 404) { await response.body?.cancel(); return null }
  if (!response.ok) throw new Error(`Could not read the latest update feed (HTTP ${response.status})`)
  const feed = load(await response.text()) as { version?: string; files?: { url: string; size: number; sha512: string }[] } | undefined
  const version = feed?.version
  if (typeof version !== 'string' || !VERSION.test(version) || !isNewer(version, currentVersion)) return null
  const tag = `v${version}`
  const name = `PanLite-Setup-${version}.exe`
  const asset = feed?.files?.find(file => file.url === name)
  if (!asset) return null
  const validHash = /^[A-Za-z0-9+/]{86}==$/.test(asset.sha512)
  const installer = validHash && Number.isSafeInteger(asset.size) && asset.size > 0
    ? { name, url: `${RELEASES}/download/${tag}/${name}`, size: asset.size,
      algorithm: 'sha512' as const, digest: Buffer.from(asset.sha512, 'base64').toString('hex') }
    : undefined
  return { version, releaseUrl: `${RELEASES}/tag/${tag}`, ...(installer && { installer }) }
}

export async function checkPublicWindowsRelease(currentVersion: string, request: ReleaseRequest = fetch): Promise<PublicWindowsRelease | null> {
  const response = await request(RELEASE_API, {
    headers: { Accept: 'application/vnd.github+json' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  if (response.status === 403 || response.status === 429) {
    await response.body?.cancel()
    return checkPublicReleaseFeed(currentVersion, request)
  }
  if (!response.ok) throw new Error(`Update release check failed (HTTP ${response.status})`)
  const release: { tag_name?: unknown; prerelease?: boolean; draft?: boolean; assets?: { name: string; size: number; digest?: string }[] } = await response.json()
  if (release.draft || release.prerelease || typeof release.tag_name !== 'string') return null
  const tag = release.tag_name
  const version = tag.replace(/^v/, '')
  if (!VERSION.test(version) || !isNewer(version, currentVersion)) return null
  const asset = release.assets?.find(asset => asset.name === `PanLite-Setup-${version}.exe`)
  if (!asset) return null
  const sha256 = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest ?? '')?.[1].toLowerCase()
  const installer = sha256 && Number.isSafeInteger(asset.size) && asset.size > 0
    ? { name: asset.name, url: `${RELEASES}/download/${tag}/${asset.name}`, size: asset.size, algorithm: 'sha256' as const, digest: sha256 }
    : undefined
  return { version, releaseUrl: `${RELEASES}/tag/${tag}`, ...(installer && { installer }) }
}
