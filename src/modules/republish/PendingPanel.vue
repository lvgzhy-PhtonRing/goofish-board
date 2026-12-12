<script setup>
import { computed, onMounted, ref } from 'vue'
import { fetchEvents, fetchPending, fetchShopStatus, insertEvent, resolvePending } from '../../services/automationApi.js'
import { loadRow } from '../../services/supabaseClient.js'
import { sourceMeta } from '../../services/dataSources.js'
import { mergeCandidateOptions } from '../../services/pendingCandidates.js'
import ProductThumb from '../../components/ProductThumb.vue'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
  store: { type: Object, default: null },
  onRefresh: { type: Function, default: null },
})

const items = ref([])
const loading = ref(false)
const error = ref('')
const expanded = ref(false)
const resolving = ref('')
const toast = ref('')
const selectedOld = ref({})
const oldKeyword = ref({})
const knownItems = ref([])

const count = computed(() => items.value.length)
const hasNewListing = computed(() =>
  items.value.some((item) => item.kind === 'new_listing_confirm' || item.kind === 'relist_match'),
)
const canAcceptAll = computed(() => !hasNewListing.value)

async function load() {
  loading.value = true
  error.value = ''
  try {
    items.value = (await fetchPending(props.config, props.session, props.onSession || undefined)) || []
  } catch (err) {
    error.value = err?.message || '读取待确认项失败'
  } finally {
    loading.value = false
  }
}

async function loadCandidates() {
  try {
    const [{ payload }, events] = await Promise.all([
      loadRow(props.config, 'goofish_vitality', props.session, {
        onSession: props.onSession || undefined,
      }),
      fetchEvents(props.config, props.session, props.onSession || undefined).catch(() => []),
    ])
    const rows = []
    const seen = new Set()
    const add = (itemId, title, price, createTime, picUrl) => {
      const id = String(itemId || '').trim()
      if (!id || seen.has(id)) return
      seen.add(id)
      rows.push({
        itemId: id,
        title: String(title || ''),
        price: String(price || ''),
        createTime: String(createTime || ''),
        picUrl: String(picUrl || ''),
      })
    }
    for (const event of events || []) {
      if (!['offline', 'sold'].includes(event.type)) continue
      const data = event.data || {}
      add(event.item_id, data.title, data.price || data.amount, data.createTime, data.picUrl)
    }
    for (const item of payload?.vitality || []) {
      add(item.itemId, item.title, item.price, item.createTime, item.picUrl)
    }
    knownItems.value = rows
  } catch {
    knownItems.value = []
  }
}

function pendingSourceMeta(item) {
  const source = String(item.extra?.source || '')
  if (source) return sourceMeta(source)
  if (item.kind === 'sold_status') return sourceMeta('ysp')
  if (item.kind === 'refund_status') return sourceMeta('excel')
  return sourceMeta('cdp')
}

function isNewConfirm(item) {
  return item.kind === 'new_listing_confirm' || item.kind === 'relist_match'
}

function optionLabel(item, option) {
  if (item.kind === 'relist_match') {
    return option.value === 'yes' ? '重发（关联旧商品）' : '真实上新'
  }
  return option.label
}

function normalizedValue(item, value) {
  if (item.kind === 'relist_match') return value === 'yes' ? 'repost' : 'new'
  return value
}

function selectedOldId(item) {
  return item.extra?.matched || selectedOld.value[item.id] || ''
}

function candidateOptions(item) {
  const rows = mergeCandidateOptions(item, knownItems.value)
  const keyword = String(oldKeyword.value[item.id] || '').trim().toLowerCase()
  if (!keyword) return rows.slice(0, 100)
  return rows
    .filter((candidate) => {
      const title = candidate.title.toLowerCase()
      return title.includes(keyword) || candidate.itemId.includes(keyword)
    })
    .slice(0, 100)
}

