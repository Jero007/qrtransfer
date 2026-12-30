<script setup lang="ts">
import { ref, shallowRef, computed, onMounted, onUnmounted } from 'vue'
import Brand from '../Brand.vue'
import Icon from '../Icon.vue'
import Decoder from './decode.worker.js?worker&inline'
import Diagnostics from './Diagnostics.vue'
import { Transfer, openStorage } from './storage'
import { startScanner } from './scanner'
import { ScanStats } from './stats'
import { missingSegments } from '../core/segments'
import { duration, size } from '../common'

const video = ref<HTMLVideoElement>(),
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
const complete = computed(() => info.value?.complete)
const total = computed(() => complete.value?.length || 0)
const missing = computed(() => complete.value && missingSegments(complete.value))
const done = computed(() => !!info.value && info.value.done === total.value)
const received = computed(() => Math.min(meta.value.size, info.value.received * meta.value.width))
const percent = computed(() =>
  done.value
    ? 100
    : Math.min(99.9, Math.floor((received.value / Math.max(1, meta.value.size)) * 1000) / 10),
)
const canShare = computed(() => file.value && navigator.canShare?.({ files: [file.value] }))
const codeRate = ref<number>()
const detailed = ref(false)
const report = shallowRef()
const notice = ref('')
let transfer: Transfer,
  decoder: Worker,
  stats: ScanStats | undefined,
  sampleTimer: number,
  lock,
  ticket = 0,
  stopScanner: (() => void) | undefined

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
function publishStats(summary = false) {
  if (!stats) return
  const sample = stats.sample(info.value, summary)
  if (stats.detailed) {
    report.value = {
      ...sample,
      summary,
      width: video.value?.videoWidth,
      height: video.value?.videoHeight,
    }
  }
  rate.value = sample.rate
  codeRate.value = sample.codeRate
}
function startStats() {
  window.clearInterval(sampleTimer)
  report.value = undefined
  stats = new ScanStats(detailed.value, info.value)
  sampleTimer = window.setInterval(publishStats, 3000)
}
function toggleDiagnostics() {
  detailed.value = !detailed.value
  if (live.value) startStats()
}
function stop() {
  ticket++
  window.clearInterval(sampleTimer)
  publishStats(true)
  stats = undefined
  live.value = opening.value = false
  stopScanner?.()
  stopScanner = undefined
  codeRate.value = undefined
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
  error.value = notice.value = ''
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
    stream.getVideoTracks()[0].onended = () => {
      if (id === ticket) fail('相机已关闭，请继续扫描。')
    }
    await video.value.play()
    if (id !== ticket) return
    live.value = true
    opening.value = false
    misses.value = 0

    navigator.wakeLock
      ?.request('screen')
      .then((l) => {
        if (ticket === id) lock = l
        else l.release()
      })
      .catch(() => {})
    startStats()
    stopScanner = startScanner(
      video.value,
      () => new Decoder(),
      async (frame) => {
        misses.value = frame ? 0 : misses.value + 1
        if (frame) {
          await transfer.receive(frame, stats?.detailed ? stats.written : undefined)
          // A pause can coincide with a pending write. Keep persisted
          // progress visible but never restart a stopped camera.
          info.value = transfer.info
          if (done.value && !busy.value) return verify()
        }
      },
      fail,
      () => stats,
    )
  } catch (e) {
    if (id === ticket) fail(e)
  }
}
async function verify() {
  stop()
  busy.value = true
  check.value = 0
  try {
    file.value = await transfer.file()
    decoder.postMessage({ file: file.value })
  } catch (e) {
    fail(e)
  }
}
function result({ data }) {
  if (data.error) return fail(data.error)
  if (data.progress != null) {
    check.value = Math.floor(data.progress * 100)
    return
  }
  if (data.hash !== meta.value.hash) return fail('完整性校验失败，禁止导出。请清理文件后重新接收。')
  download.value = URL.createObjectURL(file.value)
  check.value = -1
  busy.value = false
}
async function clear() {
  if (!info.value || busy.value) return
  const action = done.value ? '清理接收缓存' : '停止接收并删除未完成的文件'
  if (!confirm(action + '「' + meta.value.name + '」？接收进度将无法恢复。已另存的文件不受影响。'))
    return
  busy.value = true
  stop()
  try {
    await transfer.clear()
    report.value = undefined
    info.value = file.value = undefined
    if (download.value) URL.revokeObjectURL(download.value)
    download.value = error.value = ''
    misses.value = 0
    notice.value = '已清理文件和接收进度，可以开始新的传输。'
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
      <div class="preview">
        <video ref="video" muted autoplay playsinline v-show="live"></video>
        <div v-if="!live" class="camera">
          <Icon name="camera" />
          <p>{{ opening ? '正在打开相机…' : '将二维码完整放入取景框' }}</p>
        </div>
        <div class="overlay" aria-hidden="true"></div>
      </div>
      <p class="muted tip">
        {{
          live && misses > 30
            ? '未识别到数据，请对齐方框，保持手机与屏幕平行。'
            : '让二维码占取景框约八成，扫描时保持页面在前台。'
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
    <p v-if="notice" class="verified cluster" role="status"><Icon name="check" />{{ notice }}</p>
    <Diagnostics
      v-if="!done || report"
      :enabled="detailed"
      :live="live"
      :report="report"
      @toggle="toggleDiagnostics"
    />
    <section class="card" v-if="info">
      <div class="cluster">
        <Icon name="file" />
        <h2>{{ meta.name }}</h2>
        <button
          class="cleanup"
          :disabled="busy"
          @click="clear"
          :aria-label="done ? '清理接收缓存' : '清理未完成的文件'"
        >
          <Icon name="trash" />清理
        </button>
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
      <p v-if="live && codeRate != null" class="muted">识别 {{ codeRate.toFixed(1) }} 张/秒</p>
      <div v-if="!done" class="missing">
        <p>未完成 {{ total - info.done }} 段</p>
        <strong>{{ missing }}</strong>
        <p class="muted">首轮结束后，在电脑「指定补播」中输入以上段号。</p>
      </div>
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
      <p>手机与屏幕平行，三个大定位方块应在左上、右上和左下。</p>
      <p>
        打开「传输性能诊断」后，每 3
        秒更新一次。暂停扫描可查看本次诊断的平均值，继续扫描会重新统计。
      </p>
      <p>
        中断后选择相同文件和单码容量继续。如需放弃接收，点文件名旁的「清理」。完成后请先保存到「文件」，系统可能清除浏览器存储。
      </p>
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
video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.overlay {
  position: absolute;
  inset: 3px;
  pointer-events: none;
  background:
    linear-gradient(#93d5ff, #93d5ff) top left,
    linear-gradient(#93d5ff, #93d5ff) top right,
    linear-gradient(#93d5ff, #93d5ff) bottom left,
    linear-gradient(#93d5ff, #93d5ff) bottom right;
  background-size: 15px 15px;
  background-repeat: no-repeat;
  mask:
    linear-gradient(#000 0 0) content-box,
    linear-gradient(#000 0 0);
  mask-composite: exclude;
  padding: 2px;
  border-radius: 10px;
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
.missing strong {
  display: block;
  max-height: 6.4em;
  overflow: auto;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
  color: var(--blue);
  user-select: text;
}
.verified {
  color: #097860;
}
.card button,
.card a {
  margin-top: 12px;
}
.card .cleanup {
  margin: 0 0 0 auto;
  flex-shrink: 0;
  color: #b3261e;
  padding: 0 6px;
  gap: 5px;
}
.card .cleanup:active {
  background: #fff0ef;
}
.card .cleanup svg {
  color: inherit;
  width: 17px;
}

.privacy {
  justify-content: center;
  margin-top: 24px;
}
</style>
