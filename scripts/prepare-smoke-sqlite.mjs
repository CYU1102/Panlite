import { cp, copyFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)

// Keep an optional packaged binding isolated from other tests and the app.
export async function prepareSmokeSqlite(isolated) {
  const source = dirname(require.resolve('better-sqlite3/package.json'))
  const target = join(isolated, 'node_modules/better-sqlite3')
  await cp(join(source, 'lib'), join(target, 'lib'), { recursive: true })
  await copyFile(join(source, 'package.json'), join(target, 'package.json'))
  await cp(join(source, 'prebuilds'), join(target, 'prebuilds'), { recursive: true })
  if (process.env.PANLITE_ELECTRON_SQLITE_BINDING) {
    const binding = join(target, 'build/Release/better_sqlite3.node')
    await cp(process.env.PANLITE_ELECTRON_SQLITE_BINDING, binding)
  }
}
