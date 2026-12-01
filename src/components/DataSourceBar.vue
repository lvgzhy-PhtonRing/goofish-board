<script setup>
// 统一「数据来源」条：网页看板各内容页共用，避免各页自说自话。
// 固定三项来源 + 可信度：CDP01 订单 / CDP02 在售清单 / 活力EXCEL。
import { onMounted, ref } from 'vue'
import { fetchHeartbeat, fetchLatestSnapshot } from '../services/automationApi.js'
import { formatDateTime } from '../services/beijingTime.js'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
})

const heartbeat = ref(null)
const snapshot = ref(null)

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
  <span class="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-700">
    <span class="font-semibold">来源：</span>
    <span>CDP01 订单 更新 {{ fmt(stepAt('orders')) }}</span>
    <span>· CDP02 在售清单 更新 {{ fmt(stepAt('status')) }}</span>
    <span>· 活力EXCEL · 更新 {{ fmt(snapshot?.fetched_at) }}</span>
    <span class="font-semibold">· 可信度：高（实时）</span>
  </span>
</template>
