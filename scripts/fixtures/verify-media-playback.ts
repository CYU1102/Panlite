/** Runs in the smoke renderer; wait for actual playback, not a fixed sleep. */
export async function verifyMediaPlayback(media: HTMLMediaElement, fileName: string): Promise<void> {
  const initialTime = media.currentTime
  const deadline = performance.now() + 5000
  let timer: ReturnType<typeof setTimeout> | undefined
  const progress = new Promise<void>((resolve, reject) => {
    const check = () => {
      if (media.error) {
        reject(new Error(`decode failure ${media.error.code}: ${media.error.message}`))
        return
      }
      const video = media.tagName === 'VIDEO' ? media as HTMLVideoElement : undefined
      const decoded = !video || (video.videoWidth > 0 && video.videoHeight > 0 && video.getVideoPlaybackQuality().totalVideoFrames > 0)
      if (media.currentTime > initialTime && decoded) resolve()
      else if (performance.now() >= deadline) reject(new Error('playback did not advance with decoded media within 5000ms'))
      else timer = setTimeout(check, 25)
    }
    check()
  })
  try {
    await Promise.all([media.play(), progress])
  } catch (error) {
    throw new Error(`${fileName}: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timer)
  }
}
