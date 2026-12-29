import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { K, coefficients, encode, recover } from '../src/core/raptor.js'
import { describe, hashFile, count, pack, unpack, schedule, crc32 } from '../src/core/protocol.js'
import { Transfer } from '../src/receiver/storage.js'

test('RaptorQ systematic rows are identity and repair-only decoding works', () => {
  for (let isi = 0; isi < K; isi++) {
    const identity = new Uint8Array(K)
    identity[isi] = 1
    assert.deepEqual(coefficients(isi), identity)
  }
  const bytes = new Uint8Array(randomBytes(1024 * K))
  const symbols = Array.from({ length: K + 3 }, (_, i) => ({
    isi: i + 100,
    data: encode(bytes, 1024, i + 100),
  }))
  assert.deepEqual(recover(symbols.reverse(), K).bytes, bytes)
  assert.equal(recover([symbols[0], symbols[0]], 2).symbols.length, 1)
})

function memory() {
  const db = new Map()
  return {
    get: async (key) => structuredClone(db.get(key)),
    partial: async (b) => structuredClone(db.get(b)),
    save: async (info, b, state) => {
      db.set('info', structuredClone(info))
      db.set(b, structuredClone(state))
    },
  }
}
for (const length of [0, 1, 512, 512 * K, 512 * K * 3 + 719]) {
  test('reload + missing, reordered and duplicate frames, length ' + length, async () => {
    const file = new File([randomBytes(length)], '测试 📷.bin')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const meta = describe(file.name, file.size, await hashFile(file), 512)
    assert.equal(meta.hash, createHash('sha256').update(bytes).digest('hex'))
    const storage = memory()
    let transfer = new Transfer(storage)
    let packets = []
    let i = 0
    for (const { b, isi } of schedule(meta)) {
      if (++i > 1000) assert.fail('could not finish')
      if (i % 4 === 1) continue
      const source = bytes.subarray(b * K * 512, (b + 1) * K * 512)
      const packet = unpack(pack(meta, b, isi, source))
      assert.deepEqual(packet.meta, meta)
      packets.unshift(packet)
      if (packets.length < 3) continue
      for (const packet of [...packets, packets[0]]) await transfer.receive(packet)
      packets = []
      transfer = new Transfer(storage)
      await transfer.resume()
      if (transfer.info.complete.every(Boolean)) break
    }
    assert.equal(transfer.info.received, Math.max(1, Math.ceil(length / 512)))
    const result = await transfer.file()
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes)
    assert.equal(result.name, file.name)
  })
}

test('reject corrupt, inconsistent and cross-file frames', async () => {
  const meta = describe('data.bin', 900, 'b'.repeat(64), 512)
  const data = new Uint8Array(900)
  const packet = pack(meta, 0, 0, data)
  const transfer = new Transfer(memory())
  await transfer.receive(unpack(packet))
  packet[63] ^= 1
  assert.equal(unpack(packet), undefined)
  assert.equal(unpack(packet.slice(5)), undefined)
  assert.equal(unpack(pack(meta, 4, 0, data)), undefined)
  assert.equal(unpack(pack(meta, 0, count(meta, 0), data)), undefined)
  assert.throws(() => describe('../path', 1, meta.hash, 256))
  await assert.rejects(
    transfer.receive(unpack(pack({ ...meta, hash: '0'.repeat(64) }, 0, 1, data))),
  )
  await assert.rejects(transfer.receive(unpack(pack(meta, 0, 1, data, crc32(data) ^ 1))))
  await assert.rejects(transfer.file())
})
