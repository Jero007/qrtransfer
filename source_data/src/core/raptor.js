// RFC 6330 §§5.3, 5.5–5.7. A fixed K'=49 profile keeps inversion small.
// Short final blocks have known zero symbols up to K'. Wire IDs are ISIs.
import { V } from './tables.js'

export const K = 49
const J = 87,
  S = 13,
  H = 10,
  W = 61,
  L = K + S + H
const B = W - S,
  P = L - W,
  P1 = 11
const degree = [
  0, 5243, 529531, 704294, 791675, 844104, 879057, 904023, 922747, 937311, 948962, 958494, 966438,
  973160, 978921, 983914, 988283, 992138, 995565, 998631, 1001391, 1003887, 1006157, 1008229,
  1010129, 1011876, 1013490, 1014983, 1016370, 1017662, 1048576,
]

function rand(y, i, m) {
  return (
    ((V[0][(y + i) & 255] ^
      V[1][((y >>> 8) + i) & 255] ^
      V[2][((y >>> 16) + i) & 255] ^
      V[3][((y >>> 24) + i) & 255]) >>>
      0) %
    m
  )
}

function positions(x) {
  const y = (10267 * (J + 1) + Math.imul(x, (53591 + J * 997) | 1)) >>> 0
  const v = rand(y, 0, 1048576)
  const d = degree.findIndex((t) => t > v)
  const a = 1 + rand(y, 1, W - 1),
    b = rand(y, 2, W)
  const d1 = d < 4 ? 2 + rand(x, 3, 2) : 2
  const a1 = 1 + rand(x, 4, P1 - 1),
    b1 = rand(x, 5, P1)
  // P is already prime, so no rejection loop is needed for the PI columns.
  return [
    ...Array.from({ length: d }, (_, i) => (b + i * a) % W),
    ...Array.from({ length: d1 }, (_, i) => W + ((b1 + i * a1) % P)),
  ]
}

const exp = new Uint8Array(510),
  log = new Uint8Array(256)
for (let i = 0, value = 1; i < 255; i++) {
  exp[i] = exp[i + 255] = value
  log[value] = i
  value = (value << 1) ^ (value & 128 ? 0x11d : 0)
}
const mul = Array.from({ length: 256 }, (_, a) =>
  Uint8Array.from(log, (b, i) => (a && i ? exp[log[a] + b] : 0)),
)

function add(row, source, factor = 1) {
  const table = mul[factor]
  for (let i = 0; i < row.length; i++) row[i] ^= table[source[i]]
}

// Reduce coefficient and data columns together. A dependent equation is skipped.
function insert(basis, row, n) {
  for (let i = 0; i < n; i++) {
    if (!row[i]) continue
    if (basis[i]) {
      add(row, basis[i], row[i])
      continue
    }
    const scale = mul[exp[255 - log[row[i]]]]
    if (row[i] !== 1) for (let j = i; j < row.length; j++) row[j] = scale[row[j]]
    basis[i] = row
    return true
  }
  return false
}

function finish(basis, n) {
  for (let i = n - 1; i >= 0; i--) {
    for (let j = 0; j < i; j++) {
      if (basis[j][i]) add(basis[j], basis[i], basis[j][i])
    }
  }
  return basis.map((row) => row.subarray(n))
}

// Solve A C = [0; I] just once. The resulting rows map source symbols
// directly to intermediate symbols for every block in every file.
function generator() {
  const rows = Array.from({ length: L }, () => new Uint8Array(L + K))
  for (let i = 0; i < B; i++) {
    const step = 1 + Math.floor(i / S)
    for (let j = 0; j < 3; j++) rows[(i + j * step) % S][i] = 1
  }
  for (let i = 0; i < S; i++) {
    rows[i][B + i] = rows[i][W + (i % P)] = rows[i][W + ((i + 1) % P)] = 1
  }
  for (let i = 0; i < H; i++) {
    const row = rows[S + i]
    row[K + S + i] = 1
    row[K + S - 1] = exp[i]
    for (let j = K + S - 2; j >= 0; j--) {
      const first = rand(j + 1, 6, H)
      const second = (first + 1 + rand(j + 1, 7, H - 1)) % H
      row[j] = mul[2][row[j + 1]] ^ Number(i === first || i === second)
    }
  }
  for (let i = 0; i < K; i++) {
    for (const j of positions(i)) rows[S + H + i][j] = 1
    rows[S + H + i][L + i] = 1
  }
  const basis = []
  for (const row of rows) if (!insert(basis, row, L)) throw Error('RaptorQ 矩阵初始化失败')
  return finish(basis, L)
}

const intermediate = generator()
export function coefficients(isi) {
  const row = new Uint8Array(K)
  for (const i of positions(isi)) add(row, intermediate[i])
  return row
}

export function encode(block, width, isi) {
  const result = new Uint8Array(width)
  if (isi < K) {
    result.set(block.subarray(isi * width, (isi + 1) * width))
  } else {
    const row = coefficients(isi)
    for (let i = 0; i * width < block.length; i++) {
      if (row[i]) add(result, block.subarray(i * width, (i + 1) * width), row[i])
    }
  }
  return result
}

// Only keep independent equations, including after a reload.
export function recover(symbols, count) {
  const basis = [],
    independent = []
  for (const { isi, data } of symbols) {
    const row = new Uint8Array(count + data.length)
    row.set(coefficients(isi).subarray(0, count))
    row.set(data, count)
    if (!insert(basis, row, count)) continue
    independent.push({ isi, data })
    if (independent.length === count) {
      const bytes = new Uint8Array(count * data.length)
      finish(basis, count).forEach((value, i) => bytes.set(value, i * data.length))
      return { bytes }
    }
  }
  return { symbols: independent }
}
