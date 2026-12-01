<script setup>
import { computed, onMounted, ref } from 'vue'
import {
  createPromotion,
  fetchPromoStats,
  fetchPromotions,
  updatePromotion,
} from '../../services/automationApi.js'
import { loadRow } from '../../services/supabaseClient.js'
import { formatDateTime as formatDateTimeBj } from '../../services/beijingTime.js'
import ProductThumb from '../../components/ProductThumb.vue'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
})

const tab = ref('wuyou')
const loading = ref(true)
const error = ref('')
const notice = ref('')
const stats = ref([])
const promotions = ref([])
const items = ref([])
const expanded = ref('')
const creating = ref(false)
const form = ref({ itemIds: [], startAt: '', feeRate: '1' })

function num(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function divide(a, b) {
  const x = num(a)
  const y = num(b)
  if (x === null || y === null || y === 0) return null
  return x / y
}

function money(value) {
  return value === null || value === undefined ? '—' : `¥${Number(value).toFixed(2)}`
}

function ratio(value) {
  return value === null || value === undefined ? '—' : Number(value).toFixed(2)
}

function percent(value) {
  return value === null || value === undefined ? '—' : `${Number(value).toFixed(2)}%`
}

const activities = computed(() => {
  const groups = new Map()
  for (const row of stats.value) {
    const key = `${row.date_start}~${row.date_end}`
    if (!groups.has(key)) {
      groups.set(key, { key, dateStart: row.date_start, dateEnd: row.date_end, rows: [] })
    }
    groups.get(key).rows.push(row)
  }
  return [...groups.values()]
    .sort((a, b) => String(b.dateStart).localeCompare(String(a.dateStart)))
    .map((group) => {
      const spend = group.rows.reduce((sum, row) => sum + (num(row.spend) || 0), 0)
      const exposure = group.rows.reduce((sum, row) => sum + (num(row.exposure) || 0), 0)
      const clicks = group.rows.reduce((sum, row) => sum + (num(row.clicks) || 0), 0)
      const gmv = group.rows.reduce((sum, row) => sum + (num(row.gmv) || 0), 0)
      return {
        ...group,
        spend,
        exposure,
        clicks,
        gmv,
        cpc: divide(spend, clicks),
        cpm: divide(spend, exposure) === null ? null : (spend / exposure) * 1000,
        roas: divide(gmv, spend),
      }
    })
})

const activePromotions = computed(() =>
  promotions.value.filter((row) => row.type === 'wuyoumai'),
)

const filteredItems = computed(() => items.value.slice(0, 200))

const runningDays = (row) => {
  const start = new Date(row.start_at)
  if (Number.isNaN(start.getTime())) return '—'
  const end = row.end_at ? new Date(row.end_at) : new Date()
  if (Number.isNaN(end.getTime())) return '—'
  return Math.max(0, Math.floor((end - start) / 86_400_000))
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [statRows, promoRows, vitality] = await Promise.all([
      fetchPromoStats(props.config, props.session, props.onSession || undefined).catch(() => []),
      fetchPromotions(props.config, props.session, props.onSession || undefined, 'wuyoumai').catch(() => []),
      loadRow(props.config, 'goofish_vitality', props.session, {
        onSession: props.onSession || undefined,
      }).catch(() => ({ payload: null })),
    ])
    stats.value = statRows
    promotions.value = promoRows
    items.value = Array.isArray(vitality?.payload?.vitality) ? vitality.payload.vitality : []
  } catch (err) {
    error.value = err?.message || '读取促销数据失败'
  } finally {
    loading.value = false
  }
}

function toggle(key) {
  expanded.value = expanded.value === key ? '' : key
}

function openCreate() {
  creating.value = true
  form.value = {
    itemIds: [],
    startAt: new Date().toISOString().slice(0, 16),
    feeRate: '1',
  }
}

