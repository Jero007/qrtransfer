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
    save: (info, b, state, delta) =>
      transaction('readwrite', (s) => {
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
  async clear() {
    await this.storage.clear()
    this.info = this.cached = undefined
  }
  async receive(frame) {
    const { meta, b } = frame
    const info = this.info ?? { meta, received: 0, complete: new Uint8Array(blocks(meta)), done: 0 }
    if (
      info.meta.hash !== meta.hash ||
      info.meta.size !== meta.size ||
      info.meta.width !== meta.width
    ) {
      throw Error('文件或单码容量与当前记录不同。请切回原设置，或清除记录再接收。')
    }
    if (info.complete[b]) return
    const prior = this.cached?.b === b ? this.cached.state : await this.storage.partial(b)
    const state = accept(prior, frame)
    if (state === prior) return
    const updated = { ...info }
    const delta =
      (state.bytes ? count(meta, b) : state.symbols.length) - (prior?.symbols.length || 0)
    updated.received += delta
    if (state.bytes) {
      updated.complete = info.complete.slice()
      updated.complete[b] = 1
      updated.done++
    }
    await this.storage.save(updated, b, state, delta)
    this.cached = { b, state }
    this.info = updated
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
