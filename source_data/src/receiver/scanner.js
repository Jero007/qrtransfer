// Decode the next image while the previous result is being saved.
// Keep at most one waiting result so a slow write cannot queue stale video.
export function startScanner(video, createDecoder, receive, fail, getStats) {
  const canvas = video.ownerDocument.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const worker = createDecoder()
  const useVideoClock = typeof video.requestVideoFrameCallback === 'function'
  let callback = 0,
    lastTime = -1,
    reading = false,
    writing = false,
    stopped = false,
    pending,
    frameStats

  function stop() {
    stopped = true
    if (useVideoClock) video.cancelVideoFrameCallback(callback)
    else cancelAnimationFrame(callback)
    worker.terminate()
  }

  function schedule() {
    callback = useVideoClock
      ? video.requestVideoFrameCallback(capture)
      : requestAnimationFrame(capture)
  }

  function capture(_, metadata) {
    if (stopped) return
    schedule()
    if (video.readyState < 2) return
    if (!useVideoClock && lastTime === video.currentTime) return
    lastTime = video.currentTime
    const stats = getStats?.()
    if (stats?.detailed) stats.videoFrame(metadata?.presentedFrames)
    if (reading || pending) return
    const { videoWidth: w, videoHeight: h } = video
    const side = Math.min(w, h)
    if (side < 1) return
    const length = Math.min(720, side)
    if (canvas.width !== length || canvas.height !== length) canvas.width = canvas.height = length
    reading = true
    frameStats = stats
    const measure = !!stats?.detailed
    const start = measure ? performance.now() : 0
    try {
      // Match the square preview's centered object-fit: cover crop.
      ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, length, length)
      const image = ctx.getImageData(0, 0, length, length)
      worker.postMessage({ image, measure }, [image.data.buffer])
      if (measure) stats.captured(performance.now() - start)
    } catch (e) {
      fail(e)
    }
  }

  async function drain() {
    if (writing) return
    writing = true
    try {
      while (pending && !stopped) {
        const { frame } = pending
        pending = undefined
        await receive(frame)
      }
    } catch (e) {
      if (!stopped) fail(e)
    } finally {
      writing = false
    }
  }

  worker.onerror = () => {
    if (!stopped) fail('无法加载解码器，请联网刷新接收端。')
  }
  worker.onmessage = ({ data }) => {
    if (stopped) return
    if (data.error) return fail(data.error)
    frameStats?.decoded(data.frame, data.decodeMs)
    reading = false
    pending = data
    drain()
  }
  try {
    schedule()
    return stop
  } catch (e) {
    stop()
    throw e
  }
}
