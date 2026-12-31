import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { checkPublicWindowsRelease, fetchReleaseAsset, type PublicWindowsRelease, type ReleaseRequest } from './app-update-release'
import type { UpdateEngine } from './app-update-controller'

export class PublicWindowsUpdater extends EventEmitter implements UpdateEngine {
  private release: PublicWindowsRelease | null = null
  private installerPath?: string

  constructor(private currentVersion: string, private tempPath: string, private launch: (installer: string) => Promise<void>,
    private request?: ReleaseRequest) {
    super()
  }

  async checkForUpdates() {
    this.release = await checkPublicWindowsRelease(this.currentVersion, this.request)
    if (this.release) {
      this.emit('update-available', { version: this.release.version,
        releaseUrl: this.release.installer ? undefined : this.release.releaseUrl })
    } else this.emit('update-not-available')
    return true
  }

  async downloadUpdate() {
    const installer = this.release?.installer
    if (!installer) throw new Error('No verified release installer metadata')
    const directory = await mkdtemp(join(this.tempPath, 'panlite-update-'))
    const path = join(directory, installer.name)
    const hash = createHash(installer.algorithm)
    let received = 0
    let percent = 0
    this.installerPath = undefined
    const verify = new Transform({ transform: (chunk: Buffer, _encoding, callback) => {
      received += chunk.length
      if (received > installer.size) return callback(new Error('Update download is larger than the release asset'))
      hash.update(chunk)
      const next = Math.min(99, Math.floor(received / installer.size * 100))
      if (next > percent) {
        percent = next
        this.emit('download-progress', { percent })
      }
      callback(null, chunk)
    } })
    try {
      const response = await fetchReleaseAsset(installer.url, 30 * 60_000, this.request)
      if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error(`Update download failed (HTTP ${response.status})`) }
      await pipeline(response.body, verify, createWriteStream(path, { flags: 'wx' }))
      if (received !== installer.size || hash.digest('hex') !== installer.digest) throw new Error('Update checksum mismatch')
      if (process.platform === 'win32') await writeFile(`${path}:Zone.Identifier`, `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${installer.url}\r\n`)
    } catch (error) {
      await unlink(path).catch(() => {})
      await rmdir(directory).catch(() => {})
      throw error
    }
    this.installerPath = path
    this.emit('update-downloaded')
  }

  async prepareInstall() {
    if (!this.installerPath || !this.release?.installer) throw new Error('No verified update installer')
    const hash = createHash(this.release.installer.algorithm)
    for await (const chunk of createReadStream(this.installerPath)) hash.update(chunk)
    if (hash.digest('hex') !== this.release.installer.digest) throw new Error('Cached update checksum mismatch')
  }

  async quitAndInstall() {
    if (!this.installerPath) throw new Error('No verified update installer')
    await this.launch(this.installerPath)
  }
}
