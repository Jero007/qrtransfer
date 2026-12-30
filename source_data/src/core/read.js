import Detector from 'qrcode-reader/src/detector.js'
import Decoder from 'qrcode-reader/src/decoder.js'
import RS from 'qrcode-reader/src/rsdecoder.js'

// Upstream 1.0.4 creates a sparse array of length n instead of [n] for
// a single damaged codeword. Keep the normal multi-error decoder.
const locations = RS.prototype.findErrorLocations
RS.prototype.findErrorLocations = function (poly) {
  return poly.Degree === 1 ? [poly.getCoefficient(1)] : locations.call(this, poly)
}

// Our viewfinder provides one roughly upright, centered QR per square.
// Search just the outer thirds for 1:1:3:1:1 finder runs on both axes.
function finder({ width: w, data }, right, bottom) {
  const from = right ? Math.floor(w * 0.59) : 0,
    to = right ? w : Math.floor(w * 0.41)
  const start = bottom ? Math.floor(w * 0.59) : 0,
    end = bottom ? w : Math.floor(w * 0.41)
  let best = 0,
    result
  for (let y = start; y < end; y += 2) {
    const edges = []
    for (let x = from + 1; x < to; x++) {
      const i = y * w + x
      if (data[i] === data[i - 1]) continue
      edges.push(x)
      const n = edges.length
      if (data[i] || n < 6) continue
      const m = (x - edges[n - 6]) / 7
      if (m < w / 225 || m > w / 65) continue
      const cx = x - 3.5 * m
      const col = Math.floor(cx)
      if (!data[y * w + col]) continue
      let top = y,
        low = y
      while (top > 0 && data[(top - 1) * w + col]) top--
      while (low < w && data[low * w + col]) low++
      if (Math.abs((low - top) / m - 3) > 0.9) continue
      const cy = (top + low) / 2
      let score = 0
      for (let a = -3; a <= 3; a++)
        for (let b = -3; b <= 3; b++) {
          const bit = data[Math.floor(cy + a * m) * w + Math.floor(cx + b * m)]
          if (bit === Number(Math.max(Math.abs(a), Math.abs(b)) !== 2)) score++
        }
      if (score > best) {
        best = score
        result = { X: cx, Y: cy, m }
        if (best === 49) return result
      }
    }
  }
  if (best >= 43) return result
}

function alignment(image, tl, tr, bl, n) {
  const w = image.width,
    f = (n - 10) / (n - 7)
  const x = tl.X + f * (tr.X + bl.X - 2 * tl.X),
    y = tl.Y + f * (tr.Y + bl.Y - 2 * tl.Y)
  const step = (tr.X - tl.X + bl.Y - tl.Y) / (2 * (n - 7))
  let best = 21,
    point
  const radius = Math.ceil(6 * step)
  for (let dy = -radius; dy <= radius; dy++)
    for (let dx = -radius; dx <= radius; dx++) {
      const X = x + dx,
        Y = y + dy
      let score = 0
      for (let a = -2; a <= 2; a++)
        for (let b = -2; b <= 2; b++) {
          const bit = image.data[Math.floor(Y + a * step) * w + Math.floor(X + b * step)]
          if (bit === Number(Math.max(Math.abs(a), Math.abs(b)) !== 1)) score++
        }
      score -= (dx * dx + dy * dy) / (50 * step * step)
      if (score > best) {
        best = score
        point = { X, Y }
      }
    }
  if (!point) return
  // Refine the center of the black alignment dot to sub-module precision.
  let a = Math.floor(point.X),
    b = a,
    c = Math.floor(point.Y),
    d = c
  const col = a,
    row = c * w
  while (a > 0 && image.data[row + a - 1]) a--
  while (b < w && image.data[row + b]) b++
  while (c > 0 && image.data[(c - 1) * w + col]) c--
  while (d < w && image.data[d * w + col]) d++
  return { X: (a + b) / 2, Y: (c + d) / 2 }
}

export function readQR({ width, height, data }) {
  if (width !== height || width < 160) return
  let min = 255,
    max = 0
  for (let i = 1; i < data.length; i += 28) {
    min = Math.min(min, data[i])
    max = Math.max(max, data[i])
  }
  if (max - min < 40) return
  const threshold = (min + max) / 2
  const image = { width, height, data: new Uint8Array(width * width) }
  for (let i = 0; i < image.data.length; i++) image.data[i] = data[i * 4 + 1] < threshold
  const tl = finder(image, false, false),
    tr = finder(image, true, false),
    bl = finder(image, false, true)
  if (!tl || !tr || !bl) return
  const estimate = 7 + (1.5 * (tr.X - tl.X + bl.Y - tl.Y)) / (tl.m + tr.m + bl.m)
  const detector = new Detector(image)
  for (const n of [81, 101, 137].sort((a, b) => Math.abs(a - estimate) - Math.abs(b - estimate))) {
    if (Math.abs(n - estimate) > n * 0.22) continue
    const br = alignment(image, tl, tr, bl, n)
    for (const p of br ? [br, null] : [null]) {
      try {
        const transform = detector.createTransform(tl, tr, bl, p, n)
        const bits = detector.sampleGrid(image, transform, n)
        const bytes = Decoder.decode(bits).DataByte[0]
        if (bytes) return Uint8Array.from(bytes)
      } catch {
        /* Partial exposure or wrong grid size. Try the next candidate. */
      }
    }
  }
}
