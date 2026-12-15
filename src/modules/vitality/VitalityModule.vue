<script setup>
import { computed, inject, onMounted, ref } from 'vue'
import { fetchEvents, fetchShopStatus, fetchSnapshotSeries } from '../../services/automationApi.js'
import { loadRow } from '../../services/supabaseClient.js'
import { parseNumber } from '../../engine/republish.js'
import { computeCtrLines } from '../../engine/ctrThreshold.js'
import { diagnoseItem, lifecycleInfo, preTerminalMetrics, timeMs } from '../../engine/vitality.js'
import DataSourceBar from '../../components/DataSourceBar.vue'
import { formatDateTime as formatDateTimeBj } from '../../services/beijingTime.js'
import { buildVitalityStatus } from '../../services/vitalityStatus.js'
import ProductThumb from '../../components/ProductThumb.vue'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
})

const loading = ref(true)
const error = ref('')
const payload = ref(null)
const shopStatus = ref(null)
const events = ref([])
const snapshots = ref([])
const openProduct = inject('openProduct', null)
const sortKey = ref('exposure')
const sortDir = ref('desc')
const keyword = ref('')
const activeGroup = ref('all')
const diagnosticFilter = ref('')

const TIME_KEYS = new Set(['createTime', 'terminalTime', 'stageTime'])
const METRIC_COLUMNS = (prefix = '') => [
  { key: 'exposure', label: `${prefix}曝光`, align: 'center', metric: true },
  { key: 'viewCount', label: `${prefix}浏览`, align: 'center', metric: true },
  { key: 'ctr', label: `${prefix}点击率`, align: 'center', metric: true },
]

const columns = computed(() => {
  const base = [
    { key: 'itemId', label: '商品 ID', align: 'left' },
    { key: 'title', label: '标题', align: 'left' },
    { key: 'status', label: '状态', align: 'center' },
  ]
  if (activeGroup.value === 'all') {
    return [
      ...base,
      { key: 'diagnostic', label: '诊断', align: 'center' },
      { key: 'price', label: '价格', align: 'right' },
      { key: 'stageTime', label: '关键时间', align: 'left' },
      { key: 'stageDays', label: '关键天数', align: 'center' },
      ...METRIC_COLUMNS(),
    ]
  }
  if (activeGroup.value === 'onsale') {
    return [
      ...base,
      { key: 'price', label: '价格', align: 'right' },
      { key: 'stock', label: '库存', align: 'center' },
      { key: 'createTime', label: '上架时间', align: 'left' },
      { key: 'listingDays', label: '上架天数', align: 'center' },
      ...METRIC_COLUMNS(),
      { key: 'diagnostic', label: '诊断', align: 'center' },
    ]
  }
  if (activeGroup.value === 'offline') {
    return [
      ...base,
      { key: 'price', label: '价格', align: 'right' },
      { key: 'terminalTime', label: '下架时间', align: 'left' },
      { key: 'terminalDays', label: '已下架天数', align: 'center' },
      { key: 'listingDays', label: '在架天数', align: 'center' },
      ...METRIC_COLUMNS('下架前'),
    ]
  }
  return [
    ...base,
    { key: 'price', label: '价格', align: 'right' },
    { key: 'terminalTime', label: '售出时间', align: 'left' },
    { key: 'listingDays', label: '在架天数', align: 'center' },
    ...METRIC_COLUMNS('售出前'),
  ]
})

const isSearching = computed(() => keyword.value.trim().length > 0)

const vitalityStatus = computed(() =>
  buildVitalityStatus(payload.value?.vitality || [], shopStatus.value, events.value),
)
const statusAvailable = computed(() => vitalityStatus.value.cdpAvailable)
const statusStale = computed(() => {
  const excelAt = payload.value?.fetched_at
  const cdpAt = shopStatus.value?.captured_at
  if (!excelAt || !cdpAt) return false
  const excel = new Date(excelAt).getTime()
  const cdp = new Date(cdpAt).getTime()
  if (!Number.isFinite(excel) || !Number.isFinite(cdp)) return false
  return excel - cdp > 24 * 3_600_000
})

const ctrLines = computed(() => {
  const onSaleIds = statusAvailable.value ? vitalityStatus.value.onSaleIds : null
  return computeCtrLines(payload.value?.vitality || [], onSaleIds)
})

