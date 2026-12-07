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
import { deriveDeviceStatus, fetchDevices, fetchLease, setActiveDevice } from '../services/lease.js'
import { formatDateTime as formatDateTimeBj } from '../services/beijingTime.js'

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
const leaseRow = ref(null)
const devices = ref([])
const transferOpen = ref(false)
const deviceError = ref('')
let timer = null

const captureStatus = computed(() =>
  deriveCaptureStatus({
    heartbeat: heartbeat.value,
    latestCommand: latestCommand.value,
    todaySuccess: todaySuccess.value,
    capture: capture.value,
  }),
)

// 管理权来自云端租约：没有机器在管理时，绝不能显示「正常」
const deviceStatus = computed(() =>
  deriveDeviceStatus({
    lease: leaseRow.value,
    devices: devices.value,
    heartbeat: heartbeat.value,
  }),
)

const BLOCKING_DEVICE_MODE = new Set(['released', 'active-offline'])
const captureBlocked = computed(() => BLOCKING_DEVICE_MODE.has(deviceStatus.value.mode))

const status = computed(() => {
  const device = deviceStatus.value
  if (device.mode === 'handed-over-wait') {
    return { mode: 'queued', label: device.label, detail: device.detail }
  }
  if (BLOCKING_DEVICE_MODE.has(device.mode)) {
    return { mode: 'offline', label: device.label, detail: device.detail }
  }
  return captureStatus.value
})

const DEVICE_TONE = {
  managing: 'text-success',
  'handed-over-wait': 'text-primary',
  released: 'text-danger',
  'active-offline': 'text-danger',
  unknown: 'text-warning',
}
const deviceTone = computed(() => DEVICE_TONE[deviceStatus.value.mode] || 'text-gray-600')

const otherDevices = computed(() =>
  devices.value.filter((device) => device.device_id !== leaseRow.value?.active_device),
)
const partner = computed(() => otherDevices.value[0] || null)
const canTransfer = computed(() => Boolean(leaseRow.value?.active_device) && otherDevices.value.length > 0)

const offlineHint = computed(() =>
  BLOCKING_DEVICE_MODE.has(deviceStatus.value.mode)
    ? deviceStatus.value.detail
    : '本地程序离线：请在电脑上启动 goofish 托盘程序。',
)

function seenText(value) {
  if (!value) return '从未上线'
  const at = new Date(value).getTime()
  if (Number.isNaN(at)) return '时间未知'
  const minutes = Math.round((Date.now() - at) / 60_000)
  if (minutes <= 0) return '刚刚在线'
  if (minutes < 60) return `${minutes} 分钟前`
  return `${Math.round(minutes / 60)} 小时前`
}

async function transferTo(device) {
  if (busy.value) return
  const name = device.name || device.device_id
  if (!window.confirm(`确认把管理权移交给「${name}」？移交后当前机器会自动停止抓取。`)) return
  busy.value = true
  deviceError.value = ''
  try {
    await setActiveDevice(
      props.config,
      props.session,
      device.device_id,
      device.name,
      props.onSession || undefined,
    )
    transferOpen.value = false
    await refresh()
  } catch (err) {
    deviceError.value = err?.message || '移交失败'
  } finally {
    busy.value = false
  }
}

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
    const [leaseData, deviceRows] = await Promise.all([
      fetchLease(props.config, props.session, props.onSession || undefined).catch(() => null),
      fetchDevices(props.config, props.session, props.onSession || undefined).catch(() => []),
    ])
    leaseRow.value = leaseData
    devices.value = deviceRows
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
  if (captureBlocked.value) {
    error.value = '当前没有机器在管理，请先在那台电脑上接管后再请求抓取'
    return
  }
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
      <span v-if="lastCaptureAt" class="text-gray-400">上次完整成功：{{ formatTime(lastCaptureAt) }}</span>
      <span class="rounded px-2 py-0.5 font-semibold" :class="excelState.tone">{{ excelState.label }}</span>
      <div class="ml-auto flex items-center gap-1.5">
        <button class="btn btn-outline btn-xs" @click="emit('open-action')">
          <i class="fa-solid fa-pen-to-square" />登记动作
        </button>
        <button class="btn btn-primary btn-xs" :disabled="busy || captureBlocked" @click="requestCapture">
          <i class="fa-solid fa-download" />请求抓取
        </button>
        <button class="btn btn-outline btn-xs" :disabled="busy" @click="refresh">
          <i class="fa-solid fa-arrows-rotate" />刷新状态
        </button>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-[11px]">
      <span class="flex items-center gap-1.5 font-bold" :class="deviceTone">
        <i class="fa-solid fa-server" />{{ deviceStatus.label }}
      </span>
      <span class="text-gray-500">{{ deviceStatus.detail }}</span>
      <span v-if="partner" class="text-gray-400">
        另一台：{{ partner.name }}（{{ partner.role === 'standby' ? '待命' : partner.role }}，{{ seenText(partner.last_seen) }}）
      </span>
      <div class="ml-auto flex items-center gap-1.5">
        <button class="btn btn-outline btn-xs" :disabled="busy || !canTransfer" @click="transferOpen = !transferOpen">
          <i class="fa-solid fa-right-left" />移交管理权
        </button>
      </div>
    </div>

    <div v-if="transferOpen" class="rounded-xl border border-gray-200 bg-white px-3 py-2 text-[11px]">
      <p class="mb-1 text-gray-500">
        移交后目标机 15 秒内生效，旧机随即停手；目标机需已启动托盘程序，否则会显示「等待上线」。
      </p>
      <p v-if="!otherDevices.length" class="text-gray-400">
        还没有其他设备上线过：先在那台机器启动一次托盘程序，再回来移交。
      </p>
      <div v-else class="flex flex-wrap gap-1.5">
        <button
          v-for="device in otherDevices"
          :key="device.device_id"
          class="btn btn-primary btn-xs"
          :disabled="busy"
          @click="transferTo(device)"
        >
          交给 {{ device.name }}（{{ seenText(device.last_seen) }}）
        </button>
      </div>
      <p v-if="deviceError" class="mt-1 font-semibold text-danger">{{ deviceError }}</p>
    </div>

    <div
      v-if="showPrompt"
      class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900"
    >
      <i class="fa-solid fa-triangle-exclamation" />
      <span>
        <template v-if="status.mode === 'offline'">{{ offlineHint }}</template>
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
