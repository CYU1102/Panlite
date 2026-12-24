import { app, BrowserWindow, net, protocol } from 'electron'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { FilePreviewService } from '../../src/main/file-preview'
import { verifyMediaPlayback } from './verify-media-playback'

const profile = process.env.PANLITE_PREVIEW_SMOKE_PROFILE!
const output = process.env.PANLITE_PREVIEW_SMOKE_OUTPUT!
const mediaFixtures = process.env.PANLITE_PREVIEW_SMOKE_FIXTURES!
if (!profile || !output || !mediaFixtures) throw new Error('Isolated smoke profile, output and media fixtures are required')
app.setPath('userData', profile)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
protocol.registerSchemesAsPrivileged([{ scheme: 'panlite-preview', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

function pdfFixture(): Buffer {
  const stream = 'BT /F1 28 Tf 50 700 Td (PanLite PDF Preview Verified) Tj ET'
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`]
  let text = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(text)); text += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(text)
  text += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  text += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(text)
}

function wavFixture(): Buffer {
  const samples = 16000 * 2
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34)
  wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(Math.sin(i / 16000 * Math.PI * 440 * 2) * 4000), 44 + i * 2)
  return wav
}

app.whenReady().then(async () => {
  const service = new FilePreviewService({ tempRoot: join(profile, 'previews') })
  const assets = new Map<string, Buffer>([['document.pdf', pdfFixture()], ['audio.wav', wavFixture()]])
  const faultModes = new Map<string, 'disconnect' | 'stall' | 'healthy'>([['disconnected.wav', 'disconnect'], ['stalled.wav', 'stall']])
  const requests: Array<{ file: string; range: string; authenticated: boolean }> = []
  const server = createServer((request, response) => {
    const name = request.url!.slice(1)
    const bytes = assets.get(name) || (faultModes.has(name) ? assets.get('audio.wav') : undefined)
    const authenticated = request.headers.cookie === 'preview-fixture-auth=1'
    requests.push({ file: name, range: request.headers.range || '', authenticated })
    if (!authenticated || !bytes) { response.writeHead(403); response.end(); return }
    let start = 0, end = bytes.length - 1
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range || '')
    if (range) { start = range[1] ? Number(range[1]) : Math.max(0, bytes.length - Number(range[2])); end = range[1] && range[2] ? Math.min(Number(range[2]), end) : end }
    if (start > end) { response.writeHead(416, { 'Content-Range': `bytes */${bytes.length}` }); response.end(); return }
    response.writeHead(range ? 206 : 200, { 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', ...(range ? { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } : {}) })
    const fault = faultModes.get(name)
    if (request.method !== 'HEAD' && (fault === 'disconnect' || fault === 'stall')) {
      // Real TCP faults after valid headers and a partial body, not a mocked fetch error.
      response.write(bytes.subarray(start, Math.min(end + 1, start + 128)))
      if (fault === 'disconnect') setTimeout(() => response.destroy(), 100)
      return
    }
    response.end(request.method === 'HEAD' ? undefined : bytes.subarray(start, end + 1))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  protocol.handle('panlite-preview', request => service.handleRequest(request))
  const win = new BrowserWindow({ show: false, width: 1100, height: 850,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } })
  try {
    await win.loadURL('data:text/html,<html><body style="margin:20px;font:16px Arial;background:white"><h2>PanLite online preview runtime verification</h2><main></main></body></html>')
    const image = await win.webContents.executeJavaScript(`(() => {
      const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
      document.body.append(canvas);const context=canvas.getContext('2d');let frame=0;
      const draw=()=>{context.fillStyle='#18365c';context.fillRect(0,0,320,180);context.fillStyle='#fff';context.font='24px Arial';context.fillText('PanLite preview '+frame++,20,90)};
      draw();const image=canvas.toDataURL('image/png').split(',')[1];canvas.remove();return image;
    })()`)
    const manifest = JSON.parse(readFileSync(join(mediaFixtures, 'manifest.json'), 'utf8'))
    for (const fileName of ['video.webm', 'h264.mp4']) {
      const bytes = readFileSync(join(mediaFixtures, fileName))
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const expected = manifest.assets.find((asset: { fileName: string }) => asset.fileName === fileName)
      if (!expected || bytes.length !== expected.bytes || sha256 !== expected.sha256) throw new Error(`${fileName}: synthetic media fixture size/SHA-256 mismatch`)
      assets.set(fileName, bytes)
    }
    assets.set('image.png', Buffer.from(image, 'base64'))
    for (const [fileName, bytes] of assets) writeFileSync(join(output, `fixture-${fileName}`), bytes)
    const previews = []
    for (const fileName of assets.keys()) previews.push(await service.createSession({ accountId: 'smoke', fileId: fileName, fileName,
      fileSize: fileName === 'video.webm' ? 5 * 1024 ** 3 : assets.get(fileName)!.length },
    async () => { throw new Error('Streaming preview must not download the entire file') },
    async () => ({ url: `http://127.0.0.1:${address.port}/${fileName}`, headers: { Cookie: 'preview-fixture-auth=1' } })))
    const video = previews.find(item => item.kind === 'video')!
    const pdf = previews.find(item => item.kind === 'pdf')!
    const renderer = await win.webContents.executeJavaScript(`(async () => {
      const previews=${JSON.stringify(previews)};const results=[];const verifyPlayback=${verifyMediaPlayback.toString()};
      for(const preview of previews.filter(item=>item.kind!=='pdf')) {
        const node=document.createElement(preview.kind==='image'?'img':preview.kind);node.style.cssText='width:320px;max-height:180px;margin:8px';node.muted=true;node.controls=true;node.preload='metadata';document.querySelector('main').append(node);
        const loaded=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error(preview.fileName+' ('+preview.kind+') load timeout')),12000);node.addEventListener(preview.kind==='image'?'load':'loadedmetadata',()=>{clearTimeout(timer);resolve(true)},{once:true});node.onerror=()=>{clearTimeout(timer);reject(new Error(preview.fileName+' ('+preview.kind+') decode failure '+node.error?.code+': '+node.error?.message))}});
        node.src=preview.assetUrl;await loaded;
        if(preview.kind!=='image') {await verifyPlayback(node,preview.fileName);node.pause();node.playbackRate=1.5;
          const seeked=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error(preview.fileName+' seek timeout')),5000);node.addEventListener('seeked',()=>{clearTimeout(timer);resolve(true)},{once:true})});node.currentTime=0.7;await seeked;}
        results.push({kind:preview.kind,fileName:preview.fileName,width:node.videoWidth||node.naturalWidth||null,currentTime:node.currentTime||null,playbackRate:node.playbackRate||null,decodedFrames:node.getVideoPlaybackQuality?.().totalVideoFrames??null});
        if(preview.fileName==='h264.mp4')node.remove();
      }
      const object=document.createElement('object');object.type='application/pdf';object.data=${JSON.stringify(pdf.assetUrl)};object.style.cssText='display:block;width:100%;height:470px';document.body.append(object);return results;
    })()`)
    const range = await net.fetch(video.assetUrl!, { headers: { Range: 'bytes=10-19' } })
    const rangeBytes = Buffer.from(await range.arrayBuffer())
    if (range.status !== 206 || !rangeBytes.equals(assets.get('video.webm')!.subarray(10, 20))) throw new Error('Byte range content did not match source')
    await new Promise(resolve => setTimeout(resolve, 1800))
    const frames = win.webContents.mainFrame.framesInSubtree.map(frame => ({ url: frame.url, name: frame.name }))
    const pdfFrame = win.webContents.mainFrame.framesInSubtree.find(frame => frame.url.startsWith('chrome-extension://'))
    if (!pdfFrame) throw new Error('Native PDF viewer did not load')
    const pdfState = await pdfFrame.executeJavaScript(`(() => {const viewer=document.querySelector('pdf-viewer');return {loaded:viewer?.loadProgress, state:viewer?.loadState, pageCount:viewer?.docLength, body:document.body.innerText.slice(0,200), elements:[...document.querySelectorAll('*')].map(node=>node.tagName).slice(-8)}})()`)
    await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
    await new Promise(resolve => setTimeout(resolve, 500))
    writeFileSync(join(output, 'preview.png'), (await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG())
    const revoked = previews[0]
    service.cleanupSession(revoked.sessionId)
    const gone = await net.fetch(revoked.assetUrl!)
    if (gone.status !== 404) throw new Error('Closed preview URL was not revoked')
    const failures = []
    for (const fileName of faultModes.keys()) {
      const createFaultSession = () => service.createSession({ accountId: 'smoke', fileId: fileName, fileName },
        async () => { throw new Error('Fault recovery must remain streaming') },
        async () => ({ url: `http://127.0.0.1:${address.port}/${fileName}`, headers: { Cookie: 'preview-fixture-auth=1' } }))
      const failed = await createFaultSession()
      const began = Date.now()
      let headerMs: number | undefined
      let receivedBytes = 0
      let interrupted = false
      const watchdog = new AbortController()
      const watchdogTimer = setTimeout(() => watchdog.abort(), 36_000)
      try {
        const response = await net.fetch(failed.assetUrl!, { signal: watchdog.signal })
        headerMs = Date.now() - began
        if (response.status !== 200 || !response.body) throw new Error('Fault fixture did not deliver its valid response headers')
        const reader = response.body.getReader()
        while (true) {
          const part = await reader.read()
          if (part.done) break
          receivedBytes += part.value.length
        }
      } catch { interrupted = true }
      finally { clearTimeout(watchdogTimer) }
      const elapsedMs = Date.now() - began
      if (!interrupted || watchdog.signal.aborted || !receivedBytes || headerMs === undefined) throw new Error(`${fileName} was not interrupted by the real preview bridge after receiving data`)
      if (fileName === 'stalled.wav' && (elapsedMs < 29_000 || elapsedMs > 35_000)) throw new Error('The stalled read did not expire at the production 30-second timeout')
      service.cleanupSession(failed.sessionId)
      if ((await net.fetch(failed.assetUrl!)).status !== 404) throw new Error('Failed session remained accessible after close')
      faultModes.set(fileName, 'healthy')
      const recovered = await createFaultSession()
      if (recovered.sessionId === failed.sessionId) throw new Error('Recovery reused the failed preview session')
      const recoveredResponse = await net.fetch(recovered.assetUrl!, { headers: { Range: 'bytes=10-19' } })
      if (recoveredResponse.status !== 206 || !Buffer.from(await recoveredResponse.arrayBuffer()).equals(assets.get('audio.wav')!.subarray(10, 20))) throw new Error('Recovered byte range did not match source')
      const playback = await win.webContents.executeJavaScript(`(async () => {
        const verifyPlayback=${verifyMediaPlayback.toString()};
        const node=document.createElement('audio');node.muted=true;node.preload='metadata';document.body.append(node);
        try {
          const loaded=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Recovery metadata timeout')),5000);node.onloadedmetadata=()=>{clearTimeout(timer);resolve(true)};node.onerror=()=>{clearTimeout(timer);reject(new Error('Recovery media error'))}});
          node.src=${JSON.stringify(recovered.assetUrl)};await loaded;await verifyPlayback(node,${JSON.stringify(fileName)});node.pause();
          const seeked=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Recovery seek timeout')),5000);node.onseeked=()=>{clearTimeout(timer);resolve(true)}});node.currentTime=0.7;await seeked;
          return {currentTime:node.currentTime, playable:true, seeked:true};
        } finally {node.pause();node.removeAttribute('src');node.load();node.remove()}
      })()`)
      service.cleanupSession(recovered.sessionId)
      failures.push({ scenario: fileName === 'stalled.wav' ? 'read-timeout' : 'connection-dropped', headerMs, receivedBytes, elapsedMs,
        interrupted, recoveredWithNewSession: true, recoveredRangeExact: true, playback })
    }
    if (requests.some(request => !request.authenticated)) throw new Error('Authentication header was lost')
    writeFileSync(join(output, 'report.json'), JSON.stringify({ electron: process.versions.electron, scope: 'Isolated local synthetic authenticated server; no real cloud account or private files accessed',
      fixtureSource: 'checked-in synthetic VP8/WebM and H.264/MP4', fixtureManifest: manifest, renderer, failures,
      range: { status: range.status, exactBytes: true }, revokedStatus: gone.status, pdfState, frames, requests }, null, 2))
  } finally {
    service.cleanupAll(); win.destroy(); server.closeAllConnections(); server.close(); app.quit()
  }
}).catch(error => { writeFileSync(join(output, 'error.txt'), error instanceof Error ? error.stack || error.message : String(error)); console.error(error); app.exit(1) })
