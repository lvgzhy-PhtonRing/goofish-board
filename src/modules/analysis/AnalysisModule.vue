<script setup>
import { computed, onMounted, ref } from 'vue'
import { loadAnalysisData } from '../../services/analysisData.js'
import { compare, METRICS } from '../../engine/attribution.js'
import { afterWindow } from '../../engine/trend.js'
import { earlySignal } from '../../engine/itemDaily.js'
import { formatDateTime as formatDateTimeBj } from '../../services/beijingTime.js'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
})

const loading = ref(true)
const error = ref('')
const results = ref([])
const expanded = ref('')
const keyword = ref('')
const typeFilter = ref('')
const coverage = ref({ start: '', end: '', earliestEnd: '' })

const METRIC_LABELS = {
  exposure: '曝光次数',
  exposurePeople: '曝光人数',
  viewCount: '浏览次数',
  viewPeople: '浏览人数',
  inquiry: '询单人数',
}

const STATUS_TEXT = {
  comparable: '可对比',
  waiting: '等待数据',
  mixed: '混合影响',
  missing: '缺数据',
}

const STATUS_TONE = {
  comparable: 'bg-emerald-50 text-emerald-700',
  waiting: 'bg-amber-50 text-amber-800',
  mixed: 'bg-violet-50 text-violet-700',
  missing: 'bg-gray-100 text-gray-500',
}

const TYPE_LABELS = {
  price_change: '降价',
  edit: '编辑',
  repost: '重发',
  title_change: '换标题',
  image_change: '换图',
  offline: '下架',
  sold: '售出',
}

const filtered = computed(() => {
  let list = results.value
  if (typeFilter.value) list = list.filter((row) => row.action.type === typeFilter.value)
  const text = keyword.value.trim().toLowerCase()
  if (!text) return list
  return list.filter((row) => {
    const id = String(row.action.itemId || '')
    const title = String(row.title || '').toLowerCase()
    return id.includes(text) || title.includes(text)
  })
})

const summary = computed(() => {
  const counts = { comparable: 0, waiting: 0, mixed: 0, missing: 0 }
  for (const row of results.value) counts[row.result.status] = (counts[row.result.status] || 0) + 1
  return counts
})

function formatPercent(value) {
  return value === null || value === undefined ? '—' : `${(Number(value) * 100).toFixed(1)}%`
}

function statusLabel(row) {
  const result = row.result
  if (!result) return ''
  const actionDay = String(row.action?.occurredAt || '').slice(0, 10)
  if (result.reason === 'NO_BASELINE') {
    if (actionDay && coverage.value.earliestEnd && actionDay <= coverage.value.earliestEnd) {
      return '快照未覆盖'
    }
    return '缺动作前快照'
  }
  if (result.status === 'waiting') {
    const expected = afterWindow(actionDay)?.expected
    return expected ? `等待（${expected} 更新）` : '等待数据'
  }
  return STATUS_TEXT[result.status] || ''
}

function formatNumber(value) {
  return value === null || value === undefined ? '—' : String(Math.round(Number(value)))
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const { snapshotRows, actions, items, promotions, daily } = await loadAnalysisData(
      props.config,
      props.session,
      props.onSession || undefined,
    )
    const starts = snapshotRows.map((snap) => snap.windowStart).filter(Boolean).sort()
    const ends = snapshotRows.map((snap) => snap.windowEnd).filter(Boolean).sort()
    coverage.value = {
      start: starts[0] || '',
      end: ends.length ? ends[ends.length - 1] : '',
      earliestEnd: ends[0] || '',
    }
    const itemById = new Map(items.map((item) => [String(item.itemId), item]))
    results.value = actions
      .map((action) => {
        const result = compare({
          action,
          snapshots: snapshotRows,
          allActions: actions,
          promotions,
          items,
          today: new Date(),
        })
        const actionDay = String(action.occurredAt || '').slice(0, 10)
        return {
          action,
          result,
          early: earlySignal(daily, { itemId: action.itemId, actionDay }),
          title: String(itemById.get(action.itemId)?.title || ''),
        }
      })
      .sort((a, b) => String(b.action.occurredAt).localeCompare(String(a.action.occurredAt)))
  } catch (err) {
    error.value = err?.message || '读取分析数据失败'
  } finally {
    loading.value = false
  }
}

function toggle(row) {
  const key = row.action.id || `${row.action.itemId}-${row.action.occurredAt}`
  expanded.value = expanded.value === key ? '' : key
}

onMounted(load)
</script>

