import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { K, coefficients, encode, recover } from '../src/core/raptor.js'
import {
  describe,
  hashFile,
  count,
  pack,
  unpack,
  schedule,
  repairSchedule,
  crc32,
} from '../src/core/protocol.js'
import { parseSegments, missingSegments } from '../src/core/segments.js'

test('missing ranges round trip with one-based input, overlaps and Chinese separators', () => {
  const complete = Uint8Array.of(0, 1, 0, 0, 0, 1, 0)
  assert.equal(missingSegments(complete), '1, 3-5, 7')
  const expected = [0, 2, 3, 4, 6]
  assert.deepEqual(parseSegments(missingSegments(complete), 7), expected)
  assert.deepEqual(parseSegments(' 7， 3 - 4、1 4-5；3 ', 7), expected)
  assert.deepEqual(parseSegments('１，３－５、７', 7), expected)
  assert.deepEqual(parseSegments('1', 1), [0])
  assert.equal(missingSegments(complete.fill(0)), '1-7')
  assert.equal(missingSegments(complete.fill(1)), '')
  for (const invalid of ['', '0', '3,8', '1-8', '7-2', '-1', '1-', '1.2', '1,,2', 'x']) {
    assert.throws(() => parseSegments(invalid, 7))
  }
})

test('targeted repairs skip other blocks, wrap ISI, and cycle through selected blocks', () => {
  const meta = describe('test.bin', 8 * K * 256, 'b'.repeat(64), 256)
  const single = repairSchedule(meta, [5], 2 ** 24 - K - 1)
  assert.deepEqual(single.next().value, { b: 5, isi: 2 ** 24 - 1, round: 0 })
  assert.deepEqual(single.next().value, { b: 5, isi: K, round: 1 })
  const cursor = repairSchedule(meta, [1, 5, 5], 10)
  const frames = Array.from({ length: 4 }, () => cursor.next().value)
  assert.deepEqual(
    frames.map((f) => f.b),
    [1, 5, 1, 5],
  )
  assert.deepEqual(
    frames.map((f) => f.isi),
    [59, 59, 60, 60],
  )
  for (const list of [[], [-1], [1, 8], [1.5]]) {
    assert.throws(() => repairSchedule(meta, list).next())
  }
})

test('resume with only targeted repairs for partially scanned blocks and a short tail', async () => {
  const width = 256
  const bytes = randomBytes(4 * K * width + 777)
  const meta = describe('partial.bin', bytes.length, await hashFile(new Blob([bytes])), width)
  const packet = (b, isi) =>
    unpack(pack(meta, b, isi, bytes.subarray(b * K * width, (b + 1) * K * width)))
  const storage = memory()
  const first = new Transfer(storage)
  for (let b = 0; b < 5; b++) {
    for (let i = 0; i < count(meta, b) - [0, 2, 0, 1, 3][b]; i++) await first.receive(packet(b, i))
  }
  const resumed = new Transfer(storage)
  await resumed.resume()
  const missing = missingSegments(resumed.info.complete)
  assert.equal(missing, '2, 4-5')
  for (const { b, isi, round } of repairSchedule(meta, parseSegments(missing, 5), 27)) {
    assert.ok([1, 3, 4].includes(b) && isi >= K && round < 10)
    await resumed.receive(packet(b, isi))
    if (resumed.info.done === 5) break
  }
  assert.deepEqual(Buffer.from(await (await resumed.file()).arrayBuffer()), bytes)
})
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
    clear: async () => db.clear(),
    save: async (info, changes) => {
      db.set('info', structuredClone(info))
      for (const { b, state } of changes) db.set(b, structuredClone(state))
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

test('a batch commits together and clearing waits for the last in-flight write', async () => {
  const storage = memory()
  const transfer = new Transfer(storage)
  const meta = describe('incomplete.zip', 2 * K * 1024, 'a'.repeat(64), 1024)
  const bytes = new Uint8Array(K * 1024)
  const frame = (b, isi) => unpack(pack(meta, b, isi, bytes))
  let commits = 0
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const save = storage.save
  storage.save = async (...args) => {
    commits++
    if (commits === 2) await gate
    await save(...args)
  }
  await transfer.receiveBatch([frame(0, 0), frame(0, 1)])
  assert.equal(commits, 1)
  assert.equal(transfer.info.received, 2)
  await transfer.receiveBatch([frame(0, 1), frame(0, 0)])
  assert.equal(commits, 1)
  const pending = transfer.receiveBatch([frame(0, 2), frame(1, 0)])
  const clear = transfer.clear()
  release()
  await Promise.all([pending, clear])
  assert.equal(commits, 2)
  assert.equal(transfer.info, undefined)
  assert.equal(await storage.get('info'), undefined)
  assert.equal(await storage.partial(0), undefined)
  assert.equal(await storage.partial(1), undefined)
  const reopened = new Transfer(storage)
  await reopened.resume()
  assert.equal(reopened.info, undefined)
  const other = describe('next.bin', 1, 'b'.repeat(64), 256)
  await transfer.receive(unpack(pack(other, 0, 0, Uint8Array.of(7))))
  assert.equal(transfer.info.done, 1)
  assert.equal((await transfer.file()).size, 1)
})

test('a batch that spans a block boundary persists atomically', async () => {
  const storage = memory()
  const transfer = new Transfer(storage)
  const meta = describe('file.zip', (K + 2) * 512, 'd'.repeat(64), 512)
  const frame = (b, isi) => unpack(pack(meta, b, isi, new Uint8Array((b ? 2 : K) * 512)))
  for (let i = 0; i < K - 1; i++) await transfer.receive(frame(0, i))
  await transfer.receiveBatch([frame(0, K - 1), frame(1, 0)])
  const reopened = new Transfer(storage)
  await reopened.resume()
  assert.equal(reopened.info.done, 1)
  assert.equal(reopened.info.received, K + 1)
  await reopened.receive(frame(1, 1))
  assert.equal((await reopened.file()).size, meta.size)
  await reopened.clear()
  assert.equal(await storage.get(0), undefined)
  assert.equal(await storage.get(1), undefined)
})

test('standard and fast repair budgets, late recovery, and width boundaries', () => {
  for (const width of [1024, 1152]) {
    for (const name of ['a', 'x'.repeat(128)]) {
      const meta = describe(name, K * width, 'a'.repeat(64), width)
      const bytes = randomBytes(meta.size)
      const packet = pack(meta, 0, 0, bytes)
      assert.equal(unpack(packet).meta.width, width)
      for (const fast of [false, true]) {
        let firstPass = 0
        const repairs = []
        for (const { isi, round } of schedule(meta, 0, false, 120, fast)) {
          if (!round) firstPass++
          if (isi >= K) repairs.push({ isi, data: encode(bytes, width, isi) })
          if (repairs.length === K + 4) break
        }
        assert.equal(firstPass, fast ? 59 : 74)
        assert.equal(new Set(repairs.map((r) => r.isi)).size, repairs.length)
        assert.deepEqual(recover(repairs, K).bytes, new Uint8Array(bytes))
      }
    }
  }
})
