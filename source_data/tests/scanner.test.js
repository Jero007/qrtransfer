import test from 'node:test'
import assert from 'node:assert/strict'
import { startScanner } from '../src/receiver/scanner.js'
import { ScanStats } from '../src/receiver/stats.js'

test('scanner centers a single crop, bounds queued frames and ignores late results', async () => {
  let tick, cancelled
  const crops = []
  const ctx = {
    drawImage: (_, ...args) => crops.push(args),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  }
  const video = {
    ownerDocument: { createElement: () => ({ getContext: () => ctx }) },
    requestVideoFrameCallback(cb) {
      tick = cb
      return 42
    },
    cancelVideoFrameCallback(id) {
      cancelled = id
    },
    videoWidth: 1080,
    videoHeight: 1920,
    readyState: 4,
  }
  const worker = {
    sent: 0,
    postMessage({ image, measure }, buffers) {
      assert.equal(buffers[0], image.data.buffer)
      this.measure = measure
      this.sent++
    },
    terminate() {
      this.stopped = true
    },
    reply(frame) {
      this.onmessage({ data: { frame } })
    },
  }
  const received = []
  let stats = new ScanStats(true, undefined, 0)
  const gate = Promise.withResolvers()
  const stop = startScanner(
    video,
    () => worker,
    async (frame) => {
      received.push(frame)
      await gate.promise
    },
    assert.fail,
    () => stats,
  )
  tick()
  assert.equal(worker.sent, 1)
  assert.equal(worker.measure, true)
  assert.deepEqual(crops, [[0, 420, 1080, 1080, 0, 0, 720, 720]])
  tick()
  assert.equal(worker.sent, 1)
  worker.reply({ b: 0, isi: 1 })
  assert.deepEqual(received, [{ b: 0, isi: 1 }])

  video.videoWidth = 1920
  video.videoHeight = 1080
  tick()
  assert.deepEqual(crops[1], [420, 0, 1080, 1080, 0, 0, 720, 720])
  worker.reply(undefined)
  tick()
  assert.equal(worker.sent, 2)
  assert.equal(received.length, 1)
  const sample = stats.sample(undefined, false, 1000)
  assert.equal(sample.fps, 4)
  assert.equal(sample.captured, 2)
  assert.equal(sample.attempts, 2)
  assert.equal(sample.success, 0.5)
  stats = new ScanStats(false, undefined, 1000)
  gate.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(received, [{ b: 0, isi: 1 }, undefined])
  tick()
  assert.equal(worker.measure, false)
  stop()
  worker.reply({ b: 0, isi: 2 })
  assert.equal(received.length, 2)
  assert.ok(worker.stopped)
  assert.equal(cancelled, 42)
})

test('diagnostics separate video, capture, decode, duplicate and saved byte rates', () => {
  const progress = (received) => ({ meta: { size: 2250, width: 512 }, received })
  const stats = new ScanStats(true, progress(1), 100)
  stats.videoFrame(200)
  stats.videoFrame(205)
  stats.captured(1)
  stats.captured(3)
  const frame = { b: 1, isi: 3 }
  stats.decoded(frame, 5)
  stats.decoded(undefined, 3)
  stats.decoded(frame, 6)
  stats.decoded({ b: 2, isi: 3 }, 2)
  stats.written(12)
  stats.written(8)
  const first = stats.sample(progress(3), false, 2100)
  assert.equal(first.fps, 3)
  assert.equal(first.estimated, false)
  assert.equal(first.captured, 1)
  assert.equal(first.attempts, 2)
  assert.equal(first.captureMs, 2)
  assert.equal(first.decodeMs, 4)
  assert.equal(first.writeMs, 10)
  assert.equal(first.success, 0.75)
  assert.equal(first.repeats, 1 / 3)
  assert.equal(first.codeRate, 1)
  assert.equal(first.rate, 512)

  // Repeated frames still count as successful reads across sample boundaries.
  stats.decoded({ b: 2, isi: 3 }, 2)
  const second = stats.sample(progress(3), false, 3100)
  assert.equal(second.repeats, 1)
  assert.equal(second.success, 1)
  assert.equal(second.codeRate, 0)
  assert.equal(second.rate, 0)
  assert.equal(second.writeMs, null)
  const summary = stats.sample(progress(5), true, 4100)
  assert.equal(summary.rate, (2250 - 512) / 4)
  assert.equal(summary.success, 4 / 5)
  assert.equal(summary.repeats, 0.5)
  assert.equal(summary.decodeMs, 18 / 5)
})

test('no frames, failed decodes and the estimated video clock have distinct readings', () => {
  const stats = new ScanStats(true, undefined, 0)
  const idle = stats.sample(undefined, false, 3000)
  assert.equal(idle.success, null)
  assert.equal(idle.decodeMs, null)
  assert.equal(idle.rate, 0)
  stats.videoFrame()
  stats.decoded(undefined, 0)
  const miss = stats.sample(undefined, false, 4000)
  assert.equal(miss.estimated, true)
  assert.equal(miss.fps, 1)
  assert.equal(miss.success, 0)
  assert.equal(miss.repeats, null)
  assert.equal(miss.decodeMs, 0)
})
