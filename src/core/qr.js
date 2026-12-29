import QRCode from 'qrcode-terminal/vendor/QRCode/index.js'
import levels from 'qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel.js'

// The byte-mode encoder consumes one low byte per JS character.
// Use a fixed mask: the payload varies each frame and evaluating eight
// candidates is expensive when rendering four codes in a single frame.
export function matrix(data) {
  const qr = new QRCode(data.length <= 450 ? 16 : data.length <= 711 ? 21 : 30, levels.M)
  qr.getBestMaskPattern = () => 3
  qr.addData(String.fromCharCode(...data))
  qr.make()
  const side = qr.modules.length + 8
  const bits = new Uint8Array(side * side)
  qr.modules.forEach((row, i) => bits.set(row, (i + 4) * side + 4))
  return bits
}