async function recordEvent(event) {
  // 失败交给上层提示，便于重试（不静默丢失）
  await insertEvent(props.config, props.session, event, props.onSession || undefined)
}

async function latestTitle(itemId) {
  // pending 里的标题是抓取瞬间快照，可能已过期（如商品当时还在「审核中」）；
  // 确认时用最新在售清单快照里的标题覆盖，取不到再回退 pending 自带的
  try {
    const status = await fetchShopStatus(props.config, props.session, props.onSession || undefined)
    const hit = (status?.payload?.items || []).find((it) => String(it?.itemId || '') === String(itemId))
    return hit?.title || ''
  } catch {
    return ''
  }
}

async function confirmCdpItem(item, value) {
  const decision = normalizedValue(item, value)
  const oldId = selectedOldId(item)
  if (decision === 'repost' && !oldId) throw new Error('请选择要关联的旧商品')
  if (!props.store) throw new Error('看板尚未就绪，请刷新后重试')
  const extra = item.extra || {}
  const oldCandidate = candidateOptions(item).find((candidate) => candidate.itemId === oldId)
  const extraForRepost = {
    ...extra,
    matchedTitle: oldCandidate?.title || extra.matchedTitle || '',
    matchedPrice: oldCandidate?.price || extra.matchedPrice || '',
    matchedCreateTime: oldCandidate?.createTime || extra.matchedCreateTime || null,
    matchedPicUrl: oldCandidate?.picUrl || extra.matchedPicUrl || '',
  }
  const title = (await latestTitle(item.item_id)) || extra.title || ''
  const occurredAt = new Date().toISOString()
  if (decision === 'repost') {
    try {
      await props.store.confirmCdpRepost(item.item_id, oldId, extraForRepost, new Date())
    } catch (error) {
      if (error?.code !== 'NEEDS_MERGE_CONFIRM') throw error
      const ok = window.confirm('新商品已作为独立上新记录存在，确认并入旧商品血缘吗？')
      if (!ok) return
      await props.store.confirmCdpRepost(item.item_id, oldId, extraForRepost, new Date(), {
        confirmMerge: true,
      })
    }
    await recordEvent({
      item_id: item.item_id,
      type: 'repost',
      occurred_at: occurredAt,
      data: {
        title,
        price: extraForRepost.price || '',
        source: 'cdp',
        matched: oldId,
        oldItemId: oldId,
        matchedTitle: extraForRepost.matchedTitle,
        matchedPrice: extraForRepost.matchedPrice,
        score: extra.score ?? 1,
        createTime: extraForRepost.createTime || '',
        picUrl: extraForRepost.picUrl || '',
        confirmedBy: 'user',
      },
    })
  } else {
    await props.store.confirmNewListing(item.item_id, extra, new Date())
    await recordEvent({
      item_id: item.item_id,
      type: 'discovered',
      occurred_at: occurredAt,
      data: {
        title,
        price: extra.price || '',
        createTime: extra.createTime || '',
        source: 'cdp',
        picUrl: extra.picUrl || '',
        confirmedBy: 'user',
      },
    })
  }
  props.onRefresh?.()
}

async function choose(item, value) {
  resolving.value = item.id
  error.value = ''
  try {
    if (isNewConfirm(item)) {
      await confirmCdpItem(item, value)
    }
    await resolvePending(props.config, props.session, item.id, value, props.onSession || undefined)
    toast.value = '已记录'
    setTimeout(() => { toast.value = '' }, 2000)
    await load()
    if (!items.value.length) expanded.value = false
  } catch (err) {
    error.value = err?.message || '提交失败'
  } finally {
    resolving.value = ''
  }
}

async function acceptAll() {
  const list = [...items.value]
  if (!list.length) return
  if (!window.confirm(`将按建议处理 ${list.length} 项，确认继续？`)) return
  for (const item of list) {
    if (item.suggestion) await choose(item, item.suggestion)
  }
}