const mergedRows = computed(() => {
  const status = vitalityStatus.value
  const base = Array.isArray(payload.value?.vitality) ? payload.value.vitality : []
  const extras = statusAvailable.value
    ? [...(status.offlineExtras || []), ...(status.soldExtras || [])].map((item) => ({
        ...item,
        metricsMissing: true,
      }))
    : []
  const newRows = statusAvailable.value
    ? (status.newCdpItems || []).map((item) => ({ ...item, metricsMissing: true }))
    : []
  const map = new Map()
  for (const item of [...base, ...newRows, ...extras]) {
    const id = String(item?.itemId || '')
    if (!id || map.has(id)) continue
    map.set(id, item)
  }
  return [...map.values()]
})

const groupTabs = computed(() => {
  if (!statusAvailable.value) return [{ key: 'all', label: '全部', count: mergedRows.value.length }]
  return [
    { key: 'all', label: '全部', count: mergedRows.value.length },
    { key: 'onsale', label: '在售', count: vitalityStatus.value.onSaleIds.size },
    { key: 'offline', label: '下架', count: vitalityStatus.value.offlineCount },
    { key: 'sold', label: '售出', count: vitalityStatus.value.soldCount },
  ]
})
const activeTotal = computed(
  () => groupTabs.value.find((tab) => tab.key === activeGroup.value)?.count ?? mergedRows.value.length,
)

const eventCreateTimeById = computed(() => {
  const map = new Map()
  for (const event of events.value || []) {
    const id = String(event?.item_id || event?.itemId || '')
    const createTime = event?.data?.createTime
    if (!id || !createTime || map.has(id)) continue
    map.set(id, String(createTime))
  }
  return map
})

const items = computed(() => {
  const status = vitalityStatus.value
  const onSale = status.onSaleIds
  const today = new Date()
  const keyOf = (item) => item.cdpStatus?.key || status.statusById.get(String(item.itemId || ''))?.key
  let list = mergedRows.value
  const text = keyword.value.trim().toLowerCase()
  if (text) {
    const priceText = text.replace(/[¥￥\s,]/g, '')
    list = list.filter((item) => {
      const title = String(item.title || '').toLowerCase()
      const itemId = String(item.itemId || '')
      const price = String(item.price || '')
      return title.includes(text) || itemId.includes(text) || (priceText !== '' && price.includes(priceText))
    })
  }
  if (statusAvailable.value && activeGroup.value !== 'all') {
    list = list.filter((item) => {
      const itemId = String(item.itemId || '')
      const key = keyOf(item)
      if (activeGroup.value === 'onsale') return onSale.has(itemId)
      if (activeGroup.value === 'offline') {
        return !onSale.has(itemId) && (key === 'offline' || key === 'missing')
      }
      if (activeGroup.value === 'sold') return !onSale.has(itemId) && key === 'sold'
      return true
    })
  }
  list = list.map((item) => {
    const itemId = String(item.itemId || '')
    const cdpStatus = item.cdpStatus || status.statusById.get(itemId) || null
    const statusKey = cdpStatus?.key || ''
    const event = cdpStatus?.event || null
    const createTime = item.createTime || eventCreateTimeById.value.get(itemId) || ''
    const lifecycle = lifecycleInfo(
      { ...item, createTime, cdpStatus },
      { today, snapshots: snapshots.value },
    )
    let exposureRaw
    let viewRaw
    let ctr = null
    let metricsMissing
    let metricWindow = ''
    if (event) {
      const pre = preTerminalMetrics(snapshots.value, itemId, event.occurred_at)
      exposureRaw = pre?.exposure ?? ''
      viewRaw = pre?.viewCount ?? ''
      ctr = pre?.ctr ?? null
      metricsMissing = !pre || pre.exposure === null
      metricWindow = pre?.windowStart && pre?.windowEnd ? `${pre.windowStart}~${pre.windowEnd}` : ''
    } else {
      exposureRaw = item.exposure
      viewRaw = item.viewCount
      const exposure = parseNumber(exposureRaw)
      const views = parseNumber(viewRaw)
      ctr = exposure !== null && exposure > 0 && views !== null ? (views / exposure) * 100 : null
      metricsMissing = Boolean(item.metricsMissing)
    }
    const diagnostic =
      statusKey === 'onsale'
        ? diagnoseItem(
            { ...item, metricsMissing, exposure: exposureRaw, viewCount: viewRaw },
            {
              ctr,
              ctrLow: ctrLines.value.available ? ctrLines.value.low : null,
              today,
            },
          )
        : null
    const statusLabel =
      statusKey === 'sold' ? event?.data?.status || '售出' : cdpStatus?.label || '—'
    const stageTime =
      statusKey === 'onsale' ? createTime || null : lifecycle.terminalTime || null
    const stageDays =
      statusKey === 'offline' || statusKey === 'missing'
        ? lifecycle.terminalDays
        : lifecycle.listingDays
    const stageDaysEstimated = statusKey === 'sold' ? lifecycle.listingEstimated : false
    return {
      ...item,
      itemId,
      createTime,
      cdpStatus,
      exposure: exposureRaw,
      viewCount: viewRaw,
      ctr,
      metricsMissing,
      metricWindow,
      diagnostic,
      statusLabel,
      terminalTime: lifecycle.terminalTime,
      terminalDays: lifecycle.terminalDays,
      listingDays: lifecycle.listingDays,
      listingEstimated: lifecycle.listingEstimated,
      basisDay: lifecycle.basisDay,
      stageTime,
      stageDays,
      stageDaysEstimated,
    }
  })
  if (diagnosticFilter.value) {
    list = list.filter((item) => item.diagnostic?.key === diagnosticFilter.value)
  }
  const key = sortKey.value
  const dir = sortDir.value === 'asc' ? 1 : -1
  const valueOf = (item) => (TIME_KEYS.has(key) ? timeMs(item[key]) : parseNumber(item[key]))
  list.sort((a, b) => {
    const av = a[key]
    const bv = b[key]
    const na = valueOf(a)
    const nb = valueOf(b)
    if (na !== null && nb !== null) return (na - nb) * dir
    // 非数值（含缺失指标）统一排在末尾，保证比较器可传递
    if (na !== null) return -1
    if (nb !== null) return 1
    return String(av ?? '').localeCompare(String(bv ?? '')) * dir
  })
  return list
})

