// Counters stay outside Vue's reactive state. Keep two snapshots rather than
// retaining a history of scan results or any image data.
function counters(info, now) {
  return {
    now,
    bytes: info ? Math.min(info.meta.size, info.received * info.meta.width) : 0,
    video: 0,
    captures: 0,
    captureMs: 0,
    attempts: 0,
    valid: 0,
    repeats: 0,
    decoded: 0,
    decodeMs: 0,
    writes: 0,
    writeMs: 0,
    codes: 0,
  }
}

export class ScanStats {
  constructor(detailed, info, now = performance.now()) {
    this.detailed = detailed
    this.previous = ''
    this.start = this.last = counters(info, now)
    this.current = counters(info, now)
  }

  videoFrame(presented) {
    // Safari can deliver fewer callbacks than presented frames under load.
    const delta = presented - this.presented
    this.current.video += delta > 0 ? delta : 1
    this.presented = presented
    this.estimated = presented == null
  }

  captured(ms) {
    this.current.captures++
    this.current.captureMs += ms
  }

  decoded(frame, ms) {
    const c = this.current
    c.attempts++
    if (ms != null) {
      c.decoded++
      c.decodeMs += ms
    }
    if (!frame) return
    c.valid++
    const key = frame.b + '/' + frame.isi
    if (key === this.previous) c.repeats++
    else c.codes++
    this.previous = key
  }

  written = (ms) => {
    this.current.writes++
    this.current.writeMs += ms
  }

  sample(info, summary = false, now = performance.now()) {
    const c = this.current
    c.now = now
    c.bytes = info ? Math.min(info.meta.size, info.received * info.meta.width) : 0
    const base = summary ? this.start : this.last
    const seconds = Math.max(0.001, (now - base.now) / 1000)
    const diff = (key) => c[key] - base[key]
    const mean = (sum, count) => (diff(count) ? diff(sum) / diff(count) : null)
    const result = {
      seconds,
      estimated: this.estimated,
      fps: diff('video') / seconds,
      captured: diff('captures') / seconds,
      captureMs: mean('captureMs', 'captures'),
      attempts: diff('attempts') / seconds,
      decodeMs: mean('decodeMs', 'decoded'),
      success: mean('valid', 'attempts'),
      repeats: mean('repeats', 'valid'),
      writeMs: mean('writeMs', 'writes'),
      codeRate: diff('codes') / seconds,
      rate: Math.max(0, diff('bytes')) / seconds,
    }
    this.last = { ...c }
    return result
  }
}
