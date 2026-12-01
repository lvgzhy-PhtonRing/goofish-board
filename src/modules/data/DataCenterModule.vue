<script setup>
import { computed, onMounted, ref } from 'vue'
import { fetchHeartbeat, fetchSnapshots } from '../../services/automationApi.js'
import { formatShort } from '../../services/beijingTime.js'
import { overallTone, pillClass, statusDot, stepCode, stepStatus } from '../../services/captureBadges.js'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
})

const loading = ref(true)
const error = ref('')
const snapshots = ref([])
const capture = ref(null)
const importHistory = ref(null)

// CDP 抓取分项：固定顺序，与本地控制台同一模型
const STEP_ORDER = ['orders', 'status', 'events', 'metrics', 'shopMetrics', 'vitality']

const captureStepRows = computed(() => {
  const steps = capture.value?.steps
  if (!steps) return []
  return STEP_ORDER
    .map((key) => ({ key, step: steps[key] }))
    .filter(({ step }) => Boolean(step))
    .map(({ key, step }) => ({
      key,
      code: stepCode(step.code, key),
      label: step.label || key,
      status: stepStatus({ ok: step.ok, skipped: step.skipped, has: true }),
      ok: Boolean(step.ok),
      skipped: Boolean(step.skipped),
      detail: step.detail || '',
      updatedAt: step.updatedAt || '',
    }))
})

const overallToneCls = computed(() => overallTone(capture.value?.overall).text)
const overallLabel = computed(() => capture.value?.overallLabel || '')

const activeSnapshots = computed(() =>
  snapshots.value.filter((row) => !row.deleted_at && row.window_start && row.window_end),
)

const coveredDates = computed(() => {
  const set = new Set()
  for (const row of activeSnapshots.value) {
    const start = new Date(`${row.window_start}T00:00:00`)
    const end = new Date(`${row.window_end}T00:00:00`)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue
    for (let day = new Date(start); day <= end; day.setDate(day.getDate() + 1)) {
      const pad = (n) => String(n).padStart(2, '0')
      set.add(`${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`)
    }
  }
  return set
})

const calendar = computed(() => {
  const days = []
  const today = new Date()
  for (let i = 29; i >= 0; i -= 1) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    const pad = (n) => String(n).padStart(2, '0')
    const key = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
    days.push({ key, label: key.slice(5), covered: coveredDates.value.has(key) })
  }
  return days
})

const gaps = computed(() => calendar.value.filter((day) => !day.covered).map((day) => day.label))

function formatTime(value) {
  return formatShort(value, '—')
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [snaps, hb] = await Promise.all([
      fetchSnapshots(props.config, props.session, props.onSession || undefined),
      fetchHeartbeat(props.config, props.session, props.onSession || undefined).catch(() => null),
    ])
    snapshots.value = snaps
    capture.value = hb?.payload?.capture || null
    importHistory.value = hb?.payload?.importHistory || null
  } catch (err) {
    error.value = err?.message || '读取数据中心失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="mx-auto w-full max-w-[1440px] space-y-5 pb-10">
    <header class="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
      <div>
        <h1 class="text-2xl font-black tracking-tight text-gray-900">数据中心</h1>
        <p class="mt-1 max-w-3xl text-sm text-gray-500">数据是否新鲜完整：CDP 抓取分项、覆盖日历与 Excel 导入历史。</p>
      </div>
      <button class="btn btn-outline" :disabled="loading" @click="load">
        <i class="fa-solid fa-arrows-rotate" :class="loading ? 'animate-spin' : ''" />刷新
      </button>
    </header>

    <p v-if="error" class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-danger">{{ error }}</p>

    <section class="apple-card">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-sm font-bold text-gray-800">CDP 抓取分项</p>
        <span
          v-if="overallLabel"
          class="rounded px-2 py-0.5 text-xs font-bold"
          :class="overallToneCls"
        >{{ overallLabel }}</span>
      </div>
      <p v-if="!captureStepRows.length" class="mt-3 text-sm text-gray-400">
        暂无分项记录：完成一次抓取后自动显示六项状态与时间。
      </p>
      <ul v-else class="mt-2 divide-y divide-gray-100">
        <li
          v-for="step in captureStepRows"
          :key="step.key"
          class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"
        >
          <span
            class="rounded border px-2 py-0.5 text-[10px] font-black tracking-wider"
            :class="pillClass(step.code)"
          >{{ step.code }}</span>
          <span class="w-20 font-bold text-gray-700">{{ step.label }}</span>
          <span class="h-2.5 w-2.5 rounded-full" :class="statusDot(step.status)" />
          <span
            class="w-14 font-bold"
            :class="step.skipped ? 'text-gray-400' : step.ok ? 'text-emerald-600' : 'text-rose-600'"
          >
            {{ step.skipped ? '跳过' : step.ok ? '成功' : '失败' }}
          </span>
          <span class="max-w-[240px] truncate text-xs text-gray-500">{{ step.detail }}</span>
          <span v-if="step.updatedAt" class="ml-auto text-right text-xs text-gray-400">
            更新 {{ formatTime(step.updatedAt) }}
          </span>
        </li>
      </ul>
    </section>

    <section class="apple-card">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-sm font-bold text-gray-800">覆盖日历（最近 30 天）</p>
        <p class="text-xs text-gray-500">
          缺口：<span class="font-semibold text-amber-700">{{ gaps.length ? gaps.join('、') : '无' }}</span>
        </p>
      </div>
      <div class="mt-3 flex flex-wrap gap-1.5">
        <span
          v-for="day in calendar"
          :key="day.key"
          class="rounded px-1.5 py-1 text-[10px] font-semibold"
          :class="day.covered ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-400'"
          :title="day.covered ? `${day.key} 已覆盖` : `${day.key} 缺口`"
        >
          {{ day.label }}
        </span>
      </div>
    </section>

    <section class="apple-card">
      <p class="text-sm font-bold text-gray-800">Excel 导入历史</p>
      <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <p class="mb-1 text-xs font-bold text-gray-500">商品活力</p>
          <ul v-if="importHistory?.vitality?.length" class="space-y-1">
            <li
              v-for="(entry, idx) in importHistory.vitality"
              :key="idx"
              class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"
            >
              <span class="font-mono text-gray-400">{{ formatTime(entry.at) }}</span>
              <span
                class="rounded px-1.5 py-0.5 text-[10px] font-bold"
                :class="entry.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'"
              >{{ entry.ok ? '成功' : '失败' }}</span>
              <span class="truncate text-gray-600" :title="entry.file">{{ entry.file }}</span>
              <span class="text-gray-400">{{ entry.message }}</span>
            </li>
          </ul>
          <p v-else class="text-xs text-gray-400">暂无活力导入记录。</p>
        </div>
        <div>
          <p class="mb-1 text-xs font-bold text-gray-500">促销报表</p>
          <ul v-if="importHistory?.promo?.length" class="space-y-1">
            <li
              v-for="(entry, idx) in importHistory.promo"
              :key="idx"
              class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"
            >
              <span class="font-mono text-gray-400">{{ formatTime(entry.at) }}</span>
              <span
                class="rounded px-1.5 py-0.5 text-[10px] font-bold"
                :class="entry.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'"
              >{{ entry.ok ? '成功' : '失败' }}</span>
              <span class="truncate text-gray-600" :title="entry.file">{{ entry.file }}</span>
              <span class="text-gray-400">{{ entry.message }}</span>
            </li>
          </ul>
          <p v-else class="text-xs text-gray-400">暂无促销导入记录。</p>
        </div>
      </div>
    </section>
  </div>
</template>