const range = computed(() => `近${payload.value?.range || '7'}天`)
const complete = computed(() => payload.value?.complete !== false)
const count = computed(() => items.value.length)

// 第一行「备注」：只放异常提示，正常时不占位
const vitalityNotes = computed(() => {
  const notes = []
  if (!complete.value) notes.push('不完整（部分页未抓满）')
  if (statusStale.value) notes.push('状态可能过时')
  if (statusAvailable.value && vitalityStatus.value.newCdpCount) {
    notes.push(`CDP 新品 ${vitalityStatus.value.newCdpCount} 件未进 Excel`)
  }
  return notes
})

const visibleColumns = computed(() => {
  const isBlank = (value) =>
    value === null || value === undefined || String(value).trim() === '' || String(value).trim() === '-'
  const allBlank = (key) => items.value.every((item) => isBlank(item?.[key]))
  return columns.value.filter((column) => {
    if (column.key === 'stock') return !allBlank(column.key)
    return true
  })
})

function selectGroup(key) {
  activeGroup.value = key
  if (key === 'offline' || key === 'sold') diagnosticFilter.value = ''
  if (!columns.value.some((column) => column.key === sortKey.value)) {
    sortKey.value = 'exposure'
    sortDir.value = 'desc'
  }
}

function ctrTone(item) {
  if (item.metricsMissing || item.ctr === null) return 'text-gray-300'
  const exposure = parseNumber(item.exposure)
  if (exposure === null || exposure < 100) return 'text-gray-400'
  const lines = ctrLines.value
  if (!lines.available) return 'text-gray-400'
  if (item.ctr < lines.veryLow) return 'text-danger'
  if (item.ctr < lines.low) return 'text-warning'
  return 'text-success'
}

function statusTone(status) {
  switch (status?.key) {
    case 'onsale':
      return 'bg-emerald-50 text-emerald-700'
    case 'sold':
      return 'bg-sky-50 text-sky-700'
    case 'offline':
      return 'bg-red-50 text-red-700'
    case 'missing':
      return 'bg-amber-50 text-amber-800'
    case 'reposted':
      return 'bg-gray-100 text-gray-600'
    default:
      return 'bg-gray-100 text-gray-500'
  }
}

function toggleSort(key) {
  if (key === 'status' || key === 'diagnostic') return
  if (sortKey.value === key) sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  else {
    sortKey.value = key
    sortDir.value = 'desc'
  }
}

const DIAGNOSTIC_TONE = {
  selling: 'bg-emerald-50 text-emerald-700',
  inquiry: 'bg-sky-50 text-sky-700',
  low_ctr: 'bg-amber-50 text-amber-800',
  low_exposure: 'bg-amber-50 text-amber-800',
  no_traffic: 'bg-rose-50 text-rose-700',
  new: 'bg-gray-100 text-gray-600',
  normal: 'bg-gray-100 text-gray-500',
}

function diagnosticTone(key) {
  return DIAGNOSTIC_TONE[key] || 'bg-gray-100 text-gray-500'
}

const INT_METRIC_KEYS = new Set(['exposure', 'viewCount'])

