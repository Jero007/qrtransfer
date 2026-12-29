<script setup lang="ts">
import { ref, shallowRef, computed, onMounted, onUnmounted } from 'vue'
import Brand from '../Brand.vue'
import Icon from '../Icon.vue'
import Decoder from './decode.worker.js?worker&inline'
import { Transfer, openStorage } from './storage'
import { duration, size } from '../common'

const lanes = ref(1),
  video = ref<HTMLVideoElement>(),
  help = ref<HTMLDialogElement>()
const ready = ref(false),
  offline = ref(false),
  live = ref(false),
  opening = ref(false),
  busy = ref(false)
const error = ref(''),
  info = shallowRef(),
  download = ref(''),
  file = shallowRef<File>()
const check = ref(-1),
  rate = ref(0),
  misses = ref(0),
  checked = ref(false)
const meta = computed(() => info.value?.meta)
const total = computed(() => info.value?.complete.length || 0)
const done = computed(() => !!info.value && info.value.done === total.value)
const received = computed(() => Math.min(meta.value.size, info.value.received * meta.value.width))
const percent = computed(() =>
  done.value
    ? 100
    : Math.min(99.9, Math.floor((received.value / Math.max(1, meta.value.size)) * 1000) / 10),
)
const canShare = computed(() => file.value && navigator.canShare?.({ files: [file.value] }))
const canvas = document.createElement('canvas')
const ctx = canvas.getContext('2d', { willReadFrequently: true })
let transfer: Transfer,
  decoder: Worker,
  lock,
  ticket = 0,
  lastTime = -1,
  baseline = 0,
  since = 0,
  animation = 0

async function offlineCheck() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return
  try {
    const registration = await navigator.serviceWorker.register('./sw.js')
    await navigator.serviceWorker.ready
    const channel = new MessageChannel()
    channel.port1.onmessage = (e) => {
      offline.value = e.data
      channel.port1.close()
    }
    registration.active?.postMessage('check', [channel.port2])
  } catch {
    offline.value = false
  }
}
function stop() {
  ticket++
  live.value = opening.value = false
  cancelAnimationFrame(animation)
  const v = video.value
  if (v?.srcObject) {
    ;(v.srcObject as MediaStream).getTracks().forEach((t) => t.stop())
    v.srcObject = null
  }
  lock?.release().catch(() => {})
  lock = null
  rate.value = 0
}
function fail(e) {
  stop()
  check.value = -1
  busy.value = false
  const tips = {
    NotAllowedError: '相机未获授权。请在 Safari 网站设置中允许使用相机。',
    NotFoundError: '找不到摄像头，请检查设备。',
    NotReadableError: '无法读取相机，请关闭其他正在拍摄的应用再试。',
    QuotaExceededError: '存储空间不足。请释放空间，已保存的数据可以继续接收。',
  }
  error.value = tips[e?.name] || e?.message || String(e)
}
async function scan() {
  if (!navigator.mediaDevices?.getUserMedia) return fail('请使用 Safari 通过 HTTPS 打开接收端。')
  error.value = ''
  opening.value = true
  const id = ++ticket
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 },
      },
    })
    if (id !== ticket) return stream.getTracks().forEach((t) => t.stop())
    video.value.srcObject = stream
    stream.getVideoTracks()[0].onended = () => fail('相机已关闭，请继续扫描。')
    await video.value.play()
    if (id !== ticket) return
    live.value = true
    opening.value = false
    lastTime = -1
    misses.value = 0
    since = performance.now()
    baseline = info.value?.received || 0
    navigator.wakeLock
      ?.request('screen')
      .then((l) => {
        if (ticket === id) lock = l
        else l.release()
      })
      .catch(() => {})
    capture()
  } catch (e) {
    if (id === ticket) fail(e)
  }
}
function capture() {
  if (!live.value) return
  const v = video.value
  if (busy.value || v.readyState < 2 || v.currentTime === lastTime) {
    animation = requestAnimationFrame(capture)
    return
  }
  lastTime = v.currentTime
  // Match the preview's centered object-fit:cover crop in video pixels.
  const cols = lanes.value === 1 ? 1 : 2,
    rows = lanes.value === 4 ? 2 : 1
  const side = Math.min(v.videoWidth / cols, v.videoHeight / rows)
  const length = Math.min(720, Math.floor(side))
  if (canvas.width !== length || canvas.height !== length) canvas.width = canvas.height = length
  const images = []
  for (let i = 0; i < lanes.value; i++) {
    const x = (v.videoWidth - cols * side) / 2 + (i % cols) * side
    const y = (v.videoHeight - rows * side) / 2 + Math.floor(i / cols) * side
    ctx.drawImage(v, x, y, side, side, 0, 0, length, length)
    images.push(ctx.getImageData(0, 0, length, length))
  }
  busy.value = true
  decoder.postMessage(
    { images },
    images.map((i) => i.data.buffer),
  )
}
async function verify() {
  stop()
  busy.value = true
  check.value = 0
  file.value = await transfer.file()
  decoder.postMessage({ file: file.value })
}
async function result({ data }) {
  try {
    if (data.error) return fail(data.error)
    if (data.progress != null) {
      check.value = Math.floor(data.progress * 100)
      return
    }
    if (data.hash) {
      if (data.hash !== meta.value.hash)
        return fail('完整性校验失败，禁止导出。请清除记录并重新接收。')
      download.value = URL.createObjectURL(file.value)
      check.value = -1
      busy.value = false
      return
    }
    misses.value = data.frames.length ? 0 : misses.value + 1
    for (const frame of data.frames) {
      await transfer.receive(frame)
      info.value = transfer.info
      if (done.value) return await verify()
    }
    const now = performance.now()
    if (now - since >= 3000 && info.value && live.value) {
      rate.value = ((info.value.received - baseline) * meta.value.width * 1000) / (now - since)
      baseline = info.value.received
      since = now
    }
    busy.value = false
    if (live.value) animation = requestAnimationFrame(capture)
  } catch (e) {
    fail(e)
  }
}
async function clear() {
  if (!confirm('清除当前文件和全部接收进度？已另存的文件不受影响。')) return
  stop()
  try {
    busy.value = true
    await transfer.clear()
    info.value = file.value = undefined
    URL.revokeObjectURL(download.value)
    download.value = error.value = ''
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
  }
}
async function share() {
  try {
    await navigator.share({ files: [file.value] })
  } catch (e) {
    if (e.name !== 'AbortError') error.value = '分享失败，请改用下载按钮。'
  }
}
onMounted(async () => {
  offlineCheck()
  try {
    decoder = new Decoder()
    decoder.onmessage = result
    decoder.onerror = () => {
      ready.value = false
      fail('无法加载解码器，请联网刷新接收端。')
    }
    transfer = new Transfer(await openStorage())
    await transfer.resume()
    info.value = transfer.info
    ready.value = true
    if (done.value) await verify()
  } catch (e) {
    fail(e)
  } finally {
    checked.value = true
  }
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop()
})
window.addEventListener('pagehide', stop)
onUnmounted(() => {
  stop()
  decoder?.terminate()
  URL.revokeObjectURL(download.value)
})
</script>

