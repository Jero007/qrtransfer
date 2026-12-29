<script setup lang="ts">
import { ref, computed, nextTick, onUnmounted } from 'vue'
import Brand from '../Brand.vue'
import Icon from '../Icon.vue'
import Artwork from './Artwork.vue'
import Encoder from './encode.worker.js?worker&inline'
import { size, duration } from '../common'
import { blocks, limit, widths } from '../core/protocol'
import './sender.css'

const picker = ref<HTMLInputElement>(),
  help = ref<HTMLDialogElement>(),
  stage = ref<HTMLElement>()
const lanes = ref(1),
  fps = ref(10),
  width = ref(512),
  drag = ref(false)
const file = ref<File>(),
  meta = ref(),
  error = ref(''),
  progress = ref(0)
const playing = ref(false),
  full = ref(false),
  target = ref(1),
  pin = ref(false)
const current = ref(1),
  round = ref(1),
  elapsed = ref(0),
  ready = ref(false)
const total = computed(() => (meta.value ? blocks(meta.value) : 1))
const speed = computed(() => size(lanes.value * fps.value * width.value))
let worker: Worker,
  timer: number,
  pending: any,
  busy = false,
  startAt = 0,
  offset = 0,
  restart = false

function pause() {
  if (playing.value) offset = performance.now() - startAt
  playing.value = false
  clearTimeout(timer)
}
function clear() {
  pause()
  worker?.terminate()
  file.value = meta.value = pending = undefined
  ready.value = busy = pin.value = restart = false
  target.value = current.value = round.value = 1
  progress.value = elapsed.value = offset = 0
  error.value = ''
  if (full.value) toggleFull()
}
function request() {
  if (busy || pending || !meta.value) return
  busy = true
  const args = restart ? { start: target.value - 1, pin: pin.value } : {}
  restart = false
  worker.postMessage({ ...args, lanes: lanes.value })
}
function paint(frames) {
  const list = stage.value!.querySelectorAll('canvas')
  frames.forEach(({ bits }, i) => {
    const c = list[i],
      side = Math.sqrt(bits.length)
    c.width = c.height = side
    const ctx = c.getContext('2d')!,
      pixels = ctx.createImageData(side, side)
    const colors = new Uint32Array(pixels.data.buffer)
    for (let j = 0; j < bits.length; j++) colors[j] = bits[j] ? 0xff000000 : 0xffffffff
    ctx.putImageData(pixels, 0, 0)
  })
  current.value = frames[0].b + 1
  round.value = frames[0].round + 1
  ready.value = true
}
function tick() {
  if (!playing.value) return
  if (pending) {
    paint(pending)
    pending = undefined
  }
  request()
  elapsed.value = (performance.now() - startAt) / 1000
  timer = window.setTimeout(tick, 1000 / fps.value)
}
function toggle() {
  if (playing.value) return pause()
  playing.value = true
  startAt = performance.now() - offset
  request()
  timer = window.setTimeout(tick, 1000 / fps.value)
}
function fail(message) {
  clear()
  error.value = message
}
function picked() {
  const input = picker.value!
  choose(input.files?.[0])
  input.value = ''
}
function layout(n: number) {
  lanes.value = n
  seek()
}
function choose(f?: File) {
  if (!f) return
  clear()
  if (f.size > limit) return fail('单个文件上限为 512 MiB，请先拆分文件。')
  file.value = f
  try {
    worker = new Encoder()
    worker.onerror = () => fail('无法启动编码线程，请使用新版 Chrome 或 Edge。')
    worker.onmessage = async ({ data }) => {
      if (data.error) return fail(data.error)
      if (data.progress != null) progress.value = Math.round(data.progress * 100)
      if (data.meta) {
        meta.value = data.meta
        restart = true
        await nextTick()
        request()
      }
      if (data.frames) {
        busy = false
        if (restart) return request()
        if (!ready.value) paint(data.frames)
        else pending = data.frames
      }
    }
    worker.postMessage({ file: f, width: width.value })
  } catch (e) {
    fail(e.message)
  }
}
function drop(e: DragEvent) {
  drag.value = false
  const files = e.dataTransfer.files
  if (files.length > 1) return fail('一次可传一个文件。多个文件请先打包为 ZIP。')
  choose(files[0])
}
function example() {
  const text = 'QRTrans · 离线试传成功\n\n此文本由电脑本地生成。完整文件已通过 SHA-256 校验。\n'
  const lines = Array.from(
    { length: 100 },
    (_, i) => String(i + 1).padStart(3, '0') + ' · 0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ\n',
  )
  choose(new File([text, ...lines], 'QRTrans-试传.txt', { type: 'text/plain' }))
}
function setWidth(w: number) {
  width.value = w
  if (file.value) choose(file.value)
}
function reset() {
  lanes.value = 1
  fps.value = 10
  setWidth(512)
}
async function seek() {
  if (!meta.value) return
  pause()
  target.value = Math.min(total.value, Math.max(1, Math.floor(target.value) || 1))
  pending = undefined
  ready.value = false
  restart = true
  await nextTick()
  request()
}
async function toggleFull() {
  full.value = !full.value
  try {
    if (full.value) await stage.value.requestFullscreen()
    else if (document.fullscreenElement) await document.exitFullscreen()
  } catch {
    /* CSS also fills the viewport on browsers without fullscreen. */
  }
}
document.addEventListener('fullscreenchange', () => (full.value = !!document.fullscreenElement))
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') full.value = false
  if (
    e.code === 'Space' &&
    ready.value &&
    !help.value.open &&
    !(e.target as HTMLElement).closest('button,input')
  ) {
    e.preventDefault()
    toggle()
  }
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause()
})
onUnmounted(clear)
</script>

