import { build } from 'vite'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { zipSync, zlibSync, strToU8 } from 'fflate'
import { crc32 } from '../src/core/protocol.js'

const read = (path) => readFileSync(path, 'utf8')
const licenses = [
  'vue/LICENSE',
  'crypto-js/LICENSE',
  'qrcode-reader/COPYING',
  'qrcode-terminal/LICENSE',
  'fflate/LICENSE',
]
  .map((path) => path + '\n' + read('node_modules/' + path))
  .join('\n')
const notices =
  'QR Code generator © 2009 Kazuhiko Arase (MIT). QR reader © 2007 ZXing authors, 2011 Lazar Laszlo (Apache 2.0).\n' +
  licenses

async function page(app) {
  const [{ output }] = await build({
    build: {
      write: false,
      lib: { entry: 'src/' + app + '/main.ts', formats: ['iife'], name: 'QRTrans' },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const script = output.find((x) => x.type === 'chunk').code.replace(/<\/script/gi, '<\\/script')
  const css = output.find((x) => x.fileName.endsWith('.css')).source
  const receiver = app === 'receiver'
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#f4f7fc">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline' blob: data:; worker-src 'self' data: blob:; style-src 'unsafe-inline'; img-src 'self' data:; media-src blob:; connect-src 'none'; manifest-src 'self'; base-uri 'none'; form-action 'none'">
<title>QRTrans · ${receiver ? '接收' : '发送'}文件</title>
${receiver ? '<link rel="manifest" href="./manifest.webmanifest"><link rel="apple-touch-icon" href="./icon.png">' : ''}
<style>${css}</style></head>
<body><div id="app"></div><script>${script}</script>
<!-- ${notices.replaceAll('--', '—')} -->
</body></html>`
}

// Raster app icon for iOS home screens. Draw the same mark as Brand.vue.
function icon() {
  const chunk = (name, value) => {
    const bytes = Buffer.concat([Buffer.from(name), value])
    const result = Buffer.alloc(bytes.length + 8)
    result.writeUInt32BE(value.length)
    bytes.copy(result, 4)
    result.writeUInt32BE(crc32(bytes), bytes.length + 4)
    return result
  }
  const pixels = Buffer.alloc((1 + 512 * 3) * 512)
  for (let j = 0; j < 512; j++)
    for (let i = 0; i < 512; i++) {
      const x = i / 12.8,
        y = j / 12.8
      const back = y >= 9 && y < 21 && x >= 17 - ((y - 9) * 11) / 12 && x < 27 - ((y - 9) * 11) / 12
      const front =
        y >= 12 &&
        y < 31 &&
        x >= (y < 18 ? 31 - y : 24 - ((y - 18) * 12) / 13) &&
        x < 34 - ((y - 12) * 16) / 19
      pixels.writeUIntBE(front ? 0xffffff : back ? 0x94dcff : 0x275cff, j * 1537 + i * 3 + 1, 3)
    }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from('00000200000002000802000000', 'hex')),
    chunk('IDAT', zlibSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

mkdirSync('dist/receiver', { recursive: true })
writeFileSync('dist/sender.html', await page('sender'))
const files = {
  'index.html': strToU8(await page('receiver')),
  'manifest.webmanifest': strToU8(read('src/receiver/manifest.webmanifest')),
  'icon.png': icon(),
  'licenses.txt': strToU8(notices),
}
const id = createHash('sha256')
for (const bytes of Object.values(files)) id.update(bytes)
files['sw.js'] = strToU8(
  read('src/receiver/sw.js').replace('__BUILD__', id.digest('hex').slice(0, 16)),
)
for (const [name, data] of Object.entries(files)) writeFileSync('dist/receiver/' + name, data)
writeFileSync('dist/receiver.zip', zipSync(files))
