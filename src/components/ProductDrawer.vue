<script setup>
import { computed, ref, watch } from 'vue'
import { fetchEvents, fetchSnapshotSeries } from '../services/automationApi.js'
import { loadRow } from '../services/supabaseClient.js'
import ProductThumb from './ProductThumb.vue'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
  open: { type: Boolean, default: false },
  itemId: { type: String, default: '' },
})

const emit = defineEmits(['close'])

const loading = ref(false)
const error = ref('')
const item = ref(null)
const snapshots = ref([])
const events = ref([])

const series = computed(() => {
  const id = String(props.itemId || '')
  if (!id) return []
  return snapshots.value
    .map((snap) => {
      const rows = Array.isArray(snap.payload?.rows) ? snap.payload.rows : []
      const row = rows.find((entry) => String(entry.itemId) === id)
      if (!row) return null
      return {
        ds: String(snap.window_end || snap.fetched_at || '').slice(0, 10),
        exposure: Number(row.exposure) || 0,
        exposurePeople: Number(row.exposurePeople) || 0,
        viewCount: Number(row.viewCount) || 0,
        viewPeople: Number(row.viewPeople) || 0,
        inquiry: Number(row.inquiry) || 0,
      }
    })
    .filter(Boolean)
})

const METRICS = [
  { key: 'exposure', label: '曝光次数' },
  { key: 'exposurePeople', label: '曝光人数' },
  { key: 'viewCount', label: '浏览次数' },
  { key: 'viewPeople', label: '浏览人数' },
  { key: 'inquiry', label: '询单人数' },
]

const itemEvents = computed(() => {
  const id = String(props.itemId || '')
  return events.value
    .filter((event) => {
      if (String(event.item_id) === id) return true
      const old = String(event.data?.oldItemId || event.data?.matched || '')
      return event.type === 'repost' && old === id
    })
    .slice(0, 20)
})

const lineage = computed(() => {
  const id = String(props.itemId || '')
  const links = []
  for (const event of events.value) {
    if (event.type !== 'repost') continue
    const oldId = String(event.data?.oldItemId || event.data?.matched || '')
    const newId = String(event.item_id || '')
    if (oldId === id || newId === id) links.push({ oldId, newId })
  }
  return links
})

function sparkline(values) {
  const nums = values.map((value) => Number(value) || 0)
  const max = Math.max(...nums, 1)
  const min = Math.min(...nums, 0)
  const range = max - min || 1
  return nums
    .map((value, index) => {
      const x = (index / Math.max(nums.length - 1, 1)) * 100
      const y = 100 - ((value - min) / range) * 100
      return `${x},${y}`
    })
    .join(' ')
}

async function load() {
  if (!props.open || !props.itemId) return
  loading.value = true
  error.value = ''
  try {
    const [{ payload: vitality }, snaps, eventRows] = await Promise.all([
      loadRow(props.config, 'goofish_vitality', props.session, {
        onSession: props.onSession || undefined,
      }),
      fetchSnapshotSeries(props.config, props.session, props.onSession || undefined).catch(() => []),
      fetchEvents(props.config, props.session, props.onSession || undefined).catch(() => []),
    ])
    const list = Array.isArray(vitality?.vitality) ? vitality.vitality : []
    item.value = list.find((entry) => String(entry.itemId) === props.itemId) || null
    snapshots.value = snaps
    events.value = Array.isArray(eventRows) ? eventRows : []
  } catch (err) {
    error.value = err?.message || '读取商品详情失败'
  } finally {
    loading.value = false
  }
}

watch(
  () => [props.open, props.itemId],
  () => void load(),
  { immediate: true },
)
</script>

<template>
  <div v-if="open" class="modal-overlay" @click.self="emit('close')">
    <aside class="glass-modal ml-auto flex h-full w-full max-w-lg flex-col overflow-y-auto p-6">
      <div class="flex items-start justify-between gap-3">
        <h3 class="text-lg font-black text-gray-900">商品详情</h3>
        <button class="btn btn-outline btn-sm" @click="emit('close')">关闭</button>
      </div>

      <p v-if="error" class="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-danger">{{ error }}</p>
      <p v-if="loading" class="mt-6 text-center text-sm text-gray-400">
        <i class="fa-solid fa-circle-notch animate-spin" /> 正在读取…
      </p>

      <template v-else>
        <div class="mt-4 flex items-center gap-3">
          <ProductThumb :item-id="itemId" :pic-url="item?.picUrl || ''" :base="config.supabaseUrl" :size="56" />
          <div class="min-w-0">
            <p class="truncate text-sm font-bold text-gray-900">{{ item?.title || itemId }}</p>
            <p class="mt-1 font-mono text-[10px] text-gray-400">{{ itemId }}</p>
            <p class="mt-1 text-xs text-gray-500">
              <span v-if="item?.price">¥{{ item.price }}</span>
              <span v-if="item?.createTime"> · 上架 {{ String(item.createTime).slice(0, 10) }}</span>
            </p>
          </div>
        </div>

        <section class="mt-5">
          <p class="text-sm font-bold text-gray-800">趋势曲线 <span class="text-[11px] font-normal text-gray-400">平滑趋势（估算）</span></p>
          <p v-if="series.length < 2" class="mt-2 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-500">
            数据累积中：至少需要 2 次导入才能画趋势。
          </p>
          <div v-else class="mt-2 space-y-2">
            <div v-for="metric in METRICS" :key="metric.key" class="rounded-lg border border-gray-100 p-2">
              <div class="flex items-center justify-between text-[11px] text-gray-500">
                <span>{{ metric.label }}</span>
                <span class="font-mono">{{ series.at(-1)?.[metric.key] ?? '—' }}</span>
              </div>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" class="mt-1 h-8 w-full">
                <polyline
                  :points="sparkline(series.map((row) => row[metric.key]))"
                  fill="none"
                  stroke="#0066cc"
                  stroke-width="2"
                  vector-effect="non-scaling-stroke"
                />
              </svg>
            </div>
          </div>
        </section>

        <section v-if="lineage.length" class="mt-5">
          <p class="text-sm font-bold text-gray-800">重发血缘</p>
          <div class="mt-2 space-y-1 text-xs text-gray-600">
            <p v-for="(link, index) in lineage" :key="index">
              <span class="font-mono">{{ link.oldId }}</span>
              <i class="fa-solid fa-arrow-right mx-1 text-gray-400" />
              <span class="font-mono">{{ link.newId }}</span>
            </p>
          </div>
        </section>

        <section class="mt-5">
          <p class="text-sm font-bold text-gray-800">动作记录</p>
          <p v-if="!itemEvents.length" class="mt-2 text-xs text-gray-400">暂无记录</p>
          <ul v-else class="mt-2 space-y-1 text-xs text-gray-600">
            <li v-for="event in itemEvents" :key="event.id || `${event.type}-${event.occurred_at}`" class="flex justify-between gap-2">
              <span>{{ event.type }}</span>
              <span class="text-gray-400">{{ String(event.occurred_at || '').slice(0, 16).replace('T', ' ') }}</span>
            </li>
          </ul>
        </section>
      </template>
    </aside>
  </div>
</template>
