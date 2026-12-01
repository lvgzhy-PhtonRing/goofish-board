<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  createCaptureCommand,
  fetchHeartbeat,
  fetchLatestCommand,
  fetchLatestSnapshot,
  hasCaptureSucceededSince,
} from '../services/automationApi.js'
import { deriveCaptureStatus, startOfTodayIso } from '../services/captureCommands.js'
import { formatDateTime as formatDateTimeBj } from '../services/beijingTime.js'
import { stepCode, pillClass, statusDot, stepStatus } from '../services/captureBadges.js'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
})

const emit = defineEmits(['open-action'])

const heartbeat = ref(null)
const latestCommand = ref(null)
const todaySuccess = ref(false)
const latestSnapshot = ref(null)
const busy = ref(false)
const error = ref('')
const dismissed = ref(false)
let timer = null

const status = computed(() =>
  deriveCaptureStatus({
    heartbeat: heartbeat.value,
    latestCommand: latestCommand.value,
    todaySuccess: todaySuccess.value,
    capture: capture.value,
  }),
)

const TONE = {
  offline: 'text-danger',
  capturing: 'text-primary',
  'login-required': 'text-warning',
  queued: 'text-primary',
  failed: 'text-danger',
  partial: 'text-warning',
  done: 'text-success',
  idle: 'text-warning',
}
const ICON = {
  offline: 'fa-plug-circle-xmark',
  capturing: 'fa-arrows-rotate',
  'login-required': 'fa-right-to-bracket',
  queued: 'fa-clock',
  failed: 'fa-triangle-exclamation',
  partial: 'fa-circle-half-stroke',
  done: 'fa-circle-check',
  idle: 'fa-circle-exclamation',
}

const toneClass = computed(() => TONE[status.value.mode] || 'text-gray-600')
const iconClass = computed(() => ICON[status.value.mode] || 'fa-circle-info')

const lastCaptureAt = computed(() => heartbeat.value?.payload?.last_success_at || '')

// 统一抓取分项状态（与本地控制台同一模型）
const capture = computed(() => heartbeat.value?.payload?.capture || null)
const captureSteps = computed(() => {
  const cs = capture.value
  if (!cs?.steps) return []
  return ['orders', 'status', 'events', 'metrics', 'shopMetrics', 'vitality']
    .filter((key) => cs.steps[key])
    .map((key) => ({
      key,
      code: stepCode(cs.steps[key].code, key),
      status: stepStatus({ ok: cs.steps[key].ok, skipped: cs.steps[key].skipped, has: true }),
      ok: Boolean(cs.steps[key].ok),
      skipped: Boolean(cs.steps[key].skipped),
      label: cs.steps[key].label || key,
      detail: cs.steps[key].detail || '',
      updatedAt: cs.steps[key].updatedAt || '',
      lastSuccessAt: cs.steps[key].lastSuccessAt || '',
    }))
})
const captureTone = computed(() => {
  const overall = capture.value?.overall
  if (overall === 'success') return 'text-emerald-600'
  if (overall === 'partial') return 'text-amber-600'
  if (overall === 'failed') return 'text-rose-600'
  return 'text-gray-400'
})

const excelDays = computed(() => {
  const fetched = latestSnapshot.value?.fetched_at
  if (!fetched) return null
  const from = new Date(fetched)
  if (Number.isNaN(from.getTime())) return null
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
  return Math.round((startOfDay(new Date()) - startOfDay(from)) / 86_400_000)
})

const excelState = computed(() => {
  const days = excelDays.value
  if (days === null) return { label: 'Excel：暂无记录', tone: 'bg-gray-100 text-gray-600' }
  if (days > 7) return { label: `Excel 已 ${days} 天未导入（数据缺口）`, tone: 'bg-red-50 text-red-700' }
  if (days > 3) return { label: `Excel 已 ${days} 天未导入（逾期）`, tone: 'bg-amber-50 text-amber-800' }
  if (days >= 2) return { label: `Excel 已 ${days} 天，可以导出了`, tone: 'bg-amber-50 text-amber-800' }
  return { label: days === 0 ? 'Excel：今天已导入' : 'Excel：1 天前导入', tone: 'bg-emerald-50 text-emerald-700' }
})

const showPrompt = computed(
  () => !dismissed.value && ['idle', 'offline', 'login-required', 'failed'].includes(status.value.mode),
)

function formatTime(value) {
  return formatDateTimeBj(value, '—')
}

