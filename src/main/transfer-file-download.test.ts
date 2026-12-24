import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))
import { verifyDownloadedFile } from './transfer-file-download'

const directories: string[] = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })

describe('downloaded file verification', () => {
  it('accepts a matching hash and rejects incorrect size or content evidence', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'panlite-integrity-test-'))
    directories.push(directory)
    const file = join(directory, 'file.bin')
    writeFileSync(file, 'original')
    const hash = createHash('sha256').update('original').digest('hex').toUpperCase()
    await expect(verifyDownloadedFile(file, 8, { algorithm: 'sha256', value: hash })).resolves.toBeUndefined()
    await expect(verifyDownloadedFile(file, 9)).rejects.toThrow('大小不匹配')
    writeFileSync(file, 'changed!')
    await expect(verifyDownloadedFile(file, 8, { algorithm: 'sha256', value: hash })).rejects.toThrow('哈希不匹配')
  })
})
