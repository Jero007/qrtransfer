// Exercise the production wire format and RaptorQ path without simulating a camera.
import { createHash, randomFillSync } from 'node:crypto'
import assert from 'node:assert/strict'
import { K } from '../src/core/raptor.js'
import {
  accept,
  blocks,
  crc32,
  describe,
  hashFile,
  pack,
  unpack,
  schedule,
} from '../src/core/protocol.js'

for (const mib of [10, 50, 100]) {
  const input = randomFillSync(new Uint8Array(mib * 1024 * 1024))
  const meta = describe('test.bin', input.length, await hashFile(new Blob([input])), 1024)
  assert.equal(meta.hash, createHash('sha256').update(input).digest('hex'))
  const state = new Map()
  let complete = 0,
    i = 0,
    checksum,
    source,
    current
  for (const { b, isi, round } of schedule(meta, 0, false, 2301)) {
    assert.ok(round < 5)
    if (state.get(b)?.bytes || ++i % 5 === 0) continue
    if (b !== current) {
      source = input.subarray(b * K * meta.width, (b + 1) * K * meta.width)
      current = b
      checksum = crc32(source)
    }
    const packet = unpack(pack(meta, b, isi, source, checksum))
    const next = accept(state.get(b), packet)
    state.set(b, next)
    if (next.bytes) {
      assert.deepEqual(next.bytes, source)
      if (++complete === blocks(meta)) break
    }
  }
  console.log(mib + ' MiB', complete + ' blocks, every fifth packet dropped, all bytes matched')
}
