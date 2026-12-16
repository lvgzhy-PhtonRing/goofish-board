<script setup>
import { computed, inject, onMounted, ref } from 'vue'
import {
  fetchDailyMetrics,
  fetchEvents,
  fetchPromoStats,
  fetchPromotions,
  fetchShopStatus,
  fetchSnapshotSeries,
} from '../../services/automationApi.js'
import { loadRow } from '../../services/supabaseClient.js'
import { afterWindow, attributionActions, buildDailySeries, buildDayEvents, changeDisplay, collectItemMeta, dayContext, METRIC_KEYS, pickDefaultDay, soldGroupSummary } from '../../engine/trend.js'
import { buildAlerts } from '../../engine/alerts.js'
import { compare } from '../../engine/attribution.js'
import { mergeEvents } from '../../services/eventMerge.js'
import { eventDay } from '../../services/events.js'
import TrendChart from '../../components/charts/TrendChart.vue'
import EventLanes from '../../components/charts/EventLanes.vue'
import ProductThumb from '../../components/ProductThumb.vue'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
})

const openProduct = inject('openProduct', null)

const loading = ref(true)
const error = ref('')
const dailyError = ref('')
const eventsError = ref('')
const dailyRows = ref([])
const rawEvents = ref([])
const promos = ref([])
const promoStats = ref([])
const snapshots = ref([])
const shopStatus = ref(null)
const itemList = ref([])
const indicator = ref('exposure')
const rangeKey = ref('30')
const selectedDay = ref('')

const groups = [
  { key: 'exposure', label: '曝光', pv: 'showPv', uv: 'showUv' },
  { key: 'view', label: '浏览', pv: 'ipv', uv: 'ipvUv' },
  { key: 'visit', label: '访问', pv: 'vstPv', uv: 'vstUv' },
]
const ranges = [
  { key: '14', label: '14天', days: 14 },
  { key: '30', label: '30天', days: 30 },
  { key: 'all', label: '全部', days: null },
]
const TYPE_LABELS = {
  discovered: '上新',
  repost: '重发',
  relisted: '补货',
  price_change: '降价',
  edit: '编辑',
  title_change: '改标题',
  image_change: '换首图',
  offline: '下架',
  sold: '售出',
  pay_increment: '支付增加',
  refund_increment: '退款增加',
}
const CONTEXT_METRICS = [
  { key: 'showPv', label: '曝光次数', format: 'int' },
  { key: 'showUv', label: '曝光人数', format: 'int' },
  { key: 'ipv', label: '浏览量', format: 'int' },
  { key: 'ipvUv', label: '浏览人数', format: 'int' },
  { key: 'vstPv', label: '访问次数', format: 'int' },
  { key: 'vstUv', label: '访问人数', format: 'int' },
  { key: 'chatUv', label: '询单人数', format: 'int' },
  { key: 'ctr', label: '点击率（浏览/曝光）', format: 'percent', group: '转化率' },
  { key: 'chatRate', label: '询单率（询单/访问）', format: 'percent', group: '转化率' },
  { key: 'payConv', label: '支付转化率（支付/访问）', format: 'percent', group: '转化率' },
  { key: 'aov', label: '客单价（元）', format: 'money', group: '转化率' },
  { key: 'refundRate', label: '退款率（退款/支付）', format: 'percent', group: '转化率' },
]

function formatMetricValue(value, format) {
  if (value === null || value === undefined) return ''
  if (format === 'percent') return `${(Number(value) * 100).toFixed(1)}%`
  if (format === 'money') return `¥${Number(value).toFixed(0)}`
  return Number(value).toFixed(0)
}

function changeText(change) {
  return changeDisplay(change).text
}

function changeTone(change) {
  const direction = changeDisplay(change).direction
  if (direction === 'up') return 'text-success'
  if (direction === 'down') return 'text-danger'
  return 'text-gray-400'
}

