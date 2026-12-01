<script setup>
// 统一「数据来源」条：网页看板各内容页共用，两行固定格式。
// 第一行：数据时间（范围）· 可信度 · 备注（如 CDP 新品未进 Excel）
// 第二行：全部来源（CDP01 订单 / CDP02 在售清单 / IMP01 活力EXCEL）
// 胶囊配色复用 captureBadges（与抓取分项一致）。
import { computed, onMounted, ref } from 'vue'
import { fetchHeartbeat, fetchLatestSnapshot } from '../services/automationApi.js'
import { formatDateTime } from '../services/beijingTime.js'
import { pillClass } from '../services/captureBadges.js'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
  range: { type: String, default: '近7天' },
  notes: { type: Array, default: () => [] },
})

const heartbeat = ref(null)
const snapshot = ref(null)

const activeNotes = computed(() => (props.notes || []).filter(Boolean))

function stepAt(key) {
  const steps = heartbeat.value?.payload?.capture?.steps || {}
  return steps[key]?.updatedAt || ''
}

function fmt(value) {
  return formatDateTime(value, '—')
}

async function load() {
  const [hb, snap] = await Promise.all([
    fetchHeartbeat(props.config, props.session, props.onSession || undefined).catch(() => null),
    fetchLatestSnapshot(props.config, props.session, props.onSession || undefined).catch(() => null),
  ])
  heartbeat.value = hb
  snapshot.value = snap
}

onMounted(load)
</script>

<template>
  <div class="space-y-1 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-[11px]">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span class="text-gray-500">
        数据时间：<span class="font-semibold text-gray-700">{{ range }}</span>
      </span>
      <span class="rounded bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">可信度：高（实时）</span>
      <span
        v-for="note in activeNotes"
        :key="note"
        class="rounded bg-sky-50 px-2 py-0.5 font-semibold text-sky-700"
      >{{ note }}</span>
    </div>
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span class="font-semibold text-gray-500">来源：</span>
      <span class="inline-flex items-center gap-1">
        <span class="rounded border px-1.5 py-0.5 text-[10px] font-black tracking-wider" :class="pillClass('CDP01')">CDP01</span>
        <span class="font-semibold text-gray-700">订单</span>
        <span class="text-gray-500">更新 {{ fmt(stepAt('orders')) }}</span>
      </span>
      <span class="inline-flex items-center gap-1">
        <span class="rounded border px-1.5 py-0.5 text-[10px] font-black tracking-wider" :class="pillClass('CDP02')">CDP02</span>
        <span class="font-semibold text-gray-700">在售清单</span>
        <span class="text-gray-500">更新 {{ fmt(stepAt('status')) }}</span>
      </span>
      <span class="inline-flex items-center gap-1">
        <span class="rounded border px-1.5 py-0.5 text-[10px] font-black tracking-wider" :class="pillClass('IMP01')">IMP01</span>
        <span class="font-semibold text-gray-700">活力EXCEL</span>
        <span class="text-gray-500">更新 {{ fmt(snapshot?.fetched_at) }}</span>
      </span>
    </div>
  </div>
</template>