<template>
  <header>
    <Brand /><button class="icon" aria-label="使用指南" @click="help.showModal()">
      <Icon name="help" />
    </button>
  </header>
  <main>
    <div class="row heading">
      <h1>接收文件</h1>
      <button class="badge" @click="help.showModal()">
        <span class="pill" :class="{ pending: !offline }">{{
          offline ? '离线就绪' : '离线未确认'
        }}</span>
      </button>
    </div>
    <template v-if="!done">
      <div class="options">
        <button
          v-for="(label, i) in ['单码', '双码', '四码']"
          :key="i"
          :aria-pressed="lanes === 2 ** i"
          :disabled="opening || live"
          @click="lanes = 2 ** i"
        >
          {{ label }}
        </button>
      </div>
      <div class="preview" :class="{ wide: lanes === 2 }">
        <video ref="video" muted autoplay playsinline v-show="live"></video>
        <div v-if="!live" class="camera">
          <Icon name="camera" />
          <p>{{ opening ? '正在打开相机…' : '将二维码完整放入取景框' }}</p>
        </div>
        <div class="overlay" :class="{ multi: lanes > 1 }"><i v-for="i in lanes" :key="i"></i></div>
      </div>
      <p class="muted tip">
        {{
          live && misses > 30
            ? '未识别到数据，请对齐方框，保持手机与屏幕平行。'
            : '选择与电脑相同的布局，扫描时保持页面在前台。'
        }}
      </p>
      <button
        class="primary"
        :disabled="!ready || (!live && busy)"
        @click="live || opening ? stop() : scan()"
      >
        <Icon :name="live ? 'pause' : 'camera'" />{{
          opening ? '取消授权请求' : live ? '暂停扫描' : info ? '继续扫描' : '开始扫描'
        }}
      </button>
    </template>
    <div class="error" role="alert" v-if="error">{{ error }}</div>
    <section class="card" v-if="info">
      <div class="cluster">
        <Icon name="file" />
        <h2>{{ meta.name }}</h2>
      </div>
      <div class="row progress">
        <strong>{{ percent }}%</strong><span>{{ size(received) }} / {{ size(meta.size) }}</span>
      </div>
      <progress :value="percent" max="100" aria-label="接收进度"></progress>
      <p class="muted">已恢复 {{ info.done }} / {{ total }} 段 · 单码 {{ meta.width }} B</p>
      <p v-if="!done && live" class="muted">
        {{ size(rate) }}/s ·
        {{ rate ? '预计剩余 ' + duration((meta.size - received) / rate) : '等待有效数据' }}
      </p>
      <p v-if="!done" class="missing">
        待补第 {{ info.complete.indexOf(0) + 1 }} 段 · 可在电脑端定位补播
      </p>
      <p v-if="check >= 0">正在校验 SHA-256 · {{ check }}%</p>
      <template v-if="download">
        <p class="verified cluster"><Icon name="check" />文件已通过 SHA-256 校验</p>
        <a class="primary" :href="download" :download="meta.name"
          ><Icon name="download" />下载文件</a
        >
        <button v-if="canShare" class="secondary" @click="share">
          <Icon name="share" />分享或存储到「文件」
        </button>
      </template>
      <button class="link" v-if="!live && !opening" :disabled="busy" @click="clear">
        清除当前记录
      </button>
    </section>
    <p v-else-if="checked && ready" class="muted privacy cluster">
      <Icon name="shield" />仅在本机解码，进度自动保存
    </p>
    <dialog ref="help">
      <div class="row">
        <h2>接收指南</h2>
        <button class="icon" aria-label="关闭" @click="help.close()"><Icon name="close" /></button>
      </div>
      <p>
        用 Safari 打开，分享 →
        添加到主屏幕。从主屏幕联网打开一次，等待「离线就绪」。若未就绪，请联网刷新。
      </p>
      <p>
        手机与屏幕平行，三个大定位方块应在左上、右上和左下。多码模式下，将每张码分别对齐一个小框。
      </p>
      <p>中断后选择相同文件和单码容量继续。完成后请先保存到「文件」，系统可能清除浏览器存储。</p>
      <button class="primary" @click="help.close()">知道了</button>
    </dialog>
  </main>
