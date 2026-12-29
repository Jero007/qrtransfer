import { readQR } from '../core/read.js'
import { hashFile, unpack } from '../core/protocol.js'

self.onmessage = async ({ data }) => {
  try {
    if (data.file) {
      const hash = await hashFile(data.file, (progress) => postMessage({ progress }))
      postMessage({ hash })
    } else {
      postMessage({ frames: data.images.map((image) => unpack(readQR(image))).filter(Boolean) })
    }
  } catch (e) {
    postMessage({ error: String(e.message || e) })
  }
}
