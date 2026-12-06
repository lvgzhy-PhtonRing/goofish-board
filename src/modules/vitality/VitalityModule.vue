<script setup>
import { computed, inject, onMounted, ref } from 'vue'
import { fetchEvents, fetchShopStatus } from '../../services/automationApi.js'
import { loadRow } from '../../services/supabaseClient.js'
import { parseNumber } from '../../engine/republish.js'
import { computeCtrLines } from '../../engine/ctrThreshold.js'
import { daysSince, diagnoseItem, exposureP75 } from '../../engine/vitality.js'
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
const openProduct = inject('openProduct', null)
const sortKey = ref('exposure')
const sortDir = ref('desc')
const keyword = ref('')
const activeGroup = ref('all')
const diagnosticFilter = ref('')

const columns = [
  { key: 'itemId', label: '商品 ID', align: 'left' },
  { key: 'title', label: '标题', align: 'left' },
  { key: 'status', label: '状态', align: 'center' },
  { key: 'diagnostic', label: '诊断', align: 'center' },
  { key: 'price', label: '价格', align: 'right' },
  { key: 'stock', label: '库存', align: 'center' },
  { key: 'sales', label: '销量', align: 'center' },
  { key: 'createTime', label: '上架时间', align: 'left' },
  { key: 'days', label: '上架天数', align: 'center' },
  { key: 'exposure', label: '曝光', align: 'center', metric: true },
  { key: 'viewCount', label: '浏览', align: 'center', metric: true },
  { key: 'ctr', label: '点击率', align: 'center', metric: true },
  { key: 'inquiry', label: '询单', align: 'center', metric: true },
  { key: 'payCount', label: '支付人数', align: 'center', metric: true },
  { key: 'conversion', label: '转化率', align: 'center', metric: true },
]