</template>
<style scoped>
header,
main {
  width: min(92%, 490px);
  margin: auto;
}
header {
  padding-top: env(safe-area-inset-top);
  height: calc(68px + env(safe-area-inset-top));
}
main {
  padding-bottom: calc(32px + env(safe-area-inset-bottom));
}
.brand {
  font-size: 1.23rem;
}
h1 {
  font-size: 1.54rem;
}
.heading {
  margin: 10px 0 14px;
}
.badge {
  padding: 0;
}
.pending {
  color: #7c581a;
  background: #fff2d9;
}
.preview {
  position: relative;
  display: grid;
  place-items: center;
  background: radial-gradient(circle, #243f78, #101b32);
  overflow: hidden;
  border-radius: 20px;
  color: white;
  aspect-ratio: 1;
  margin-top: 16px;
}
.wide {
  aspect-ratio: 2;
}
video,
.overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.overlay {
  display: grid;
  pointer-events: none;
}
.multi {
  grid-template-columns: 1fr 1fr;
}
.overlay i {
  margin: 8px;
  background:
    linear-gradient(#93d5ff, #93d5ff) top left,
    linear-gradient(#93d5ff, #93d5ff) top right,
    linear-gradient(#93d5ff, #93d5ff) bottom left,
    linear-gradient(#93d5ff, #93d5ff) bottom right;
  background-size: 20px 20px;
  background-repeat: no-repeat;
  mask:
    linear-gradient(#000 0 0) content-box,
    linear-gradient(#000 0 0);
  mask-composite: exclude;
  padding: 3px;
  border-radius: 12px;
}
.camera {
  color: #cfdefa;
  text-align: center;
  padding: 20px;
  font-size: 0.9rem;
}
.camera svg {
  width: 42px;
  height: 42px;
  margin: 0 auto 12px;
  stroke-width: 1.4;
}
.tip {
  text-align: center;
  margin: 14px 0;
}
.primary,
.secondary {
  width: 100%;
}
.card {
  padding: 20px;
  margin-top: 20px;
  font-size: 0.91rem;
}
.card h2 {
  overflow-wrap: anywhere;
  font-size: 1rem;
}
.card .cluster svg,
.progress strong {
  color: var(--blue);
}
.progress {
  margin-top: 18px;
  color: var(--muted);
}
.progress strong {
  font-size: 1.3rem;
}
progress {
  width: 100%;
  height: 10px;
  accent-color: var(--blue);
  margin: 10px 0;
}
progress::-webkit-progress-bar {
  border-radius: 12px;
  background: #e3edff;
}
progress::-webkit-progress-value {
  border-radius: 12px;
  background: #275cff;
}
.missing,
.verified {
  margin-top: 12px;
  color: #355481;
  line-height: 1.6;
}
.verified {
  color: #097860;
}
.card button,
.card a {
  margin-top: 12px;
}
.card .link {
  width: 100%;
}
.privacy {
  justify-content: center;
  margin-top: 24px;
}
</style>