async function refresh() {
  if (!props.config || !props.session) return
  try {
    error.value = ''
    const [hb, cmd, snapshot] = await Promise.all([
      fetchHeartbeat(props.config, props.session, props.onSession || undefined).catch(() => null),
      fetchLatestCommand(props.config, props.session, props.onSession || undefined).catch(() => null),
      fetchLatestSnapshot(props.config, props.session, props.onSession || undefined).catch(() => null),
    ])
    heartbeat.value = hb
    latestCommand.value = cmd
    latestSnapshot.value = snapshot
    todaySuccess.value = await hasCaptureSucceededSince(
      props.config,
      props.session,
      startOfTodayIso(),
      props.onSession || undefined,
    ).catch(() => false)
  } catch (err) {
    error.value = err?.message || '读取抓取状态失败'
  }
}

async function requestCapture() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await createCaptureCommand(props.config, props.session, props.onSession || undefined)
    await refresh()
  } catch (err) {
    error.value = err?.message || '请求抓取失败'
  } finally {
    busy.value = false
  }
}

function dismiss() {
  dismissed.value = true
  try {
    sessionStorage.setItem('capture_prompt_dismissed', '1')
  } catch {
    // 忽略
  }
}

function startPolling() {
  stopPolling()
  timer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return
    void refresh()
  }, 15_000)
}

function stopPolling() {
  if (timer) clearInterval(timer)
  timer = null
}

onMounted(() => {
  try {
    dismissed.value = sessionStorage.getItem('capture_prompt_dismissed') === '1'
  } catch {
    dismissed.value = false
  }
  void refresh()
  startPolling()
})

onUnmounted(stopPolling)
</script>

<template>
  <section class="mb-3 space-y-1.5">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-[11px]">
      <span class="flex items-center gap-1.5 font-bold" :class="toneClass">
        <i class="fa-solid" :class="[iconClass, status.mode === 'capturing' ? 'animate-spin' : '']" />
        {{ status.label }}
      </span>
      <span class="text-gray-500">{{ status.detail }}</span>
      <span v-if="capture" class="font-semibold" :class="captureTone">
        上次抓取：{{ capture.overallLabel }}
      </span>
      <span v-if="lastCaptureAt" class="text-gray-400">上次完整成功：{{ formatTime(lastCaptureAt) }}</span>
      <span class="rounded px-2 py-0.5 font-semibold" :class="excelState.tone">{{ excelState.label }}</span>
      <div class="ml-auto flex items-center gap-1.5">
        <button class="btn btn-outline btn-xs" @click="emit('open-action')">
          <i class="fa-solid fa-pen-to-square" />登记动作
        </button>
        <button class="btn btn-primary btn-xs" :disabled="busy" @click="requestCapture">
          <i class="fa-solid fa-download" />请求抓取
        </button>
        <button class="btn btn-outline btn-xs" :disabled="busy" @click="refresh">
          <i class="fa-solid fa-arrows-rotate" />刷新状态
        </button>
      </div>
    </div>

    <div
      v-if="captureSteps.length"
      class="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-[11px]"
    >
      <span class="font-bold text-gray-500">抓取分项</span>
      <span
        v-for="step in captureSteps"
        :key="step.key"
        class="flex items-center gap-1.5"
        :title="step.detail"
      >
        <span
          class="rounded border px-1.5 py-0.5 text-[10px] font-black tracking-wider"
          :class="pillClass(step.code)"
        >{{ step.code }}</span>
        <span class="font-semibold text-gray-700">{{ step.label }}</span>
        <span class="h-2 w-2 rounded-full" :class="statusDot(step.status)"></span>
        <span :class="step.skipped ? 'text-gray-400' : step.ok ? 'text-emerald-600' : 'text-rose-600'">{{ step.skipped ? '跳过' : step.ok ? '成功' : '失败' }}</span>
        <span class="text-gray-400">{{ formatTime(step.updatedAt) }}</span>
        <span v-if="step.lastSuccessAt && step.lastSuccessAt !== step.updatedAt" class="text-gray-400">
          （最后成功 {{ formatTime(step.lastSuccessAt) }}）
        </span>
      </span>
    </div>

    <div
      v-if="showPrompt"
      class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900"
    >
      <i class="fa-solid fa-triangle-exclamation" />
      <span>
        <template v-if="status.mode === 'offline'">本地程序离线：请在电脑上启动 goofish 托盘程序。</template>
        <template v-else-if="status.mode === 'login-required'">闲鱼未登录：请在电脑浏览器登录后再抓取。</template>
        <template v-else-if="status.mode === 'failed'">{{ status.detail }}，可重试。</template>
        <template v-else>今天还没有抓取，建议现在抓取一次。</template>
      </span>
      <div class="ml-auto flex gap-1.5">
        <button class="btn btn-primary btn-xs" :disabled="busy" @click="requestCapture">立即抓取</button>
        <button class="btn btn-outline btn-xs" @click="dismiss">稍后</button>
      </div>
    </div>

    <p v-if="error" class="rounded-lg bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-danger">{{ error }}</p>
  </section>
</template>
