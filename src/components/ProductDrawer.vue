<script setup>
import { computed, ref, watch } from 'vue'
import { fetchEvents, fetchShopStatus, fetchSnapshotSeries, insertEvent } from '../services/automationApi.js'
import { loadRow } from '../services/supabaseClient.js'
import { buildManualSoldEvent, eventDay, toDay } from '../services/events.js'
import { buildVitalityStatus, canMarkSold } from '../services/vitalityStatus.js'
import { revokeSoldEvents } from '../services/markOffline.js'
import { createCloudStore } from '../services/cloudState.js'
import { createRepublishStore } from '../engine/republishStore.js'
import { reclassifyRepost } from '../services/reclassifyRepost.js'
import { formatDate as formatDateBj, formatDateTime as formatDateTimeBj } from '../services/beijingTime.js'
import { itemDailySeries } from '../engine/itemDaily.js'
import ProductThumb from './ProductThumb.vue'
import Sparkline from './Sparkline.vue'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
  open: { type: Boolean, default: false },
  itemId: { type: String, default: '' },
})

const emit = defineEmits(['close', 'changed'])

const cloud = createCloudStore({
  config: props.config,
  getSession: () => props.session,
  onSession: props.onSession || undefined,
})
const store = createRepublishStore(cloud)

const repostOpen = ref(false)
const repostKeyword = ref('')
const repostNewId = ref('')
const oldRound = ref(0)

const loading = ref(false)
const error = ref('')
const busy = ref(false)
const item = ref(null)
const shopStatus = ref(null)
const snapshots = ref([])
const events = ref([])
const dailyData = ref(null)

const dailyRows = computed(() =>
  itemDailySeries(dailyData.value, props.itemId).slice(-14),
)

const itemStatus = computed(() => {
  const id = String(props.itemId || '')
  if (!id) return null
  const status = buildVitalityStatus(
    [item.value || { itemId: id }],
    shopStatus.value,
    events.value,
  )
  return status.cdpAvailable ? status.statusById.get(id) || null : null
})

const markable = computed(() => canMarkSold(itemStatus.value))
const offlineMarkable = computed(() => itemStatus.value?.key === 'sold')

function dailyValue(value) {
  return value === null || value === undefined ? '—' : String(Math.round(value))
}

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