const currentGroup = computed(
  () => groups.find((group) => group.key === indicator.value) || groups[0],
)
const lastEventDay = computed(() => {
  const days = rawEvents.value.map((event) => eventDay(event)).filter(Boolean).sort()
  return days.at(-1) || null
})
const series = computed(() => {
  const base = buildDailySeries(dailyRows.value)
  if (!base.length) return base
  const lastDataDay = base.at(-1).day
  const to =
    lastEventDay.value && lastEventDay.value > lastDataDay ? lastEventDay.value : lastDataDay
  return to === lastDataDay ? base : buildDailySeries(dailyRows.value, base[0].day, to)
})
const mergedEvents = computed(() => mergeEvents(rawEvents.value))
const eventMeta = computed(() => {
  const map = new Map()
  for (const event of mergedEvents.value || []) {
    const itemId = String(event.item_id || '')
    if (!itemId) continue
    const data = event.data || {}
    const prev = map.get(itemId) || {}
    map.set(itemId, {
      title: prev.title || data.title || '',
      price: prev.price || data.price || '',
      picUrl: prev.picUrl || data.picUrl || '',
    })
  }
  return map
})
const dayEvents = computed(() =>
  buildDayEvents(mergedEvents.value, promos.value, promoStats.value, new Date()),
)
const snapshotRows = computed(() =>
  snapshots.value.map((snap) => ({
    windowStart: snap.window_start,
    windowEnd: snap.window_end,
    rows: Array.isArray(snap.payload?.rows) ? snap.payload.rows : [],
    deletedAt: null,
  })),
)
const actions = computed(() =>
  mergedEvents.value
    .filter((event) => ['price_change', 'edit', 'repost'].includes(event.type))
    .map((event) => ({
      itemId: String(event.item_id || ''),
      occurredAt: event.occurred_at,
      type: event.type,
      id: event.id,
      oldItemId: String(event.data?.oldItemId || event.data?.matched || ''),
    }))
    .filter((event) => event.itemId && event.occurredAt),
)
const promotionRows = computed(() => [
  ...promos.value
    .filter((promo) => promo.status !== 'revoked' && promo.type !== 'super_polish')
    .map((promo) => ({
      item_ids: promo.item_ids || [],
      start_at: promo.start_at,
      end_at: promo.end_at,
    })),
  ...promoStats.value
    .filter((stat) => Number(stat.spend) > 0 && stat.item_id)
    .map((stat) => ({
      item_ids: [String(stat.item_id)],
      startDay: stat.date_start,
      endDay: stat.date_end,
    })),
])

const visibleSeries = computed(() => {
  const all = series.value
  if (!all.length) return []
  const range = ranges.find((entry) => entry.key === rangeKey.value)
  if (!range?.days) return all
  const last = all.at(-1).day
  const from = new Date(`${last}T00:00:00Z`)
  from.setUTCDate(from.getUTCDate() - (range.days - 1))
  const fromDay = from.toISOString().slice(0, 10)
  return all.filter((entry) => entry.day >= fromDay)
})

const latestDataDay = computed(() => {
  const list = series.value.filter((entry) =>
    METRIC_KEYS.some((key) => entry[key] !== null && entry[key] !== undefined),
  )
  return list.at(-1)?.day || null
})
const missingDays = computed(() => {
  const first = series.value.find((entry) =>
    METRIC_KEYS.some((key) => entry[key] !== null),
  )?.day
  if (!first || !latestDataDay.value) return 0
  return series.value.filter(
    (entry) =>
      entry.day >= first &&
      entry.day <= latestDataDay.value &&
      METRIC_KEYS.every((key) => entry[key] === null),
  ).length
})
const eventDays = computed(() => Object.keys(dayEvents.value.byDay).sort())
// 默认选最近有指标的日期：今日指标次日才结算，选今天只会看到空表
const defaultDay = computed(() => pickDefaultDay(eventDays.value, latestDataDay.value))
const selected = computed(() => selectedDay.value || defaultDay.value)
const selectedBeyondData = computed(
  () => Boolean(selected.value && latestDataDay.value && selected.value > latestDataDay.value),
)
const context = computed(() =>
  selected.value ? dayContext(series.value, selected.value, new Date()) : null,
)
const alerts = computed(() =>
  buildAlerts({
    dailyRows: dailyRows.value,
    latestShopItems: shopStatus.value?.payload?.items || [],
    today: new Date(),
  }),
)

