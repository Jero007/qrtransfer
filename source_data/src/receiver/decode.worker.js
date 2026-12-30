import { readQR } from '../core/read.js'
import { hashFile, unpack } from '../core/protocol.js'

self.onmessage = async ({ data }) => {
  try {
    if (data.file) {
      const hash = await hashFile(data.file, (progress) => postMessage({ progress }))
      postMessage({ hash })
    } else {
      const start = data.measure ? performance.now() : 0
      const frame = unpack(readQR(data.image))
      postMessage({ frame, decodeMs: data.measure ? performance.now() - start : undefined })
    }
  } catch (e) {
    postMessage({ error: String(e.message || e) })
  }
}
