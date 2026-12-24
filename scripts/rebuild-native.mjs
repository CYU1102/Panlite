import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')

// better-sqlite3 13 ships one Node-API binary per platform/architecture.
// Check the selected runtime without replacing files used by other processes.
export function verifySqlite(target) {
  if (target !== 'node' && target !== 'electron') {
    throw new Error('Usage: node scripts/rebuild-native.mjs <node|electron>')
  }
  const executable = target === 'electron' ? require('electron') : process.execPath
  const probe = spawnSync(executable, ['-e', `
    const Database = require('better-sqlite3')
    const db = new Database(':memory:')
    db.exec('CREATE VIRTUAL TABLE probe USING fts5(body)')
    console.log(db.prepare('SELECT sqlite_version() AS version').get().version)
    db.close()
  `], {
    cwd: root,
    env: target === 'electron' ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env,
    encoding: 'utf8', timeout: 30_000, windowsHide: true,
  })
  if (probe.status !== 0) {
    throw new Error(`SQLite failed in ${target} (${process.platform}-${process.arch}). Check the installed better-sqlite3 prebuild.\n${probe.error || probe.stderr || probe.stdout}`)
  }
  console.log(`SQLite ${probe.stdout.trim()} with FTS5 verified in ${target}`)
}

if (import.meta.main) verifySqlite(process.argv[2])