const totalCount = computed(() => {
  const excelCount = Array.isArray(payload.value?.vitality) ? payload.value.vitality.length : 0
  return excelCount + (vitalityStatus.value.newCdpItems?.length || 0)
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
const exposureP75Value = computed(() => exposureP75(payload.value?.vitality || []))
const onSaleCount = computed(() =>
  statusAvailable.value ? totalCount.value - vitalityStatus.value.missingVitalityCount : 0,
)
const groupTabs = computed(() => {
  if (!statusAvailable.value) return [{ key: 'all', label: '全部', count: totalCount.value }]
  return [
    { key: 'all', label: '全部', count: totalCount.value },
    { key: 'onsale', label: '在售', count: onSaleCount.value },
    { key: 'offline', label: '下架', count: vitalityStatus.value.offlineCount },
    { key: 'sold', label: '售出', count: vitalityStatus.value.soldCount },
  ]
})

const items = computed(() => {
  // 合成行：offline/sold 事件里、从未进活力列表的商品（Excel 未导出过）
  // 提前合并，让关键词搜索与 tab 过滤都能作用
  const status = vitalityStatus.value
  const showExtras = statusAvailable.value && (activeGroup.value === 'offline' || activeGroup.value === 'sold')
  const extras = showExtras
    ? (activeGroup.value === 'offline' ? status.offlineExtras : status.soldExtras) || []
    : []
  const extraRows = extras.map((extra) => ({ ...extra, metricsMissing: true }))
  const newRows = statusAvailable.value
    ? (status.newCdpItems || []).map((item) => ({ ...item, metricsMissing: true }))
    : []
  let list = Array.isArray(payload.value?.vitality) ? [...payload.value.vitality, ...newRows, ...extraRows] : []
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
    const onSale = status.onSaleIds
    list = list.filter((item) => {
      const itemId = String(item.itemId || '')
      const key = item.cdpStatus?.key || status.statusById.get(itemId)?.key
      if (activeGroup.value === 'onsale') return onSale.has(itemId)
      if (activeGroup.value === 'offline') {
        return !onSale.has(itemId) && (key === 'offline' || key === 'missing')
      }
      if (activeGroup.value === 'sold') return !onSale.has(itemId) && key === 'sold'
      return true
    })
  }
  list = list.map((item) => {
    const exposure = parseNumber(item.exposure)
    const views = parseNumber(item.viewCount)
    const ctr = exposure !== null && exposure > 0 && views !== null ? (views / exposure) * 100 : null
    const cdpStatus = item.cdpStatus || status.statusById.get(String(item.itemId || ''))
    return {
      ...item,
      ctr,
      cdpStatus,
      days: daysSince(item.createTime),
      diagnostic: diagnoseItem(item, {
        ctr,
        ctrLow: ctrLines.value.available ? ctrLines.value.low : null,
        exposureP75: exposureP75Value.value,
        today: new Date(),
      }),
    }
  })
  if (diagnosticFilter.value) {
    list = list.filter((item) => item.diagnostic?.key === diagnosticFilter.value)
  }
  const key = sortKey.value
  const dir = sortDir.value === 'asc' ? 1 : -1
  list.sort((a, b) => {
    const av = a[key]
    const bv = b[key]
    const na = parseNumber(av)
    const nb = parseNumber(bv)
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
  return columns.filter((column) => {
    // W2-2：库存/销量全空时隐藏列
    if (column.key === 'stock' || column.key === 'sales') return !allBlank(column.key)
    return true
  })
})

function inquiryTone(item) {
  if (item.metricsMissing) return 'text-gray-300'
  const value = parseNumber(item.inquiry)
  if (value === null) return 'text-gray-300'
  return value > 0 ? 'text-primary' : 'text-gray-400'
}

function conversionTone(item) {
  if (item.metricsMissing) return 'text-gray-300'
  const value = parseFloat(String(item.conversion || '').replace('%', ''))
  if (!Number.isFinite(value) || value <= 0) return 'text-gray-400'
  return 'text-success'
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
  nodata: 'bg-gray-100 text-gray-500',
  selling: 'bg-emerald-50 text-emerald-700',
  zero: 'bg-rose-50 text-rose-700',
  lowctr: 'bg-amber-50 text-amber-800',
}

function diagnosticTone(key) {
  return DIAGNOSTIC_TONE[key] || 'bg-gray-100 text-gray-500'
}

const INT_METRIC_KEYS = new Set(['exposure', 'viewCount', 'inquiry', 'payCount'])

function formatInt(value) {
  const number = parseNumber(value)
  return number === null ? '—' : String(Math.round(number))
}

function formatDateTime(value) {
  return formatDateTimeBj(value, '—')
}

function cellValue(item, column) {
  if (column.metric && item.metricsMissing) return '—'
  if (column.key === 'days') return item.days === null || item.days === undefined ? '—' : String(item.days)
  const value = item[column.key]
  if (value === null || value === undefined || value === '') return '—'
  if (column.key === 'createTime') return formatDateTime(value)
  if (INT_METRIC_KEYS.has(column.key)) return formatInt(value)
  return value
}

function alignClass(column) {
  return column.align === 'right' ? 'text-right' : column.align === 'center' ? 'text-center' : 'text-left'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [{ payload: row }, status, eventRows] = await Promise.all([
      loadRow(props.config, 'goofish_vitality', props.session, {
        onSession: props.onSession || undefined,
      }),
      fetchShopStatus(props.config, props.session, props.onSession || undefined).catch(() => null),
      fetchEvents(props.config, props.session, props.onSession || undefined).catch(() => []),
    ])
    payload.value = row
    shopStatus.value = status
    events.value = Array.isArray(eventRows) ? eventRows : []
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
          每件商品的库存、价格与曝光/浏览/询单/支付转化。数据由本地 goofish 程序导入后同步。
        </p>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-xs font-semibold text-gray-500">
          共 {{ totalCount }} 件<span v-if="isSearching" class="ml-1 text-primary">（匹配 {{ count }} 件）</span>
        </span>
        <input v-model="keyword" class="apple-input w-56" type="search" placeholder="搜索名称 / ID / 价格" />
        <select v-model="diagnosticFilter" class="apple-input w-36">
          <option value="">全部诊断</option>
          <option value="zero">零动销</option>
          <option value="lowctr">高曝光低点击</option>
          <option value="selling">成交中</option>
          <option value="nodata">缺数据</option>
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
          @click="activeGroup = tab.key"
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
              <td v-for="column in visibleColumns" :key="column.key" :class="alignClass(column)" :title="column.key === 'title' ? item.title : undefined">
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
                    {{ item.cdpStatus?.label || '—' }}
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
                  <span class="font-semibold text-gray-900">¥{{ cellValue(item, column) }}</span>
                </template>
                <template v-else-if="column.key === 'itemId'">
                  <span class="block w-[80px] truncate font-mono text-xs text-gray-500" :title="item.itemId">{{ item.itemId }}</span>
                </template>
                <template v-else-if="column.key === 'createTime'">
                  <span class="whitespace-nowrap">{{ cellValue(item, column) }}</span>
                </template>
                <template v-else-if="column.key === 'ctr'">
                  <span :class="ctrTone(item)">
                    {{ item.metricsMissing || item.ctr === null ? '—' : item.ctr.toFixed(2) + '%' }}
                  </span>
                </template>
                <template v-else-if="column.key === 'inquiry'">
                  <span :class="inquiryTone(item)">{{ cellValue(item, column) }}</span>
                </template>
                <template v-else-if="column.key === 'conversion'">
                  <span :class="conversionTone(item)">{{ cellValue(item, column) }}</span>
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
    </template>

  </div>
</template>