<template>
  <div class="mx-auto w-full max-w-[1440px] space-y-5 pb-10">
    <header class="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
      <div>
        <h1 class="text-2xl font-black tracking-tight text-gray-900">分析中心</h1>
        <p class="mt-1 max-w-3xl text-sm text-gray-500">
          我做的动作有没有用？结果为相关性参考，已做对照校正。
        </p>
        <p v-if="coverage.start" class="mt-1 text-[11px] text-gray-400">
          快照覆盖 {{ coverage.start }} ~ {{ coverage.end }}；动作后 3 天出早期信号，第 8 天出正式结果。
        </p>
      </div>
      <div class="flex items-center gap-2">
        <select v-model="typeFilter" class="apple-input w-32">
          <option value="">全部类型</option>
          <option value="price_change">降价</option>
          <option value="edit">编辑</option>
          <option value="repost">重发</option>
          <option value="title_change">换标题</option>
          <option value="image_change">换图</option>
        </select>
        <input v-model="keyword" class="apple-input w-52" type="search" placeholder="搜索商品 ID / 标题" />
        <button class="btn btn-outline" :disabled="loading" @click="load">
          <i class="fa-solid fa-arrows-rotate" :class="loading ? 'animate-spin' : ''" />刷新
        </button>
      </div>
    </header>

    <p v-if="error" class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-danger">{{ error }}</p>

    <section class="grid grid-cols-2 gap-3 md:grid-cols-4">
      <div v-for="key in ['comparable', 'waiting', 'mixed', 'missing']" :key="key" class="apple-card p-4">
        <p class="text-[11px] font-bold uppercase tracking-wider text-gray-500">{{ STATUS_TEXT[key] }}</p>
        <p class="mt-2 text-3xl font-black tabular-nums text-gray-900">{{ summary[key] || 0 }}</p>
      </div>
    </section>

    <section class="apple-card">
      <p class="text-sm font-bold text-gray-800">动作对比</p>
      <p class="mt-1 text-xs text-gray-400">范围：降价 / 编辑 / 重发 / 换标题 / 换图。少于 5 件对照时只显示原始前后值。</p>
      <div class="mt-3 overflow-x-auto">
        <table class="apple-table">
          <thead>
            <tr>
              <th>类型</th>
              <th>商品</th>
              <th>动作时间</th>
              <th>状态</th>
              <th>曝光基线</th>
              <th>曝光效果</th>
              <th>增量</th>
              <th>提升</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <template v-for="row in filtered" :key="row.action.id || `${row.action.itemId}-${row.action.occurredAt}`">
              <tr>
                <td>{{ TYPE_LABELS[row.action.type] || row.action.type }}</td>
                <td class="max-w-[240px] truncate" :title="row.title || row.action.itemId">
                  {{ row.title || row.action.itemId }}
                </td>
                <td>{{ formatDateTimeBj(row.action.occurredAt) }}</td>
                <td>
                  <span class="rounded px-2 py-0.5 text-[10px] font-bold" :class="STATUS_TONE[row.result.status]">
                    {{ statusLabel(row) }}
                  </span>
                  <span
                    v-if="row.result.status === 'waiting' && row.early?.status === 'ready'"
                    class="mt-1 block text-[10px] font-semibold text-amber-700"
                  >
                    早期 {{ row.early.effectDays }}/3 天 · 曝光 {{ formatPercent(row.early.lift.exposure) }}
                  </span>
                  <span v-if="row.result.lowControl" class="ml-1 text-[10px] text-gray-400">对照不足</span>
                </td>
                <td>{{ formatNumber(row.result.metrics?.exposure?.base) }}</td>
                <td>{{ formatNumber(row.result.metrics?.exposure?.effect) }}</td>
                <td>{{ formatNumber(row.result.metrics?.exposure?.delta) }}</td>
                <td>{{ formatPercent(row.result.metrics?.exposure?.lift) }}</td>
                <td>
                  <button class="btn btn-outline btn-xs" @click="toggle(row)">详情</button>
                </td>
              </tr>
              <tr v-if="expanded === (row.action.id || `${row.action.itemId}-${row.action.occurredAt}`)">
                <td colspan="9" class="bg-gray-50">
                  <table class="apple-table">
                    <thead>
                      <tr>
                        <th>指标</th>
                        <th>基线</th>
                        <th>效果</th>
                        <th>预期</th>
                        <th>增量</th>
                        <th>提升</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="key in METRICS" :key="key">
                        <td>{{ METRIC_LABELS[key] }}</td>
                        <td>{{ formatNumber(row.result.metrics?.[key]?.base) }}</td>
                        <td>{{ formatNumber(row.result.metrics?.[key]?.effect) }}</td>
                        <td>{{ formatNumber(row.result.metrics?.[key]?.expected) }}</td>
                        <td>{{ formatNumber(row.result.metrics?.[key]?.delta) }}</td>
                        <td>{{ formatPercent(row.result.metrics?.[key]?.lift) }}</td>
                      </tr>
                    </tbody>
                  </table>
                  <p class="mt-2 text-[11px] text-gray-400">对照商品：{{ (row.result.controlIds || []).length }} 件</p>
                </td>
              </tr>
            </template>
            <tr v-if="!filtered.length">
              <td colspan="9" class="py-8 text-center text-sm text-gray-400">暂无可分析的动作</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <p class="text-center text-[11px] text-gray-400">结果为相关性参考；促销与重发的专项评估将在后续版本补充。</p>
  </div>
</template>
