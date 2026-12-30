import CryptoJS from 'crypto-js/core.js'
import 'crypto-js/lib-typedarrays.js'
import 'crypto-js/sha256.js'
import { K, encode, recover } from './raptor.js'

// Widths must be at least 128 bytes apart: the name is 1..128 bytes.
// The 1152-byte profile still fits QR version 30-M at maximum name length.
export const widths = [256, 512, 1024, 1152]
export const limit = 512 * 1024 ** 2
export const blocks = (m) => Math.max(1, Math.ceil(m.size / (K * m.width)))
export const blockBytes = (m, b) => Math.min(m.width * K, m.size - b * m.width * K)
export const count = (m, b) => Math.max(1, Math.ceil(blockBytes(m, b) / m.width))
const magic = 0x51544601 // QTF, revision 1
const header = 52
const hex = (bytes) => Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('')
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0)
  return i
})
export function crc32(bytes) {
  let crc = 0xffffffff
  for (const v of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ v) & 255]
  return ~crc >>> 0
}

export async function hashFile(file, progress = () => {}) {
  const hash = CryptoJS.algo.SHA256.create()
  const step = 512 * 1024
  for (let pos = 0; pos < file.size; pos += step) {
    const data = await file.slice(pos, pos + step).arrayBuffer()
    hash.update(CryptoJS.lib.WordArray.create(data))
    progress((pos + data.byteLength) / file.size)
  }
  return hash.finalize().toString()
}

export function describe(name, size, hash, width) {
  if (
    !widths.includes(width) ||
    size > limit ||
    !Number.isInteger(size) ||
    size < 0 ||
    !/^[0-9a-f]{64}$/.test(hash)
  )
    throw Error('文件参数无效')
  if (
    !name ||
    /[\x00-\x1f/\\\u202a-\u202e]/.test(name) ||
    /^\.{1,2}$/.test(name) ||
    new TextEncoder().encode(name).length > 128
  )
    throw Error('请缩短文件名至 128 字节以内，并移除特殊字符')
  return { name, size, hash, width }
}

// Every QR is self-describing. Endianness is big-endian throughout.
// magic | size | block | ISI | SHA-256 | block CRC | name | symbol | frame CRC
export function pack(meta, b, isi, source, checksum = crc32(source)) {
  const name = new TextEncoder().encode(meta.name)
  const bytes = new Uint8Array(header + name.length + meta.width + 4)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, magic)
  view.setUint32(4, meta.size)
  view.setUint32(8, b)
  view.setUint32(12, isi)
  bytes.set(
    meta.hash.match(/../g).map((v) => parseInt(v, 16)),
    16,
  )
  view.setUint32(48, checksum)
  bytes.set(name, header)
  bytes.set(encode(source, meta.width, isi), header + name.length)
  view.setUint32(bytes.length - 4, crc32(bytes.subarray(0, -4)))
  return bytes
}

export function unpack(bytes) {
  if (!bytes || bytes.length < 313 || bytes.length > widths.at(-1) + header + 132) return
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    view.getUint32(0) !== magic ||
    crc32(bytes.subarray(0, -4)) !== view.getUint32(bytes.length - 4)
  )
    return
  const width = widths.find(
    (w) => bytes.length > w + header + 4 && bytes.length <= w + header + 132,
  )
  if (!width) return
  try {
    const name = new TextDecoder('utf-8', { fatal: true }).decode(
      bytes.subarray(header, -width - 4),
    )
    const meta = describe(name, view.getUint32(4), hex(bytes.subarray(16, 48)), width)
    const b = view.getUint32(8),
      isi = view.getUint32(12)
    if (b >= blocks(meta) || (isi >= count(meta, b) && isi < K) || isi >= 2 ** 24) return
    return { meta, b, isi, checksum: view.getUint32(48), data: bytes.slice(-width - 4, -4) }
  } catch {
    return
  }
}

export function accept(state, frame) {
  const { meta, b, isi, data, checksum } = frame
  if (state?.bytes || state?.symbols.some((s) => s.isi === isi)) return state
  if (state && state.checksum !== checksum) throw Error('分段校验值不一致，请确认发送文件')
  const symbols = [...(state?.symbols || []), { isi, data }]
  const n = count(meta, b)
  if (symbols.length < n) return { symbols, checksum }
  const result = recover(symbols, n)
  if (!result.bytes) return { ...result, checksum }
  const bytes = result.bytes.slice(0, blockBytes(meta, b))
  if (crc32(bytes) !== checksum) throw Error('分段损坏，请清除后重扫')
  return { bytes }
}

// Interleave fresh repairs so even a long list gets one symbol per block
// before any block gets a second.
export function* repairSchedule(meta, selected, seed = 0) {
  const order = [...new Set(selected)]
  const total = blocks(meta)
  if (!order.length || order.some((b) => !Number.isInteger(b) || b < 0 || b >= total))
    throw Error('补播段号无效')
  for (let round = 0; ; round++) {
    const isi = K + ((seed + round) % (2 ** 24 - K))
    for (const b of order) yield { b, isi, round }
  }
}

// Sweep with extra symbols on pass one. Follow-up sweeps send shorter
// repair bursts. Pinning a block avoids waiting for the next sweep.
export function* schedule(meta, start = 0, pin = false, seed = 0, fast = false) {
  const total = blocks(meta)
  for (let round = 0; ; round++) {
    for (let step = 0; step < (pin ? 1 : total); step++) {
      const b = (start + step) % total,
        n = count(meta, b)
      if (!round) for (let isi = 0; isi < n; isi++) yield { b, isi, round }
      const burst = Math.ceil(n / (fast ? 5 : 2))
      for (let i = 0; i < burst; i++) {
        yield { b, isi: K + ((seed + round * burst + i) % (2 ** 24 - K)), round }
      }
    }
  }
}
