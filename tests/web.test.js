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

for (const [width, lanes] of [
  [256, 1],
  [512, 2],
  [1024, 4],
]) {
  test('bundled workers transfer binary QR data, ' + width + ' B × ' + lanes, async () => {
    const send = worker('sender.html'),
      scan = worker('receiver/index.html')
    const original = randomBytes(7 * width + 77)
    const file = new File([original], '验证.bin')
    const { meta } = await send({ file, width })
    const db = new Map()
    const session = new Transfer({
      get: (key) => db.get(key),
      partial: (key) => db.get(key),
      save: (_, key, v) => db.set(key, v),
    })
    for (let i = 0; i < 32; i++) {
      const { frames } = await send(i ? { lanes } : { lanes, start: 0 })
      const result = await scan({ images: frames.map((f) => render(f.bits, 3.7, 0.018)) })
      assert.equal(result.frames.length, lanes)
      if (!i) continue // lose the first batch, including multiple source rows
      for (const frame of result.frames) await session.receive(frame)
      if (session.info.done) break
    }
    const restored = await session.file()
    assert.deepEqual(Buffer.from(await restored.arrayBuffer()), original)
    assert.equal((await scan({ file: restored })).hash, meta.hash)
  })
}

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
