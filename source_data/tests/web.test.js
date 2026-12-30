import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { unzipSync } from 'fflate'
import { Transfer } from '../src/receiver/storage.js'

// Vite bundles each inline Worker as a template literal. Execute the actual
// code shipped to the browser; no localhost server or camera is needed.
function worker(path) {
  const html = readFileSync('dist/' + path, 'utf8')
  const match = html.match(/=(`\(function\(\)\{[\s\S]*?\n`),\w+=typeof self/)
  assert.ok(match, 'inline worker in ' + path)
  const messages = []
  const ctx = {
    TextEncoder,
    TextDecoder,
    performance,
    crypto,
    ArrayBuffer,
    Uint8Array,
    postMessage: (m) => messages.push(m),
  }
  ctx.self = ctx
  runInNewContext(runInNewContext(match[1]), ctx)
  return async (data) => {
    messages.length = 0
    await ctx.onmessage({ data })
    const result = messages.at(-1)
    assert.equal(result.error, undefined)
    return result
  }
}

function render(bits, scale = 3.7, angle = 0) {
  const s = Math.sqrt(bits.length)
  const width = Math.ceil(s * scale) + 60,
    mid = width / 2
  const data = new Uint8ClampedArray(width * width * 4).fill(235)
  for (let y = 0; y < width; y++)
    for (let x = 0; x < width; x++) {
      const a = Math.floor((x - mid + (y - mid) * angle) / scale + s / 2)
      const b = Math.floor((y - mid - (x - mid) * angle) / scale + s / 2)
      if (a >= 0 && b >= 0 && a < s && b < s && bits[b * s + a])
        data.fill(19, (y * width + x) * 4, (y * width + x) * 4 + 3)
    }
  return { width, height: width, data }
}

test('deployment ZIP includes the offline resources at the root', () => {
  const files = unzipSync(readFileSync('dist/receiver.zip'))
  for (const name of ['index.html', 'sw.js', 'manifest.webmanifest', 'icon.png', 'licenses.txt']) {
    assert.deepEqual(Buffer.from(files[name]), readFileSync('dist/receiver/' + name))
  }
})

for (const width of [256, 512, 1024, 1152]) {
  test('bundled workers transfer single QR frames, ' + width + ' B', async () => {
    const send = worker('sender.html'),
      scan = worker('receiver/index.html')
    const original = randomBytes(7 * width + 77)
    const file = new File([original], width === 1152 ? 'x'.repeat(128) : '验证.bin')
    const { meta } = await send({ file, width })
    const db = new Map()
    const session = new Transfer({
      get: (key) => db.get(key),
      partial: (key) => db.get(key),
      save: (_, changes) => {
        for (const { b, state } of changes) db.set(b, state)
      },
    })
    for (let i = 0; i < 32; i++) {
      const { frame } = await send(i ? {} : { start: 0 })
      const { frame: decoded } = await scan({ image: render(frame.bits, 3.7, 0.018) })
      assert.ok(decoded)
      if (i < 2) continue // miss two source symbols
      await session.receive(decoded)
      if (session.info.done) break
    }
    const restored = await session.file()
    assert.deepEqual(Buffer.from(await restored.arrayBuffer()), original)
    assert.equal((await scan({ file: restored })).hash, meta.hash)
  })
}

test('bundled sender switches between full playback, selected repairs and a new start', async () => {
  const send = worker('sender.html')
  const scan = worker('receiver/index.html')
  await send({ file: new File([randomBytes(4 * 49 * 256)], 'list.bin'), width: 256 })
  const first = await send({ start: 0 })
  assert.equal(first.frame.isi, 0)
  for (let i = 0; i < 4; i++) {
    const { frame } = await send(i ? {} : { start: 1, selected: [1, 3] })
    const { frame: decoded, decodeMs } = await scan({ image: render(frame.bits), measure: true })
    assert.ok(Number.isFinite(decodeMs) && decodeMs >= 0)
    assert.equal(decoded.b, i % 2 ? 3 : 1)
    assert.ok(decoded.isi >= 49)
  }
  const { frame } = await send({ start: 2 })
  assert.equal(frame.b, 2)
  assert.equal(frame.isi, 0)
})

test('service worker cold start from subdirectory with network disabled', async () => {
  const events = {},
    scope = 'https://example.invalid/tool/'
  const files = new Map(),
    cache = {
      async addAll(requests) {
        for (const req of requests)
          files.set(
            req.url,
            readFileSync('dist/receiver/' + (req.url.slice(scope.length) || 'index.html')),
          )
      },
      match: (url) => files.get(url),
    }
  const self = {
    registration: { scope },
    addEventListener: (type, fn) => (events[type] = fn),
    clients: { claim: () => {} },
  }
  const caches = { open: async () => cache, keys: async () => [] }
  runInNewContext(readFileSync('dist/receiver/sw.js', 'utf8'), {
    self,
    caches,
    URL,
    Request,
    fetch() {
      throw Error('offline')
    },
  })
  let pending, ready
  const waitUntil = (p) => (pending = p)
  for (const name of ['install', 'activate']) {
    events[name]({ waitUntil })
    await pending
  }
  events.message({ data: 'check', waitUntil, ports: [{ postMessage: (value) => (ready = value) }] })
  await pending
  assert.equal(ready, true)
  events.fetch({ request: { url: scope, mode: 'navigate' }, respondWith: waitUntil })
  assert.deepEqual(await pending, readFileSync('dist/receiver/index.html'))
  files.delete(scope + 'icon.png')
  events.message({ data: 'check', waitUntil, ports: [{ postMessage: (value) => (ready = value) }] })
  await pending
  assert.equal(ready, false)
})