function num(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

const repostLink = computed(() => {
  const id = String(props.itemId || '')
  for (const event of events.value) {
    if (event.type !== 'repost') continue
    if (String(event.item_id) !== id) continue
    const oldId = String(event.data?.oldItemId || event.data?.matched || '')
    if (!oldId) continue
    return { oldId, switchDay: toDay(event.data?.createTime) || eventDay(event) }
  }
  return null
})

const series = computed(() => {
  const id = String(props.itemId || '')
  if (!id) return []
  const link = repostLink.value
  return snapshots.value
    .map((snap) => {
      const winStart = toDay(snap.window_start)
      const winEnd = toDay(snap.window_end)
      let targetId = id
      if (link) {
        if (!winEnd) return null
        if (winEnd < link.switchDay) targetId = link.oldId
        else if (winStart && winStart >= link.switchDay) targetId = id
        else {
          return {
            ds: winEnd,
            exposure: null,
            exposurePeople: null,
            viewCount: null,
            viewPeople: null,
            inquiry: null,
          }
        }
      }
      const rows = Array.isArray(snap.payload?.rows) ? snap.payload.rows : []
      const row = rows.find((entry) => String(entry.itemId) === targetId)
      if (!row) return null
      return {
        ds: winEnd || formatDateBj(snap.fetched_at),
        exposure: num(row.exposure),
        exposurePeople: num(row.exposurePeople),
        viewCount: num(row.viewCount),
        viewPeople: num(row.viewPeople),
        inquiry: num(row.inquiry),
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
  const links = new Map()
  for (const event of events.value) {
    if (event.type !== 'repost') continue
    const oldId = String(event.data?.oldItemId || event.data?.matched || '')
    const newId = String(event.item_id || '')
    if (oldId && newId && oldId !== newId) links.set(oldId, newId)
  }
  const chain = [id]
  const used = new Set([id])
  let current = id
  while (true) {
    let found = ''
    for (const [oldId, newId] of links) {
      if (newId === current && !used.has(oldId)) {
        found = oldId
        break
      }
    }
    if (!found) break
    chain.unshift(found)
    used.add(found)
    current = found
  }
  current = id
  while (true) {
    const next = links.get(current)
    if (!next || used.has(next)) break
    chain.push(next)
    used.add(next)
    current = next
  }
  return chain
})

// 候选 = 当前在售快照里的其它商品，按上架时间倒序
const repostCandidates = computed(() => {
  const currentId = String(props.itemId || '')
  const rows = Array.isArray(shopStatus.value?.payload?.items) ? shopStatus.value.payload.items : []
  const list = rows
    .map((entry) => ({
      itemId: String(entry?.itemId || ''),
      title: String(entry?.title || ''),
      price: String(entry?.price ?? ''),
      createTime: String(entry?.createTime || ''),
      picUrl: String(entry?.picUrl || ''),
    }))
    .filter((entry) => entry.itemId && entry.itemId !== currentId)
    .sort((a, b) => b.createTime.localeCompare(a.createTime))
  const keyword = String(repostKeyword.value || '').trim().toLowerCase()
  const matched = keyword
    ? list.filter(
        (entry) => entry.title.toLowerCase().includes(keyword) || entry.itemId.includes(keyword),
      )
    : list
  return matched.slice(0, 100)
})

const repostSelected = computed(
  () => repostCandidates.value.find((entry) => entry.itemId === repostNewId.value) || null,
)

async function load() {
  if (!props.open || !props.itemId) return
  loading.value = true
  error.value = ''
  try {
    const [{ payload: vitality }, status, snaps, eventRows] = await Promise.all([
      loadRow(props.config, 'goofish_vitality', props.session, {
        onSession: props.onSession || undefined,
      }),
      fetchShopStatus(props.config, props.session, props.onSession || undefined).catch(() => null),
      fetchSnapshotSeries(props.config, props.session, props.onSession || undefined).catch(() => []),
      fetchEvents(props.config, props.session, props.onSession || undefined).catch(() => []),
    ])
    const list = Array.isArray(vitality?.vitality) ? vitality.vitality : []
    item.value = list.find((entry) => String(entry.itemId) === props.itemId) || null
    dailyData.value = vitality?.daily || null
    shopStatus.value = status || null
    snapshots.value = snaps
    events.value = Array.isArray(eventRows) ? eventRows : []
  } catch (err) {
    error.value = err?.message || '读取商品详情失败'
  } finally {
    loading.value = false
  }
}

async function markSold() {
  if (busy.value) return
  const event = buildManualSoldEvent({
    itemId: props.itemId,
    item: item.value,
    events: events.value,
    now: new Date(),
  })
  const label = event.data.title || props.itemId
  if (!window.confirm(`确认将「${label}」判定为售出？将写入一条手动售出记录。`)) return
  busy.value = true
  error.value = ''
  try {
    await insertEvent(props.config, props.session, event, props.onSession || undefined)
    await load()
    emit('changed')
  } catch (err) {
    error.value = err?.message || '判定售出失败'
  } finally {
    busy.value = false
  }
}

async function markOffline() {
  if (busy.value) return
  const label = item.value?.title || props.itemId
  if (!window.confirm(`确认将「${label}」判定为下架？将撤销该商品的售出记录，商品回到「下架」或「已重发」。`)) return
  busy.value = true
  error.value = ''
  try {
    await revokeSoldEvents({
      config: props.config,
      session: props.session,
      onSession: props.onSession || undefined,
      itemId: props.itemId,
    })
    await load()
    emit('changed')
  } catch (err) {
    error.value = err?.message || '判定下架失败'
  } finally {
    busy.value = false
  }
}

// 只读取看板池里的重发轮次，用于关联前的轮次上限提示
async function loadOldRound() {
  const oldId = String(props.itemId || '')
  oldRound.value = 0
  if (!oldId) return
  try {
    const { payload } = await cloud.readState()
    oldRound.value = Number(payload?.pool?.[oldId]?.republishRound || 0)
  } catch {
    oldRound.value = 0
  }
}

function toggleRepost() {
  repostOpen.value = !repostOpen.value
  repostKeyword.value = ''
  repostNewId.value = ''
  if (repostOpen.value) void loadOldRound()
}

async function submitRepostLink() {
  const oldId = String(props.itemId || '')
  const selected = repostSelected.value
  if (!oldId || !selected || busy.value) return
  const oldLabel = item.value?.title || oldId
  if (!window.confirm(`确认「${oldLabel}」已重发为「${selected.title || selected.itemId}」？将把该商品的上新记录改为重发。`)) return
  busy.value = true
  error.value = ''
  try {
    // 先同步重发看板池状态，再改写云端事件：事件一改商品就离开「下架」，必须先保留可重试路径
    await store.reclassifyAsRepost(
      selected.itemId,
      oldId,
      {
        title: selected.title,
        price: selected.price,
        createTime: selected.createTime,
        picUrl: selected.picUrl,
        matchedTitle: item.value?.title || '',
        matchedPrice: item.value?.price || '',
        matchedCreateTime: item.value?.createTime || null,
      },
      new Date(),
    )
    await reclassifyRepost({
      config: props.config,
      session: props.session,
      onSession: props.onSession || undefined,
      newItemId: selected.itemId,
      oldItemId: oldId,
      meta: {
        title: selected.title,
        price: selected.price,
        createTime: selected.createTime,
        picUrl: selected.picUrl,
      },
    })
    await load()
    emit('changed')
    repostOpen.value = false
    repostNewId.value = ''
  } catch (err) {
    error.value = err?.message || '重发关联失败'
  } finally {
    busy.value = false
  }
}

watch(
  () => [props.open, props.itemId],
  () => {
    // 切换商品/重新打开时清空重发关联面板，避免把上一件商品的选中项带过来
    repostOpen.value = false
    repostKeyword.value = ''
    repostNewId.value = ''
    oldRound.value = 0
    void load()
  },
  { immediate: true },
)
</script>

<template>
  <div v-if="open" class="modal-overlay" @click.self="emit('close')">
    <aside class="glass-modal ml-auto flex h-full w-full max-w-lg flex-col overflow-y-auto p-6">
      <div class="flex items-start justify-between gap-3">
        <h3 class="text-lg font-black text-gray-900">商品详情</h3>
        <div class="flex items-center gap-2">
          <button
            v-if="markable"
            class="btn btn-primary btn-sm"
            :disabled="busy"
            @click="markSold"
          >
            {{ busy ? '提交中…' : '判定为售出' }}
          </button>
          <button
            v-if="offlineMarkable"
            class="btn btn-danger btn-sm"
            :disabled="busy"
            @click="markOffline"
          >
            {{ busy ? '提交中…' : '判定为下架' }}
          </button>
          <button v-if="markable" class="btn btn-outline btn-sm" :disabled="busy" @click="toggleRepost">
            {{ repostOpen ? '收起' : '已经重发' }}
          </button>
          <button class="btn btn-outline btn-sm" @click="emit('close')">关闭</button>
        </div>
      </div>

      <p v-if="error" class="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-danger">
        {{ error }}
      </p>
      <p v-if="loading" class="mt-6 text-center text-sm text-gray-400">
        <i class="fa-solid fa-circle-notch animate-spin" /> 正在读取…
      </p>

      <template v-else>
        <div class="mt-4 flex items-center gap-3">
          <ProductThumb
            :item-id="itemId"
            :pic-url="item?.picUrl || ''"
            :base="config.supabaseUrl"
            :size="56"
          />
          <div class="min-w-0">
            <p class="truncate text-sm font-bold text-gray-900">{{ item?.title || itemId }}</p>
            <p class="mt-1 font-mono text-[10px] text-gray-400">{{ itemId }}</p>
            <p class="mt-1 text-xs text-gray-500">
              <span v-if="item?.price">¥{{ item.price }}</span>
              <span v-if="item?.createTime"> · 上架 {{ formatDateBj(item.createTime) }}</span>
            </p>
          </div>
        </div>

        <section class="mt-5">
          <p class="text-sm font-bold text-gray-800">
            趋势曲线
            <span class="text-[11px] font-normal text-gray-400">近 7 天合计（估算趋势）</span>
          </p>
          <p
            v-if="series.length < 2"
            class="mt-2 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-500"
          >
            数据累积中：至少需要 2 次导入才能画趋势。
          </p>
          <div v-else class="mt-2 space-y-2">
            <div
              v-for="metric in METRICS"
              :key="metric.key"
              class="rounded-lg border border-gray-100 p-2"
            >
              <div class="flex items-center justify-between text-[11px] text-gray-500">
                <span>{{ metric.label }}</span>
                <span class="font-mono">{{ series.at(-1)?.[metric.key] ?? '—' }}</span>
              </div>
              <Sparkline :values="series.map((row) => row[metric.key])" :height="28" />
            </div>
          </div>
        </section>

        <section v-if="dailyRows.length" class="mt-5">
          <p class="text-sm font-bold text-gray-800">
            单日数据
            <span class="text-[11px] font-normal text-gray-400">近 {{ dailyRows.length }} 天 · 来自「近1天」口径</span>
          </p>
          <div class="mt-2 overflow-x-auto">
            <table class="apple-table text-xs">
              <thead>
                <tr>
                  <th>日期</th>
                  <th class="text-right">曝光</th>
                  <th class="text-right">浏览</th>
                  <th class="text-right">询单</th>
                  <th class="text-right">支付笔数</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in dailyRows" :key="row.day">
                  <td>{{ row.day }}</td>
                  <td class="text-right font-mono">{{ dailyValue(row.exposure) }}</td>
                  <td class="text-right font-mono">{{ dailyValue(row.viewCount) }}</td>
                  <td class="text-right font-mono">{{ dailyValue(row.inquiry) }}</td>
                  <td class="text-right font-mono">{{ dailyValue(row.payOrder) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section v-if="repostOpen" class="mt-5 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
          <p class="text-sm font-bold text-gray-800">这件商品是否已重发为新商品？</p>
          <p v-if="!repostCandidates.length" class="mt-2 text-xs text-gray-500">
            在售快照不可用或没有可选的商品。
          </p>
          <template v-else>
            <input v-model="repostKeyword" class="apple-input mt-2 text-xs" placeholder="搜索标题或 ID…" />
            <select v-model="repostNewId" class="apple-input mt-2 text-xs">
              <option value="">选择重发后上架的商品</option>
              <option v-for="candidate in repostCandidates" :key="candidate.itemId" :value="candidate.itemId">
                {{ candidate.itemId }} {{ candidate.title || '（无标题）' }}{{ candidate.price ? ` · ¥${candidate.price}` : '' }}{{ candidate.createTime ? ` · 上架 ${formatDateBj(candidate.createTime)}` : '' }}
              </option>
            </select>
            <p v-if="oldRound >= 1" class="mt-2 text-xs text-amber-700">
              该商品已完成 {{ oldRound }} 轮重发，确认后新商品将直接进入归档（两轮上限）。
            </p>
            <button
              class="btn btn-primary btn-sm mt-2"
              :disabled="!repostSelected || busy"
              @click="submitRepostLink"
            >
              <i class="fa-solid fa-right-left mr-1" />{{ busy ? '提交中…' : '确认关联' }}
            </button>
            <p v-if="error" class="mt-2 text-xs text-red-600">{{ error }}</p>
          </template>
        </section>

        <section v-if="lineage.length > 1" class="mt-5">
          <p class="text-sm font-bold text-gray-800">重发血缘</p>
          <p class="mt-2 break-all font-mono text-xs text-gray-600">
            {{ lineage.join(' → ') }}
          </p>
        </section>

        <section class="mt-5">
          <p class="text-sm font-bold text-gray-800">动作记录</p>
          <p v-if="!itemEvents.length" class="mt-2 text-xs text-gray-400">暂无记录</p>
          <ul v-else class="mt-2 space-y-1 text-xs text-gray-600">
            <li
              v-for="event in itemEvents"
              :key="event.id || `${event.type}-${event.occurred_at}`"
              class="flex justify-between gap-2"
            >
              <span>{{ TYPE_LABELS[event.type] || event.type }}</span>
              <span class="text-gray-400">{{ formatDateTimeBj(event.occurred_at) }}</span>
            </li>
          </ul>
        </section>
      </template>
    </aside>
  </div>
</template>