async function savePromotion() {
  if (!form.value.itemIds.length) {
    error.value = '请至少选择一个商品'
    return
  }
  try {
    await createPromotion(
      props.config,
      props.session,
      {
        type: 'wuyoumai',
        item_ids: form.value.itemIds,
        start_at: new Date(form.value.startAt || Date.now()).toISOString(),
        fee_rate: (Number(form.value.feeRate) || 1) / 100,
        source: 'manual',
      },
      props.onSession || undefined,
    )
    creating.value = false
    notice.value = '无忧卖已记录'
    await load()
  } catch (err) {
    error.value = err?.message || '新建失败'
  }
}

async function closePromotion(row) {
  if (!window.confirm('确认结束该无忧卖活动？')) return
  try {
    await updatePromotion(
      props.config,
      props.session,
      row.id,
      { end_at: new Date().toISOString(), end_reason: 'manual' },
      props.onSession || undefined,
    )
    await load()
  } catch (err) {
    error.value = err?.message || '结束失败'
  }
}

onMounted(load)
</script>

<template>
  <div class="mx-auto w-full max-w-[1440px] space-y-5 pb-10">
    <header class="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
      <div>
        <div class="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-gray-400">
          <span class="h-2 w-2 rounded-full bg-warning"></span>动作
        </div>
        <h1 class="text-2xl font-black tracking-tight text-gray-900">促销管理</h1>
        <p class="mt-1 max-w-3xl text-sm text-gray-500">超级擦亮与无忧卖：记录花费与效果，只读闲鱼。</p>
      </div>
      <div class="flex items-center gap-2">
        <button class="btn btn-primary" @click="tab = 'wuyou'; openCreate()">
          <i class="fa-solid fa-plus" />新建无忧卖
        </button>
        <button class="btn btn-outline" :disabled="loading" @click="load">
          <i class="fa-solid fa-arrows-rotate" :class="loading ? 'animate-spin' : ''" />刷新
        </button>
      </div>
    </header>

    <p v-if="error" class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-danger">{{ error }}</p>
    <p v-if="notice" class="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-success">{{ notice }}</p>

    <div class="flex gap-2">
      <button class="tab-btn text-sm font-semibold" :class="tab === 'polish' ? 'tab-active' : 'tab-inactive'" @click="tab = 'polish'">超级擦亮</button>
      <button class="tab-btn text-sm font-semibold" :class="tab === 'wuyou' ? 'tab-active' : 'tab-inactive'" @click="tab = 'wuyou'">无忧卖</button>
    </div>

    <template v-if="tab === 'polish'">
      <section class="apple-card">
        <p class="text-sm font-bold text-gray-800">擦亮活动（按报表日期区间）</p>
        <p class="mt-1 text-xs text-gray-400">单价由原始值计算；分母为 0 显示 —。重复导入同一区间会覆盖。</p>
        <div class="mt-3 overflow-x-auto">
          <table class="apple-table">
            <thead>
              <tr>
                <th>日期范围</th>
                <th>商品数</th>
                <th>花费</th>
                <th>曝光</th>
                <th>点击</th>
                <th>成交额</th>
                <th>单次点击成本</th>
                <th>千次曝光成本</th>
                <th>投产比</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <template v-for="activity in activities" :key="activity.key">
                <tr>
                  <td class="whitespace-nowrap">{{ activity.dateStart }} ~ {{ activity.dateEnd }}</td>
                  <td>{{ activity.rows.length }}</td>
                  <td>{{ money(activity.spend) }}</td>
                  <td>{{ activity.exposure }}</td>
                  <td>{{ activity.clicks }}</td>
                  <td>{{ money(activity.gmv) }}</td>
                  <td>{{ activity.cpc === null ? '—' : money(activity.cpc) }}</td>
                  <td>{{ activity.cpm === null ? '—' : money(activity.cpm) }}</td>
                  <td>{{ ratio(activity.roas) }}</td>
                  <td>
                    <button class="btn btn-outline btn-xs" @click="toggle(activity.key)">
                      {{ expanded === activity.key ? '收起' : '单品' }}
                    </button>
                  </td>
                </tr>
                <tr v-if="expanded === activity.key">
                  <td colspan="10" class="bg-gray-50">
                    <table class="apple-table">
                      <thead>
                        <tr>
                          <th>商品</th>
                          <th>花费</th>
                          <th>曝光</th>
                          <th>点击</th>
                          <th>成交额</th>
                          <th>单次点击成本</th>
                          <th>投产比</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="row in activity.rows" :key="`${row.item_id}-${row.date_start}`">
                          <td class="max-w-[280px] truncate">{{ row.raw?.['商品名称'] || row.item_id }}</td>
                          <td>{{ money(row.spend) }}</td>
                          <td>{{ row.exposure ?? '—' }}</td>
                          <td>{{ row.clicks ?? '—' }}</td>
                          <td>{{ money(row.gmv) }}</td>
                          <td>{{ divide(row.spend, row.clicks) === null ? '—' : money(divide(row.spend, row.clicks)) }}</td>
                          <td>{{ ratio(divide(row.gmv, row.spend)) }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </td>
                </tr>
              </template>
              <tr v-if="!activities.length">
                <td colspan="10" class="py-8 text-center text-sm text-gray-400">暂无擦亮报表，请先在本地导入</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <template v-else>
      <section class="apple-card">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-sm font-bold text-gray-800">无忧卖活动</p>
          <button class="btn btn-primary btn-sm" @click="openCreate">
            <i class="fa-solid fa-plus" />新建
          </button>
        </div>
        <div class="mt-3 overflow-x-auto">
          <table class="apple-table">
            <thead>
              <tr>
                <th>商品</th>
                <th>开始</th>
                <th>结束</th>
                <th>已进行</th>
                <th>费率</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in activePromotions" :key="row.id">
                <td class="max-w-[280px] truncate">{{ (row.item_ids || []).join('、') }}</td>
                <td>{{ formatDateTimeBj(row.start_at) }}</td>
                <td>{{ row.end_at ? formatDateTimeBj(row.end_at) : '—' }}</td>
                <td>{{ runningDays(row) }} 天</td>
                <td>{{ percent((Number(row.fee_rate) || 0) * 100) }}</td>
                <td>
                  <span class="rounded px-2 py-0.5 text-[10px] font-bold" :class="row.end_at ? 'bg-gray-100 text-gray-500' : 'bg-emerald-50 text-emerald-700'">
                    {{ row.end_at ? '已结束' : '进行中' }}
                  </span>
                </td>
                <td>
                  <button class="btn btn-outline btn-xs" :disabled="!!row.end_at" @click="closePromotion(row)">结束</button>
                </td>
              </tr>
              <tr v-if="!activePromotions.length">
                <td colspan="7" class="py-8 text-center text-sm text-gray-400">暂无无忧卖记录</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <div v-if="creating" class="modal-overlay" @click.self="creating = false">
      <div class="glass-modal w-full max-w-xl p-6">
        <h3 class="text-lg font-bold text-gray-900">新建无忧卖</h3>
        <div class="mt-4 space-y-3 text-sm">
          <label class="block">
            <span class="text-xs font-bold text-gray-600">选择商品（可多选）</span>
            <select v-model="form.itemIds" multiple class="apple-select mt-1 h-40">
              <option v-for="item in filteredItems" :key="item.itemId" :value="item.itemId">
                {{ item.title || item.itemId }}
              </option>
            </select>
          </label>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="block">
              <span class="text-xs font-bold text-gray-600">开始时间</span>
              <input v-model="form.startAt" type="datetime-local" class="apple-input mt-1" />
            </label>
            <label class="block">
              <span class="text-xs font-bold text-gray-600">费率（%）</span>
              <input v-model="form.feeRate" class="apple-input mt-1" />
            </label>
          </div>
          <p class="text-xs text-gray-400">费率默认 1%；未成交不产生手续费。</p>
          <div class="flex justify-end gap-2 pt-2">
            <button class="btn btn-outline" @click="creating = false">取消</button>
            <button class="btn btn-primary" @click="savePromotion">保存</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
