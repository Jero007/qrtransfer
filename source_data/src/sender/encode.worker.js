import { K } from '../core/raptor.js'
import { hashFile, crc32, pack, schedule, repairSchedule, describe } from '../core/protocol.js'
import { matrix } from '../core/qr.js'

let meta, file, cursor, source, checksum, current
self.onmessage = async ({ data }) => {
  try {
    if (data.file) {
      file = data.file
      const hash = await hashFile(file, (progress) => postMessage({ progress }))
      meta = describe(file.name, file.size, hash, data.width)
      postMessage({ meta })
      return
    }
    if (data.start !== undefined) {
      const seed = crypto.getRandomValues(new Uint32Array(1))[0]
      cursor = data.selected
        ? repairSchedule(meta, data.selected, seed)
        : schedule(meta, data.start, false, seed, data.fast)
    }
    const { b, isi, round } = cursor.next().value
    if (current !== b) {
      const size = K * meta.width
      source = new Uint8Array(await file.slice(b * size, (b + 1) * size).arrayBuffer())
      checksum = crc32(source)
      current = b
    }
    const bits = matrix(pack(meta, b, isi, source, checksum))
    postMessage({ frame: { b, round, isi, bits } }, [bits.buffer])
  } catch (e) {
    postMessage({ error: String(e.message || e) })
  }
}