const selectedCards = computed(() => {
  if (!selected.value) return []
  const list = attributionActions(dayEvents.value.byDay[selected.value]?.actions || [])
  const groupsById = new Map()
  for (const event of list) {
    const itemId = String(event.item_id || '')
    if (!itemId) continue
    if (!groupsById.has(itemId)) groupsById.set(itemId, [])
    groupsById.get(itemId).push(event)
  }
  return [...groupsById.entries()].map(([itemId, events]) => {
    const event = events.find((entry) => entry.type === 'repost') || events[0]
    const result = compare({
      action: {
        itemId,
        oldItemId: String(event.data?.oldItemId || event.data?.matched || ''),
        occurredAt: event.occurred_at,
        type: event.type,
        id: event.id,
      },
      snapshots: snapshotRows.value,
      allActions: actions.value,
      promotions: promotionRows.value,
      items: itemList.value,
      today: new Date(),
    })
    const meta = itemList.value.find((entry) => String(entry.itemId) === itemId)
    const extraMeta = eventMeta.value.get(itemId) || {}
    const eventTitle = events
      .map((entry) => entry.data?.title)
      .find((title) => title)
    const eventPic = events
      .map((entry) => entry.data?.picUrl)
      .find((pic) => pic)
    return {
      itemId,
      events,
      event,
      result,
      title: meta?.title || eventTitle || extraMeta.title || '',
      picUrl: meta?.picUrl || eventPic || extraMeta.picUrl || '',
    }
  })
})

const selectedSoldCards = computed(() => {
  if (!selected.value) return []
  const list = dayEvents.value.byDay[selected.value]?.results || []
  const groupsById = new Map()
  for (const event of list) {
    if (event.type !== 'sold') continue
    const itemId = String(event.item_id || '')
    if (!itemId) continue
    if (!groupsById.has(itemId)) groupsById.set(itemId, [])
    groupsById.get(itemId).push(event)
  }
  return [...groupsById.entries()].map(([itemId, events]) => {
    const event = events[0]
    const meta = itemList.value.find((entry) => String(entry.itemId) === itemId)
    const extraMeta = eventMeta.value.get(itemId) || {}
    const data = event.data || {}
    const summary = soldGroupSummary(events)
    return {
      itemId,
      events,
      event,
      title: meta?.title || extraMeta.title || data.title || '',
      price: data.amount || meta?.price || extraMeta.price || data.price || '',
      picUrl: meta?.picUrl || extraMeta.picUrl || data.picUrl || '',
      status: data.status || '',
      count: summary.count,
      totalAmount: summary.totalAmount,
    }
  })
})

