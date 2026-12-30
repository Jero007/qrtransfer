<script setup lang="ts">
import { computed } from 'vue'
import Icon from '../Icon.vue'
import { size } from '../common'
import type { ScanStats } from './stats'

type Report = ReturnType<ScanStats['sample']> & {
  summary: boolean
  width: number
  height: number
}
const props = defineProps<{ enabled: boolean; live: boolean; report?: Report }>()
defineEmits(['toggle'])
const ms = (n: number | null) => (n == null ? '—' : n.toFixed(1) + ' ms')
const percent = (n: number | null) => (n == null ? '—' : (100 * n).toFixed(1) + '%')
const hint = computed(() => {
  const r = props.report
  if (!r || r.summary) return ''
  if (!r.fps) return '未收到新画面，请检查相机或重新开始扫描。'
  if (!r.attempts) return '尚无解码结果，请保持页面在前台。'
  if (!r.success) return '尚未识别到有效码，请检查取景、对焦和屏幕反光。'
  if (r.repeats === 1) return '画面中的码没有变化，请确认电脑正在播放。'
  if (!r.rate) return '本轮进度没有增加，请查看未完成段号，按需补播。'
  return ''
})
</script>

<template>
  <section class="diagnostics">
    <button type="button" role="switch" :aria-checked="enabled" @click="$emit('toggle')">
      <Icon name="speed" />传输性能诊断
      <span aria-hidden="true" class="switch"></span>
    </button>
    <div v-if="enabled" class="panel">
      <p v-if="!report" class="muted" role="status">
        {{ live ? '正在采样，约 3 秒后显示结果…' : '开始扫描后每 3 秒更新，暂停可查看平均值。' }}
      </p>
      <template v-else>
        <div class="row muted">
          <span
            >{{ report.summary ? '本次平均' : '最近' }} · {{ report.seconds.toFixed(1) }} 秒</span
          >
          <span v-if="report.width">{{ report.width }} × {{ report.height }}</span>
        </div>
        <dl class="overview">
          <div>
            <dt>有效速度</dt>
            <dd>{{ size(report.rate) }}/s</dd>
          </div>
          <div>
            <dt>识别成功率</dt>
            <dd>{{ percent(report.success) }}</dd>
          </div>
          <div>
            <dt>重复率</dt>
            <dd>{{ percent(report.repeats) }}</dd>
          </div>
        </dl>
        <dl class="details">
          <div>
            <dt>视频帧率{{ report.estimated ? '（估算）' : '' }}</dt>
            <dd>{{ report.fps.toFixed(1) }} FPS</dd>
          </div>
          <div>
            <dt>实际采样</dt>
            <dd>{{ report.captured.toFixed(1) }} FPS</dd>
          </div>
          <div>
            <dt>解码次数</dt>
            <dd>{{ report.attempts.toFixed(1) }} 次/秒</dd>
          </div>
          <div>
            <dt>平均解码</dt>
            <dd>{{ ms(report.decodeMs) }}</dd>
          </div>
          <div>
            <dt>每帧采样</dt>
            <dd>{{ ms(report.captureMs) }}</dd>
          </div>
          <div>
            <dt>每批写入</dt>
            <dd>{{ ms(report.writeMs) }}</dd>
          </div>
          <div>
            <dt>识别速率</dt>
            <dd>{{ report.codeRate.toFixed(1) }} 张/秒</dd>
          </div>
        </dl>
        <p v-if="hint" class="hint">{{ hint }}</p>
        <p class="muted">
          成功率按解码次数计算。重复率统计连续识别到相同码的比例。— 表示暂无样本。
        </p>
      </template>
    </div>
  </section>
</template>

<style scoped>
.diagnostics {
  margin-top: 12px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: white;
  font-variant-numeric: tabular-nums;
}
button {
  width: 100%;
  min-height: 50px;
  padding: 0 16px;
  font-size: 0.95rem;
}
svg,
.overview dd {
  color: var(--blue);
}
.switch {
  margin-left: auto;
  width: 40px;
  padding: 3px;
  background: #74839b;
  border-radius: 20px;
}
.switch::after {
  content: '';
  display: block;
  height: 18px;
  width: 18px;
  border-radius: 50%;
  background: white;
}
[aria-checked='true'] .switch {
  background: var(--blue);
}
[aria-checked='true'] .switch::after {
  transform: translateX(16px);
}
.panel {
  padding: 0 14px 14px;
}
dl {
  display: grid;
  gap: 10px 8px;
  margin: 10px 0;
}
.overview {
  grid-template-columns: 1.35fr 1fr 1fr;
  padding: 10px 6px;
  background: #eff4ff;
  border-radius: 10px;
  text-align: center;
}
.details {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin: 14px 0;
}
dt,
.muted {
  font-size: 0.8rem;
  color: #53647e;
}
dd {
  margin: 3px 0 0;
  font-weight: 600;
  font-size: 0.94rem;
}
.hint {
  color: #825609;
  margin-bottom: 6px;
  font-size: 0.88rem;
}
</style>
