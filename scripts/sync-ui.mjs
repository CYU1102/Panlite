import fs from 'node:fs'
import path from 'node:path'

// 两版本逐字节同源的共享 UI 文件清单（版本差异仅存在于 src/renderer/edition.ts）
const SHARED_UI_FILES = [
  'src/renderer/navigation.ts',
  'src/renderer/styles/tokens.css',
  'src/renderer/stores/app.ts',
  'src/renderer/App.vue',
  'src/renderer/components/SideMenu.vue',
  'src/renderer/components/StatusBar.vue',
  'src/renderer/components/TopBar.vue',
  'src/renderer/components/CommandPalette.vue',
  'src/renderer/components/AiProviderDialog.vue',
  'src/renderer/components/AiCloudFilePickerDialog.vue',
  'src/renderer/components/ui/PlPageHeader.vue',
  'src/renderer/components/ui/PlStatCard.vue',
  'src/renderer/components/ui/PlEmptyState.vue',
  'src/renderer/components/ui/PlSkeleton.vue',
  'scripts/sync-ui.mjs',
]

const mode = process.argv.includes('--sync') ? 'sync' : 'check'
const sourceRoot = path.resolve(process.argv[3] && !process.argv[3].startsWith('-') ? process.argv[3] : 'd:/27199/Documents/PanLite-Thesis')
const targetRoot = path.resolve(process.argv[4] && !process.argv[4].startsWith('-') ? process.argv[4] : 'd:/27199/Documents/PanLite')

let drifted = 0
for (const rel of SHARED_UI_FILES) {
  const src = path.join(sourceRoot, rel)
  const dst = path.join(targetRoot, rel)
  const srcContent = fs.readFileSync(src)
  const dstContent = fs.existsSync(dst) ? fs.readFileSync(dst) : null
  if (!dstContent || !srcContent.equals(dstContent)) {
    drifted++
    if (mode === 'sync') {
      fs.mkdirSync(path.dirname(dst), { recursive: true })
      fs.writeFileSync(dst, srcContent)
      console.log(`SYNCED: ${rel}`)
    } else {
      console.log(`DRIFT:  ${rel}`)
    }
  }
}

if (mode === 'check') {
  if (drifted > 0) {
    console.error(`\n${drifted} shared UI file(s) drifted between editions.`)
    process.exit(1)
  }
  console.log(`OK: All ${SHARED_UI_FILES.length} shared UI files are in sync.`)
} else {
  console.log(`\nSynced ${drifted} shared UI file(s) from ${sourceRoot} to ${targetRoot}.`)
}
