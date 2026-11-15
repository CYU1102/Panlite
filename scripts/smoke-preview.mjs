import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import electron from 'electron'

const root = resolve(import.meta.dirname, '..')
const outputRoot = resolve(root, 'output/preview-smoke')
await mkdir(outputRoot, { recursive: true })
// Keep each run's inputs and errors together, including concurrent or failed runs.
const output = await mkdtemp(join(outputRoot, 'run-'))
const profile = await mkdtemp(join(tmpdir(), 'panlite-preview-smoke-'))
const entry = join(output, 'main.cjs')
const startedAt = new Date().toISOString()
const env = { ...process.env, PANLITE_PREVIEW_SMOKE_PROFILE: profile, PANLITE_PREVIEW_SMOKE_OUTPUT: output,
  PANLITE_PREVIEW_SMOKE_FIXTURES: resolve(root, 'scripts/fixtures/preview-media') }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
let result
let childRunning = false
let childPid
let cleanupFailure
console.log(`Preview smoke artifacts: ${output}`)
try {
  await build({ entryPoints: [resolve(root, 'scripts/fixtures/preview-smoke.ts')], outfile: entry,
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent' })
  await new Promise((resolveRun, reject) => {
    const child = spawn(electron, [entry], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    childPid = child.pid
    childRunning = childPid !== undefined
    let diagnostic = ''
    let timedOut = false
    let code = null
    let signal = null
    let stdioClosed = false
    let settled = false
    let exitGrace
    const collect = chunk => { diagnostic = (diagnostic + chunk).slice(-12000) }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    const finish = error => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearTimeout(exitGrace)
      result = { code, signal, timedOut, stdioClosed, diagnostic }
      if (error) reject(error)
      else if (timedOut) reject(new Error(`Preview smoke timed out\n${diagnostic}`))
      else if (code === 0) resolveRun()
      else reject(new Error(`Preview smoke exited ${code}\n${diagnostic}`))
    }
    const timer = setTimeout(() => {
      timedOut = true
      exitGrace = setTimeout(() => finish(), 3000)
      if (childRunning) child.kill()
    }, 55000)
    child.once('error', finish)
    child.once('exit', (exitCode, exitSignal) => {
      childRunning = false
      code = exitCode
      signal = exitSignal
    })
    // exit can precede the last output from child stdio streams.
    // Keep the total deadline active until close so those pipes cannot hang a run.
    child.once('close', (exitCode, exitSignal) => {
      code = exitCode
      signal = exitSignal
      stdioClosed = true
      finish()
    })
  })
  console.log(await readFile(join(output, 'report.json'), 'utf8'))
} catch (error) {
  await writeFile(join(output, 'runner-error.txt'), error.stack || String(error))
  throw error
} finally {
  let profileCleanup = 'retained-child-not-exited'
  let cleanupError
  if (!childRunning) {
    try {
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      profileCleanup = 'removed'
    } catch (error) {
      profileCleanup = 'failed'
      cleanupError = error
    }
  }
  await writeFile(join(output, 'run.json'), JSON.stringify({ startedAt, finishedAt: new Date().toISOString(), electron, output,
    childPid, profile, profileCleanup, cleanupError: cleanupError?.stack, result }, null, 2))
  if (childRunning) console.error(`Preview child ${childPid} has not exited; retained test profile: ${profile}`)
  if (cleanupError) {
    console.error(`Preview profile cleanup failed: ${cleanupError.message}`)
    cleanupFailure = cleanupError
  }
}
if (cleanupFailure) throw cleanupFailure