<template>
  <div class="top">
    <header>
      <div class="cluster">
        <Brand /><span class="divider"></span><span class="side">电脑发送端</span>
      </div>
      <button class="guide" @click="help.showModal()"><Icon name="help" />使用指南</button>
    </header>
  </div>
  <main>
    <div class="row title">
      <h1>发送文件</h1>
      <span class="pill">离线模式</span>
    </div>
    <p class="error" v-if="error" role="alert">{{ error }}</p>
    <div class="layout">
      <section
        ref="stage"
        class="stage"
        :class="{ drag, full, active: file }"
        @dragover.prevent="drag = !file"
        @dragleave.self="drag = false"
        @drop.prevent="!file && drop($event)"
      >
        <div class="row hud">
          <span class="status" :class="{ on: playing }">{{
            !file ? '等待选择文件' : !ready ? '准备中' : playing ? '正在播放' : '已暂停'
          }}</span>
          <button
            v-if="file"
            class="icon"
            :aria-label="full ? '退出全屏' : '全屏显示'"
            @click="toggleFull"
          >
            <Icon :name="full ? 'shrink' : 'expand'" />
          </button>
          <span v-else class="mode">RaptorQ</span>
        </div>
        <input ref="picker" type="file" hidden @change="picked" />
        <div class="empty" v-if="!file">
          <Artwork />
          <h2>{{ drag ? '松开以添加文件' : '拖放文件到这里' }}</h2>
          <p>支持任意文件格式，单个文件最大 512 MiB</p>
          <div class="actions">
            <button class="primary" @click="picker.click()"><Icon name="upload" />选择文件</button>
            <button class="sample" @click="example">试传示例</button>
          </div>
        </div>
        <div v-else class="screen">
          <div class="codes" :class="'lanes' + lanes" v-show="ready">
            <canvas v-for="i in lanes" :key="i" :aria-label="'传输二维码 ' + i"></canvas>
          </div>
          <p v-if="!ready" role="status">
            {{ meta ? '正在生成二维码…' : '正在计算文件摘要 · ' + progress + '%' }}
          </p>
        </div>
        <div v-if="file" class="player row">
          <span>第 {{ current }} / {{ total }} 段 · 第 {{ round }} 轮</span>
          <button class="primary" :disabled="!ready" @click="toggle">
            <Icon :name="playing ? 'pause' : 'play'" />{{ playing ? '暂停播放' : '开始播放' }}
          </button>
          <span>{{ duration(elapsed) }}</span>
        </div>
        <div v-else class="footnote cluster"><Icon name="shield" />文件仅在本机处理，无需联网</div>
      </section>
      <aside class="card">
        <div class="row settings">
          <h2 class="cluster"><Icon name="settings" />传输设置</h2>
          <button class="link" :disabled="playing" @click="reset"><Icon name="reset" />重置</button>
        </div>
        <div class="file row" v-if="file">
          <Icon name="file" />
          <div>
            <strong>{{ file.name }}</strong
            ><small>{{ size(file.size) }}</small>
          </div>
          <button class="icon" aria-label="移除文件" @click="clear"><Icon name="close" /></button>
        </div>
        <div>
          <h3>二维码布局</h3>
          <div class="options lane">
            <button
              v-for="(label, i) in ['单码', '双码', '四码']"
              :key="label"
              :disabled="playing"
              :aria-pressed="lanes === 2 ** i"
              @click="layout(2 ** i)"
            >
              <span class="tiles" :class="'tiles' + i"><i v-for="v in 2 ** i" :key="v"></i></span
              >{{ label }}
            </button>
          </div>
        </div>
        <div>
          <div class="row">
            <h3>播放速度</h3>
            <b>{{ fps }} FPS</b>
          </div>
          <input
            aria-label="每秒播放帧数"
            type="range"
            min="2"
            max="30"
            v-model.number="fps"
            :style="{ '--fill': ((fps - 2) / 28) * 100 + '%' }"
          />
          <small class="row"><span>2 FPS</span><span>30 FPS</span></small>
        </div>
        <div>
          <h3>单码容量</h3>
          <div class="options">
            <button
              v-for="w in widths"
              :key="w"
              :disabled="playing"
              :aria-pressed="width === w"
              @click="setWidth(w)"
            >
              {{ w }} B
            </button>
          </div>
          <p class="muted" v-if="!file">容量越大，二维码越密。识别困难时可降低容量或播放速度。</p>
        </div>
        <div v-if="meta" class="seek">
          <h3>从指定分段开始</h3>
          <div class="row">
            <input
              type="number"
              min="1"
              :max="total"
              v-model.number="target"
              aria-label="起始分段"
            />
            <label><input type="checkbox" v-model="pin" />仅此段</label
            ><button class="secondary" @click="seek">定位</button>
          </div>
        </div>
        <div class="speed row">
          <span class="cluster"><Icon name="speed" />理论发送速度</span
          ><strong>{{ speed }}/s</strong>
        </div>
      </aside>
    </div>
    <div class="tips card row">
      <span class="phone"><Icon name="phone" /></span>
      <div>
        <h2>用 iPhone 接收</h2>
        <p class="muted">打开手机接收端，选择相同的二维码布局，将取景框对准电脑屏幕。</p>
      </div>
      <button class="link" @click="help.showModal()">连接指引<Icon name="next" /></button>
    </div>
  </main>
  <dialog ref="help">
    <div class="row">
      <h2>如何接收文件</h2>
      <button class="icon" aria-label="关闭" @click="help.close()"><Icon name="close" /></button>
    </div>
    <p>
      1. 将 receiver.zip 部署到 HTTPS 静态站点。在 iPhone 上用 Safari 访问，分享 →
      添加到主屏幕。首次打开需联网，等到「离线就绪」。
    </p>
    <p>
      2.
      在电脑上选择文件。手机打开接收端，选择相同布局并允许摄像头权限。将所有二维码完整放入取景框，再点「开始播放」。
    </p>
    <p>
      3.
      手机校验通过后保存文件，手动停止电脑播放。若有缺段，在电脑上输入段号，选「仅此段」后定位并播放。
    </p>
    <p>传输没有加密。请仅传输获准导出的文件，避免其他人拍摄屏幕。</p>
    <button class="primary" @click="help.close()">知道了</button>
  </dialog>
</template>