const selectedPromoBands = computed(() =>
  (dayEvents.value.bands || []).filter((band) => band.startDay === selected.value),
)
const selectedPromoItems = computed(() => {
  const ids = new Set()
  for (const band of selectedPromoBands.value) {
    for (const id of band.itemIds || []) ids.add(String(id))
  }
  return [...ids]
})
const selectedSummary = computed(() => {
  const list = dayEvents.value.byDay[selected.value]?.actions || []
  const counts = {}
  for (const event of list) counts[event.type] = (counts[event.type] || 0) + 1
  const parts = Object.entries(counts).map(
    ([type, count]) => `${TYPE_LABELS[type] || type} ${count} 件`,
  )
  const soldResults = (dayEvents.value.byDay[selected.value]?.results || []).filter(
    (event) => event.type === 'sold',
  )
  if (soldResults.length) parts.push(`售出 ${soldResults.length} 笔`)
  const promoCounts = {}
  for (const band of selectedPromoBands.value) {
    const label = band.label || '促销'
    promoCounts[label] = (promoCounts[label] || 0) + (band.itemIds || []).length
  }
  for (const [label, count] of Object.entries(promoCounts)) {
    parts.push(`${label} ${count} 件`)
  }
  return parts.join(' · ')
})
const selectedItemIds = computed(() => {
  const ids = new Set(selectedCards.value.map((card) => card.itemId))
  for (const card of selectedSoldCards.value) ids.add(card.itemId)
  for (const id of selectedPromoItems.value) ids.add(id)
  return [...ids].slice(0, 12)
})
const eventMetaByItem = computed(() => {
  const bucket = dayEvents.value.byDay[selected.value] || { actions: [], results: [] }
  return collectItemMeta(bucket.actions, bucket.results)
})
function thumbPic(itemId) {
  const id = String(itemId)
  return (
    itemList.value.find((entry) => String(entry.itemId) === id)?.picUrl ||
    eventMetaByItem.value.get(id)?.picUrl ||
    ''
  )
}
const selectedPromoCards = computed(() =>
  selectedPromoItems.value.map((itemId) => {
    const meta = itemList.value.find((entry) => String(entry.itemId) === itemId)
    const eventMeta = eventMetaByItem.value.get(itemId) || {}
    return {
      itemId,
      title: meta?.title || eventMeta.title || '',
      picUrl: meta?.picUrl || eventMeta.picUrl || '',
    }
  }),
)

const snapshotCoverage = computed(() => {
  const rows = snapshots.value || []
  const starts = rows.map((snap) => snap.window_start).filter(Boolean).sort()
  const ends = rows.map((snap) => snap.window_end).filter(Boolean).sort()
  return {
    start: starts[0] || '',
    end: ends.length ? ends[ends.length - 1] : '',
    earliestEnd: ends[0] || '',
  }
})

function statusText(result, occurredAt) {
  if (!result) return ''
  const actionDay = String(occurredAt || '').slice(0, 10)
  if (result.reason === 'NO_BASELINE') {
    if (actionDay && snapshotCoverage.value.earliestEnd && actionDay <= snapshotCoverage.value.earliestEnd) {
      return '快照未覆盖'
    }
    return '缺动作前 7 天快照'
  }
  if (result.reason === 'NO_EFFECT') return '超过 14 天仍无动作后快照'
  if (result.reason === 'ITEM_NOT_IN_SNAPSHOT') return '快照里没有该商品'
  if (result.reason === 'INVALID_ACTION') return '事件信息不全'
  if (result.status === 'waiting') {
    const expected = afterWindow(actionDay)?.expected
    return expected ? `等待效果窗（预计 ${expected}）` : '等待数据'
  }
  if (result.status === 'mixed') return '混合影响'
  if (result.status === 'comparable') return result.lowControl ? '可对比（对照不足）' : '可对比'
  return '缺数据'
}

function statusTone(result) {
  if (result?.status === 'comparable') return 'text-success'
  if (result?.status === 'mixed') return 'text-violet-700'
  if (result?.status === 'waiting') return 'text-warning'
  return 'text-gray-500'
}