function formatInt(value) {
  const number = parseNumber(value)
  return number === null ? '—' : String(Math.round(number))
}

function formatDateTime(value) {
  return formatDateTimeBj(value, '—')
}

function cellValue(item, column) {
  if (column.metric && item.metricsMissing) return '—'
  if (column.key === 'listingDays' || column.key === 'terminalDays' || column.key === 'stageDays') {
    const days = item[column.key]
    if (days === null || days === undefined) return '—'
    const estimated =
      column.key === 'listingDays'
        ? item.listingEstimated
        : column.key === 'stageDays'
          ? item.stageDaysEstimated
          : false
    return estimated ? `≥${days} 天*` : String(days)
  }
  const value = item[column.key]
  if (value === null || value === undefined || value === '') return '—'
  if (TIME_KEYS.has(column.key)) return formatDateTime(value)
  if (INT_METRIC_KEYS.has(column.key)) return formatInt(value)
  return value
}

function cellTitle(item, column) {
  if (column.key === 'title') return item.title
  if (
    (column.key === 'listingDays' && item.listingEstimated) ||
    (column.key === 'stageDays' && item.stageDaysEstimated)
  ) {
    return `最早快照 ${item.basisDay} 已存在，真实上架时间缺失`
  }
  if (column.metric && item.metricWindow) return `数据口径：${item.metricWindow} 7天快照`
  return undefined
}

