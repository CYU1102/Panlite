import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { verifySqlite } from './rebuild-native.mjs'

// Forked fixtures and Electron can now share the same Node-API prebuild.
verifySqlite('node')
const require = createRequire(import.meta.url)
const vitest = join(dirname(require.resolve('vitest/package.json')), 'vitest.mjs')
process.chdir(join(import.meta.dirname, '..'))
process.argv.splice(1, 1, vitest, 'run')
await import(pathToFileURL(vitest).href)