onMounted(() => {
  void load()
  void loadCandidates()
})
</script>

<template>
  <section class="space-y-3">
    <button
      class="flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition-all"
      :class="count ? 'border-amber-200 bg-amber-50 hover:bg-amber-100' : 'border-gray-200 bg-white'"
      @click="expanded = !expanded; count && load()"
    >
      <span class="flex items-center gap-2 text-sm font-semibold" :class="count ? 'text-amber-900' : 'text-gray-500'">
        <i class="fa-solid" :class="count ? 'fa-triangle-exclamation' : 'fa-circle-check'" />
        {{ count ? `本次导入有 ${count} 项待确认` : '暂无待确认项' }}
        <i v-if="loading" class="fa-solid fa-circle-notch animate-spin text-xs" />
      </span>
      <span v-if="count" class="text-xs font-semibold text-amber-800">
        {{ expanded ? '收起' : '去处理' }}
        <i class="fa-solid" :class="expanded ? 'fa-chevron-up' : 'fa-chevron-right'"></i>
      </span>
    </button>

    <div v-if="expanded && count" class="apple-card space-y-3">
      <div class="flex items-center justify-between">
        <p class="text-sm font-bold text-gray-800">待确认清单</p>
        <button v-if="canAcceptAll" class="btn btn-outline btn-sm" :disabled="!!resolving" @click="acceptAll">
          <i class="fa-solid fa-check-double" />全部按建议处理
        </button>
      </div>

      <p v-if="error" class="rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-danger">{{ error }}</p>
      <p v-if="toast" class="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-success">{{ toast }}</p>

      <div v-for="item in items" :key="item.id" class="rounded-lg border border-gray-200 bg-gray-50/60 p-3">
        <div class="flex items-start gap-2">
          <ProductThumb :item-id="item.item_id || ''" :pic-url="item.extra?.picUrl || ''" :base="config.supabaseUrl" :size="28" />
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold text-gray-800">{{ item.question }}</p>
            <span class="mt-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold" :class="pendingSourceMeta(item).badge">
              {{ pendingSourceMeta(item).label }} · 可信度 {{ pendingSourceMeta(item).confidence }}
            </span>
          </div>
        </div>
        <p v-if="item.extra && item.extra.matched" class="mt-1 text-xs text-gray-400">
          疑似旧品：{{ item.extra.matchedTitle || item.extra.matched }}
          <span class="font-mono">（{{ item.extra.matched }} · 置信度 {{ item.extra.score }}）</span>
        </p>
        <input
          v-if="isNewConfirm(item) && !item.extra?.matched"
          v-model="oldKeyword[item.id]"
          class="apple-input mt-2 text-xs"
          placeholder="搜索旧商品标题或 ID"
        />
        <select
          v-if="isNewConfirm(item) && !item.extra?.matched"
          v-model="selectedOld[item.id]"
          class="apple-input mt-2 text-xs"
        >
          <option value="">选择要关联的旧商品</option>
          <option v-for="candidate in candidateOptions(item)" :key="candidate.itemId" :value="candidate.itemId">
            {{ candidate.title || candidate.itemId }} · ¥{{ candidate.price }}
          </option>
        </select>
        <div class="mt-2 flex flex-wrap gap-2">
          <button
            v-for="option in item.options"
            :key="option.value"
            class="btn btn-sm"
            :class="item.suggestion === option.value ? 'btn-primary' : 'btn-outline'"
            :disabled="
              !!resolving ||
              (isNewConfirm(item) &&
                normalizedValue(item, option.value) === 'repost' &&
                !item.extra?.matched &&
                !selectedOld[item.id])
            "
            @click="choose(item, option.value)"
          >
            <i v-if="resolving === item.id" class="fa-solid fa-circle-notch animate-spin" />
            {{ optionLabel(item, option) }}
            <span v-if="item.suggestion === option.value" class="text-[10px] opacity-80">建议</span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