function alignClass(column) {
  return column.align === 'right' ? 'text-right' : column.align === 'center' ? 'text-center' : 'text-left'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [{ payload: row }, status, eventRows, snapshotRows] = await Promise.all([
      loadRow(props.config, 'goofish_vitality', props.session, {
        onSession: props.onSession || undefined,
      }),
      fetchShopStatus(props.config, props.session, props.onSession || undefined).catch(() => null),
      fetchEvents(props.config, props.session, props.onSession || undefined).catch(() => []),
      fetchSnapshotSeries(props.config, props.session, props.onSession || undefined).catch(() => []),
    ])
    payload.value = row
    shopStatus.value = status
    events.value = Array.isArray(eventRows) ? eventRows : []
    snapshots.value = Array.isArray(snapshotRows) ? snapshotRows : []
  } catch (err) {
    error.value = err?.message || '读取商品活力失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="mx-auto w-full max-w-[1440px] space-y-5">
    <header class="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
      <div>
        <h1 class="text-2xl font-black tracking-tight text-gray-900">商品活力</h1>
        <p class="mt-1 text-sm text-gray-500">
          按在售 / 下架 / 售出查看生命周期与阶段指标。数据由本地 goofish 程序导入后同步。
        </p>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-xs font-semibold text-gray-500">
          共 {{ activeTotal }} 件<span v-if="isSearching" class="ml-1 text-primary">（匹配 {{ count }} 件）</span>
        </span>
        <input v-model="keyword" class="apple-input w-56" type="search" placeholder="搜索名称 / ID / 价格" />
        <select
          v-if="activeGroup === 'all' || activeGroup === 'onsale'"
          v-model="diagnosticFilter"
          class="apple-input w-36"
        >
          <option value="">全部诊断</option>
          <option value="selling">成交中</option>
          <option value="new">新品观察</option>
          <option value="no_traffic">7天无曝光</option>
          <option value="inquiry">有询单未成交</option>
          <option value="low_ctr">点击率偏低</option>
          <option value="low_exposure">曝光偏少</option>
          <option value="normal">平稳</option>
        </select>
        <button class="btn btn-outline" :disabled="loading" @click="load">
          <i class="fa-solid fa-arrows-rotate" :class="loading ? 'animate-spin' : ''" />刷新
        </button>
      </div>
    </header>

    <section
      v-if="error"
      class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-danger"
    >
      {{ error }}
    </section>

    <section v-else-if="!loading && !payload" class="apple-card text-center">
      <i class="fa-solid fa-cloud-arrow-down mb-3 text-3xl text-gray-300" />
      <p class="font-semibold text-gray-700">云端暂无商品活力数据</p>
      <p class="mt-1 text-sm text-gray-500">请在本地 goofish 程序导入 Excel 后点击「同步到云」。</p>
    </section>

    <template v-else>
      <DataSourceBar
        v-if="payload"
        :config="config"
        :session="session"
        :on-session="onSession"
        :range="range"
        :notes="vitalityNotes"
      />

      <div v-if="statusAvailable" class="flex flex-wrap items-center gap-2">
        <button
          v-for="tab in groupTabs"
          :key="tab.key"
          class="rounded-lg px-3 py-1.5 text-xs font-bold transition-colors"
          :class="activeGroup === tab.key ? 'bg-gray-900 text-white' : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50'"
          @click="selectGroup(tab.key)"
        >
          {{ tab.label }}
          <span class="ml-1" :class="activeGroup === tab.key ? 'text-gray-300' : 'text-gray-400'">{{ tab.count }}</span>
        </button>
      </div>

      <div class="apple-card overflow-x-auto p-0">
        <table class="apple-table min-w-[1200px]">
          <thead>
            <tr>
              <th
                v-for="column in visibleColumns"
                :key="column.key"
                class="select-none whitespace-nowrap"
                :class="[alignClass(column), column.key === 'itemId' ? 'w-[84px]' : '', column.key === 'status' || column.key === 'diagnostic' ? 'cursor-default' : 'cursor-pointer']"
                @click="toggleSort(column.key)"
              >
                {{ column.label }}
                <i
                  class="fa-solid ml-1 text-[10px]"
                  :class="sortKey === column.key ? (sortDir === 'asc' ? 'fa-arrow-up-short-wide' : 'fa-arrow-down-wide-short') : 'fa-sort text-gray-300'"
                />
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading">
              <td :colspan="visibleColumns.length" class="py-10 text-center text-sm text-gray-400">
                <i class="fa-solid fa-circle-notch mr-2 animate-spin" />正在读取…
              </td>
            </tr>
            <tr v-else-if="items.length === 0">
              <td :colspan="visibleColumns.length" class="py-10 text-center text-sm text-gray-400">
                <i class="fa-solid fa-magnifying-glass mr-2" />没有匹配的商品
              </td>
            </tr>
            <tr v-for="item in items" v-else :key="item.itemId" class="cursor-pointer" @click="openProduct && openProduct(item.itemId)">
              <td v-for="column in visibleColumns" :key="column.key" :class="alignClass(column)" :title="cellTitle(item, column)">
                <template v-if="column.key === 'title'">
                  <div class="flex items-center gap-2">
                    <ProductThumb :item-id="item.itemId" :pic-url="item.picUrl" :base="config.supabaseUrl" :size="28" />
                    <div class="min-w-0">
                      <span class="block max-w-[240px] truncate">{{ cellValue(item, column) }}</span>
                      <span v-if="item.newCapture" class="block text-[10px] text-sky-600">
                        上新商品未抓取数据，Excel 导入后补齐（通常 1–2 天延迟）
                      </span>
                    </div>
                  </div>
                </template>
                <template v-else-if="column.key === 'status'">
                  <span
                    class="rounded px-2 py-0.5 text-[10px] font-bold"
                    :class="statusTone(item.cdpStatus)"
                    :title="item.cdpStatus?.event ? `事件时间：${item.cdpStatus.event.occurred_at}` : `CDP 快照：${shopStatus?.captured_at || '—'}`"
                  >
                    {{ item.statusLabel }}
                  </span>
                </template>
                <template v-else-if="column.key === 'diagnostic'">
                  <span
                    v-if="item.diagnostic"
                    class="rounded px-2 py-0.5 text-[10px] font-bold"
                    :class="diagnosticTone(item.diagnostic.key)"
                  >
                    {{ item.diagnostic.label }}
                  </span>
                  <span v-else class="text-gray-300">—</span>
                </template>
                <template v-else-if="column.key === 'price'">
                  <span class="font-semibold text-gray-900">{{ cellValue(item, column) === '—' ? '—' : `¥${cellValue(item, column)}` }}</span>
                </template>
                <template v-else-if="column.key === 'itemId'">
                  <span class="block w-[80px] truncate font-mono text-xs text-gray-500" :title="item.itemId">{{ item.itemId }}</span>
                </template>
                <template v-else-if="TIME_KEYS.has(column.key)">
                  <span class="whitespace-nowrap">{{ cellValue(item, column) }}</span>
                </template>
                <template v-else-if="column.key === 'ctr'">
                  <span :class="ctrTone(item)">
                    {{ item.metricsMissing || item.ctr === null ? '—' : item.ctr.toFixed(2) + '%' }}
                  </span>
                </template>
                <template v-else-if="column.metric">
                  <span :class="item.metricsMissing ? 'text-gray-300' : 'font-mono'">{{ cellValue(item, column) }}</span>
                </template>
                <template v-else>{{ cellValue(item, column) }}</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="text-[11px] leading-relaxed text-gray-400">
        * 在架天数为按最早快照日期估算的下限；下架前/售出前指标取自事件前最近一份 7 天快照。
      </p>
    </template>

  </div>
</template>