async function load() {
  loading.value = true
  error.value = ''
  dailyError.value = ''
  eventsError.value = ''
  const results = await Promise.allSettled([
    fetchDailyMetrics(props.config, props.session, props.onSession || undefined),
    fetchEvents(props.config, props.session, props.onSession || undefined),
    fetchPromotions(props.config, props.session, props.onSession || undefined),
    fetchPromoStats(props.config, props.session, props.onSession || undefined),
    fetchSnapshotSeries(props.config, props.session, props.onSession || undefined),
    fetchShopStatus(props.config, props.session, props.onSession || undefined),
    loadRow(props.config, 'goofish_vitality', props.session, {
      onSession: props.onSession || undefined,
    }),
  ])
  const [daily, events, promotionRows, stats, snaps, status, vitality] = results
  if (daily.status === 'fulfilled') dailyRows.value = daily.value
  else dailyError.value = `全店逐日读取失败：${daily.reason?.message || '未知错误'}`
  if (events.status === 'fulfilled') rawEvents.value = events.value
  else eventsError.value = `事件读取失败：${events.reason?.message || '未知错误'}`
  promos.value = promotionRows.status === 'fulfilled' ? promotionRows.value : []
  promoStats.value = stats.status === 'fulfilled' ? stats.value : []
  snapshots.value = snaps.status === 'fulfilled' ? snaps.value : []
  shopStatus.value = status.status === 'fulfilled' ? status.value : null
  itemList.value =
    vitality.status === 'fulfilled' && Array.isArray(vitality.value?.payload?.vitality)
      ? vitality.value.payload.vitality
      : []
  if (dailyError.value || eventsError.value) error.value = '部分数据读取失败，可重试。'
  loading.value = false
}

onMounted(load)
</script>

