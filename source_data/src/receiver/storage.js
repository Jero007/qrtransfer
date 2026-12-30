import { accept, blocks, count } from '../core/protocol.js'

// A numeric key holds a complete block. A compound [block, ISI] key
// holds one pending symbol. Avoid rewriting up to 49 symbols per scan.
export async function openStorage() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('qrtrans-v1', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('transfer')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  function transaction(mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('transfer', mode)
      const store = tx.objectStore('transfer')
      const result = fn(store)
      tx.oncomplete = () => resolve(result?.result)
      tx.onabort = () => reject(tx.error)
    })
  }
  const range = (b) => IDBKeyRange.bound([b, 0], [b, 2 ** 24])
  return {
    get: (key) => transaction('readonly', (s) => s.get(key)),
    async partial(b) {
      const rows = await transaction('readonly', (s) => s.getAll(range(b)))
      if (rows.length) return { symbols: rows, checksum: rows[0].checksum }
    },
    save: (info, changes) =>
      transaction('readwrite', (s) => {
        for (const { b, state, delta } of changes) {
          if (state.bytes) {
            s.delete(range(b))
            s.put(state, b)
          } else {
            // A rank-deficient solve can replace an older equation.
            if (delta !== 1) s.delete(range(b))
            const symbols = delta === 1 ? state.symbols.slice(-1) : state.symbols
            for (const symbol of symbols)
              s.put({ ...symbol, checksum: state.checksum }, [b, symbol.isi])
          }
        }
        s.put(info, 'info')
      }),
    clear: () => transaction('readwrite', (s) => s.clear()),
  }
}

export class Transfer {
  constructor(storage) {
    this.storage = storage
  }
  async resume() {
    this.info = await this.storage.get('info')
  }
  // Serialize clear with outstanding writes. A late IndexedDB commit must
  // never recreate a task after the user removes it.
  pending = Promise.resolve()
  queue(operation) {
    const result = this.pending.then(operation)
    this.pending = result.catch(() => {})
    return result
  }
  clear() {
    return this.queue(async () => {
      await this.storage.clear()
      this.info = this.cached = undefined
    })
  }
  receive(frame, onWrite) {
    return this.receiveBatch([frame], onWrite)
  }
  receiveBatch(frames, onWrite) {
    return this.queue(() => this.commit(frames, onWrite))
  }
  async commit(frames, onWrite) {
    if (!frames.length) return
    const { meta } = frames[0]
    const info = this.info
      ? { ...this.info }
      : { meta, received: 0, complete: new Uint8Array(blocks(meta)), done: 0 }
    const changes = []
    let cached = this.cached
    for (const frame of frames) {
      const { b } = frame
      if (
        info.meta.hash !== frame.meta.hash ||
        info.meta.size !== frame.meta.size ||
        info.meta.width !== frame.meta.width
      ) {
        throw Error('文件或单码容量与当前记录不同。请切回原设置，或清理当前文件再接收。')
      }
      if (info.complete[b]) continue
      const prior = cached?.b === b ? cached.state : await this.storage.partial(b)
      const state = accept(prior, frame)
      if (state === prior) continue
      const delta =
        (state.bytes ? count(meta, b) : state.symbols.length) - (prior?.symbols.length || 0)
      info.received += delta
      if (state.bytes) {
        if (info.complete === this.info?.complete) info.complete = info.complete.slice()
        info.complete[b] = 1
        info.done++
      }
      changes.push({ b, state, delta })
      cached = { b, state }
    }
    if (!changes.length) return
    const start = onWrite ? performance.now() : 0
    await this.storage.save(info, changes)
    onWrite?.(performance.now() - start)
    this.cached = cached
    this.info = info
  }
  async file() {
    const { meta, done } = this.info
    if (done !== blocks(meta)) throw Error('尚有分段缺失')
    const parts = []
    for (let b = 0; b < done; b++) {
      const { bytes } = await this.storage.get(b)
      parts.push(new Blob([bytes]))
    }
    return new File(parts, meta.name, { type: 'application/octet-stream' })
  }
}