<template>
  <div class="mx-auto w-full max-w-[1440px] space-y-5 pb-10">
    <header class="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
      <div>
        <h1 class="text-2xl font-black tracking-tight text-gray-900">经营趋势</h1>
        <p class="mt-1 text-sm text-gray-500">
          数据截至 {{ latestDataDay || '—' }}
          <span v-if="missingDays" class="text-warning">｜缺 {{ missingDays }} 天</span>
          ｜指标按完整自然日结算，今日数据次日更新
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex gap-1">
          <button
            v-for="group in groups"
            :key="group.key"
            class="tab-btn"
            :class="indicator === group.key ? 'tab-active' : 'tab-inactive'"
            @click="indicator = group.key"
          >
            {{ group.label }}
          </button>
        </div>
        <div class="flex gap-1">
          <button
            v-for="range in ranges"
            :key="range.key"
            class="tab-btn"
            :class="rangeKey === range.key ? 'tab-active' : 'tab-inactive'"
            @click="rangeKey = range.key"
          >
            {{ range.label }}
          </button>
        </div>
        <button class="btn btn-outline" :disabled="loading" @click="load">
          <i class="fa-solid fa-arrows-rotate" :class="loading ? 'animate-spin' : ''" />刷新
        </button>
      </div>
    </header>

    <p
      v-if="error"
      class="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900"
    >
      {{ error }}
      <button class="btn btn-outline btn-sm" @click="load">重试</button>
    </p>
    <p v-if="dailyError" class="text-xs font-semibold text-danger">{{ dailyError }}</p>
    <p v-if="eventsError" class="text-xs font-semibold text-danger">{{ eventsError }}</p>

    <section v-if="!loading" class="apple-card">
      <div class="flex items-center justify-between gap-2">
        <p class="text-sm font-bold text-gray-800">经营预警</p>
        <span class="text-[11px] text-gray-400">基于近 14 天逐日与最新在售快照</span>
      </div>
      <div v-if="alerts.length" class="mt-2 space-y-2">
        <div
          v-for="alert in alerts"
          :key="alert.key"
          class="flex items-start gap-2 rounded-lg border px-3 py-2"
          :class="alert.level === 'danger' ? 'border-rose-200 bg-rose-50/60' : 'border-amber-200 bg-amber-50/60'"
        >
          <i
            class="fa-solid fa-triangle-exclamation mt-0.5 text-xs"
            :class="alert.level === 'danger' ? 'text-rose-600' : 'text-amber-600'"
          />
          <div>
            <p class="text-xs font-bold text-gray-800">{{ alert.title }}</p>
            <p class="text-[11px] text-gray-600">{{ alert.detail }}</p>
          </div>
        </div>
      </div>
      <p v-else class="mt-2 text-xs text-emerald-700">暂无异常：状态、曝光与退款率均正常。</p>
    </section>

    <section class="apple-card">
      <p v-if="loading" class="py-16 text-center text-sm text-gray-400">加载中…</p>
      <p v-else-if="!visibleSeries.length" class="py-16 text-center text-sm text-gray-500">
        暂无全店逐日数据
      </p>
      <div v-else class="p-2">
        <TrendChart
          :series="visibleSeries"
          :pv-key="currentGroup.pv"
          :uv-key="currentGroup.uv"
          chat-key="chatUv"
          :selected="selected"
          :event-days="Object.keys(dayEvents.byDay)"
          @select="selectedDay = $event"
        />
        <EventLanes
          :series="visibleSeries"
          :day-events="dayEvents.byDay"
          :bands="dayEvents.bands"
          :selected="selected"
          :event-days="Object.keys(dayEvents.byDay)"
          @select="selectedDay = $event"
        />
      </div>
    </section>

    <section v-if="!loading && visibleSeries.length" class="grid gap-3 lg:grid-cols-2">
      <div class="apple-card">
        <p class="text-sm font-bold text-gray-800">{{ selected || '未选日期' }} 大盘</p>
        <p class="mt-1 text-[11px] text-gray-400">同期变化，不代表由当天动作引起</p>
        <div class="mt-2 overflow-x-auto">
          <table class="apple-table min-w-[640px]">
            <thead>
              <tr>
                <th>指标</th>
                <th>当天</th>
                <th>前 7 天均值</th>
                <th>后 7 天均值</th>
                <th title="当天相对前 7 天均值">当日较前 7 天</th>
                <th title="后 7 天均值相对前 7 天均值">前→后变化</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="(metric, index) in CONTEXT_METRICS" :key="metric.key">
                <tr
                  v-if="metric.group && (index === 0 || CONTEXT_METRICS[index - 1].group !== metric.group)"
                  class="bg-gray-50/70"
                >
                  <td colspan="6" class="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                    {{ metric.group }}
                  </td>
                </tr>
                <tr>
                  <td>{{ metric.label }}</td>
                  <td class="font-mono">
                    <span v-if="context?.metrics[metric.key].current !== null">
                      {{ formatMetricValue(context.metrics[metric.key].current, metric.format) }}
                    </span>
                    <span v-else-if="selectedBeyondData" class="text-gray-400">次日更新</span>
                    <span v-else>—</span>
                  </td>
                  <td class="font-mono">
                    <span v-if="context?.metrics[metric.key].before === null">数据不足</span>
                    <span v-else>
                      {{ formatMetricValue(context.metrics[metric.key].before, metric.format) }}
                    </span>
                  </td>
                  <td class="font-mono">
                    <span v-if="context?.metrics[metric.key].after !== null">
                      {{ formatMetricValue(context.metrics[metric.key].after, metric.format) }}
                    </span>
                    <span v-else-if="context?.metrics[metric.key].afterState === 'waiting'">
                      等待（{{ context?.afterWindow?.expected?.slice(5) }} 更新）
                    </span>
                    <span v-else>数据不足</span>
                  </td>
                  <td
                    class="font-mono font-semibold"
                    :class="changeTone(context?.metrics[metric.key].currentChange)"
                    title="当天相对前 7 天均值"
                  >
                    {{ changeText(context?.metrics[metric.key].currentChange) }}
                  </td>
                  <td
                    class="font-mono font-semibold"
                    :class="changeTone(context?.metrics[metric.key].change)"
                    title="后 7 天均值相对前 7 天均值"
                  >
                    <template v-if="context?.metrics[metric.key].change !== null && context?.metrics[metric.key].change !== undefined">
                      {{ changeText(context.metrics[metric.key].change) }}
                    </template>
                    <span
                      v-else-if="context?.metrics[metric.key].afterState === 'waiting'"
                      class="font-normal text-gray-400"
                    >
                      待更新
                    </span>
                    <span v-else class="font-normal text-gray-400">—</span>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
        <p class="mt-2 text-[11px] text-gray-400">
          箭头表示变化方向：↑ 上升（绿）、↓ 下降（红）；当天与后 7 天按完整自然日结算，今日指标次日更新。
        </p>
      </div>

      <div class="apple-card">
        <p class="text-sm font-bold text-gray-800">当天事件与商品</p>
        <p v-if="selectedSummary" class="mt-1 text-xs font-semibold text-primary">
          {{ selectedSummary }}
        </p>
        <div v-if="selectedItemIds.length" class="mt-2 flex flex-wrap gap-2">
          <button
            v-for="itemId in selectedItemIds"
            :key="itemId"
            class="cursor-pointer"
            @click="openProduct && openProduct(itemId)"
          >
            <ProductThumb
              :item-id="itemId"
              :pic-url="thumbPic(itemId)"
              :base="config.supabaseUrl"
              :size="36"
            />
          </button>
        </div>
        <p v-if="!selectedCards.length && !selectedSoldCards.length && !selectedPromoCards.length" class="mt-3 text-xs text-gray-400">
          当天无关联商品事件
        </p>
        <div v-else class="mt-2 space-y-2">
          <div
            v-for="card in selectedPromoCards"
            :key="`promo-${card.itemId}`"
            class="flex items-center gap-2 rounded-lg border border-sky-100 bg-sky-50/40 p-2"
          >
            <ProductThumb
              :item-id="card.itemId"
              :pic-url="card.picUrl"
              :base="config.supabaseUrl"
              :size="28"
            />
            <p class="min-w-0 flex-1 truncate text-xs font-semibold text-gray-800">
              {{ card.title || card.itemId }}
            </p>
            <span class="rounded bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700">擦亮</span>
            <button class="btn btn-outline btn-xs" @click="openProduct && openProduct(card.itemId)">
              详情
            </button>
          </div>
          <div
            v-for="card in selectedCards"
            :key="card.itemId"
            class="rounded-lg border border-gray-200 p-2"
          >
            <div class="flex items-center gap-2">
              <ProductThumb
                :item-id="card.itemId"
                :pic-url="card.picUrl"
                :base="config.supabaseUrl"
                :size="28"
              />
              <div class="min-w-0 flex-1">
                <p class="truncate text-xs font-semibold text-gray-800">
                  {{ card.title || card.itemId }}
                </p>
                <p class="text-[10px] text-gray-400">
                  {{ card.events.map((entry) => TYPE_LABELS[entry.type] || entry.type).join(' / ') }}
                </p>
              </div>
              <button
                class="btn btn-outline btn-xs"
                @click="openProduct && openProduct(card.itemId)"
              >
                详情
              </button>
            </div>
            <p class="mt-1 text-[11px] font-semibold" :class="statusTone(card.result)">
              {{ statusText(card.result, card.event.occurred_at) }}
            </p>
          </div>
          <div
            v-for="card in selectedSoldCards"
            :key="`sold-${card.itemId}`"
            class="rounded-lg border border-emerald-200 bg-emerald-50/40 p-2"
          >
            <div class="flex items-center gap-2">
              <ProductThumb
                :item-id="card.itemId"
                :pic-url="card.picUrl"
                :base="config.supabaseUrl"
                :size="28"
              />
              <div class="min-w-0 flex-1">
                <p class="truncate text-xs font-semibold text-gray-800">
                  {{ card.title || card.itemId }}
                </p>
                <p class="text-[10px] font-semibold text-emerald-700">
                  售出{{ card.status ? ` · ${card.status}` : '' }}{{ card.price ? ` · ¥${card.price}` : '' }}{{ card.count > 1 ? ` ×${card.count}` : '' }}
                </p>
                <p v-if="card.count > 1 && card.totalAmount" class="text-[10px] font-semibold text-emerald-700">
                  合计 ¥{{ card.totalAmount }}
                </p>
              </div>
              <button class="btn btn-outline btn-xs" @click="openProduct && openProduct(card.itemId)">
                详情
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
