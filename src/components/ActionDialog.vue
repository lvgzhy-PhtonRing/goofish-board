<script setup>
import { computed, ref, watch } from 'vue'
import { createCloudStore } from '../services/cloudState.js'
import { createRepublishStore } from '../engine/republishStore.js'
import { fetchEvents, insertEvent } from '../services/automationApi.js'
import { loadRow } from '../services/supabaseClient.js'
import ProductThumb from './ProductThumb.vue'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
  open: { type: Boolean, default: false },
  preset: { type: Object, default: () => ({}) },
})

const emit = defineEmits(['close', 'saved'])

const cloud = createCloudStore({
  config: props.config,
  getSession: () => props.session,
  onSession: props.onSession || undefined,
})
const store = createRepublishStore(cloud)

const TYPES = [
  { value: 'price_change', label: '降价' },
  { value: 'edit', label: '编辑' },
  { value: 'offline', label: '下架' },
  { value: 'repost', label: '重发' },
]

const type = ref('price_change')
const keyword = ref('')
const items = ref([])
const itemId = ref('')
const occurredAt = ref('')
const oldPrice = ref('')
const newPrice = ref('')
const oldItemId = ref('')
const newItemId = ref('')
const note = ref('')
const startRetest = ref(false)
const busy = ref(false)
const error = ref('')

const filtered = computed(() => {
  const text = keyword.value.trim().toLowerCase()
  if (!text) return items.value.slice(0, 50)
  return items.value
    .filter((item) => {
      const title = String(item.title || '').toLowerCase()
      const id = String(item.itemId || '')
      return title.includes(text) || id.includes(text)
    })
    .slice(0, 50)
})

const selected = computed(() => items.value.find((item) => item.itemId === itemId.value) || null)
const repostCandidates = computed(() =>
  items.value.filter((item) => item.itemId !== newItemId.value).slice(0, 100),
)

function localInput(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function reset() {
  type.value = props.preset.type || 'price_change'
  itemId.value = props.preset.itemId || ''
  occurredAt.value = localInput(new Date())
  oldPrice.value = ''
  newPrice.value = ''
  oldItemId.value = ''
  newItemId.value = ''
  note.value = ''
  startRetest.value = false
  error.value = ''
  keyword.value = ''
}

async function loadItems() {
  try {
    const [{ payload: vitality }, events] = await Promise.all([
      loadRow(props.config, 'goofish_vitality', props.session, {
        onSession: props.onSession || undefined,
      }),
      fetchEvents(props.config, props.session, props.onSession || undefined).catch(() => []),
    ])
    items.value = Array.isArray(vitality?.vitality) ? vitality.vitality : []
    // 记录事件数仅用于触发一次读取，实际撤销在时间线页
    void events
  } catch (err) {
    error.value = err?.message || '读取商品失败'
  }
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    reset()
    void loadItems()
  },
  { immediate: true },
)

watch(itemId, () => {
  if (selected.value) oldPrice.value = String(selected.value.price || '')
})

function close() {
  emit('close')
}

function toIso(value) {
  if (!value) return new Date().toISOString()
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString()
}

async function save() {
  if (busy.value) return
  error.value = ''
  const at = toIso(occurredAt.value)
  busy.value = true
  try {
    if (type.value === 'price_change') {
      if (!itemId.value) throw new Error('请选择商品')
      await insertEvent(
        props.config,
        props.session,
        {
          type: 'price_change',
          item_id: itemId.value,
          occurred_at: at,
          data: { from: oldPrice.value, to: newPrice.value, note: note.value, source: 'user' },
        },
        props.onSession || undefined,
      )
    } else if (type.value === 'edit') {
      if (!itemId.value) throw new Error('请选择商品')
      await insertEvent(
        props.config,
        props.session,
        {
          type: 'edit',
          item_id: itemId.value,
          occurred_at: at,
          data: { note: note.value, source: 'user' },
        },
        props.onSession || undefined,
      )
      if (startRetest.value) await store.startOptimization(itemId.value, new Date(at))
    } else if (type.value === 'offline') {
      if (!selected.value) throw new Error('请选择商品')
      await store.manualOffline(selected.value, { offlinedAt: at })
      await insertEvent(
        props.config,
        props.session,
        {
          type: 'offline',
          item_id: itemId.value,
          occurred_at: at,
          data: { note: note.value, source: 'user' },
        },
        props.onSession || undefined,
      )
    } else if (type.value === 'repost') {
      if (!oldItemId.value || !newItemId.value) throw new Error('请选择旧商品并填写新商品 ID')
      await store.recordRepost(oldItemId.value, newItemId.value, { occurredAt: at })
      await insertEvent(
        props.config,
        props.session,
        {
          type: 'repost',
          item_id: newItemId.value,
          occurred_at: at,
          data: {
            oldItemId: oldItemId.value,
            matched: oldItemId.value,
            note: note.value,
            source: 'user',
          },
        },
        props.onSession || undefined,
      )
    }
    emit('saved')
    close()
  } catch (err) {
    error.value = err?.message || '保存失败'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="open" class="modal-overlay" @click.self="close">
    <div class="glass-modal w-full max-w-2xl p-6">
      <div class="flex items-start justify-between">
        <div>
          <h2 class="text-lg font-black text-gray-900">登记动作</h2>
          <p class="mt-1 text-xs text-gray-500">只做记录，不操作闲鱼；下架与重发会同步更新看板状态。</p>
        </div>
        <button class="btn btn-outline btn-sm" @click="close">关闭</button>
      </div>

      <div class="mt-4 space-y-3 text-sm">
        <div class="flex flex-wrap gap-2">
          <button
            v-for="option in TYPES"
            :key="option.value"
            class="tab-btn text-sm font-semibold"
            :class="type === option.value ? 'tab-active' : 'tab-inactive'"
            @click="type = option.value"
          >
            {{ option.label }}
          </button>
        </div>

        <div v-if="type === 'repost'" class="grid gap-3 sm:grid-cols-2">
          <label class="block">
            <span class="text-xs font-bold text-gray-600">旧商品</span>
            <select v-model="oldItemId" class="apple-select mt-1">
              <option value="">请选择旧商品</option>
              <option v-for="item in repostCandidates" :key="item.itemId" :value="item.itemId">
                {{ item.title || item.itemId }}
              </option>
            </select>
          </label>
          <label class="block">
            <span class="text-xs font-bold text-gray-600">新商品 ID</span>
            <input v-model="newItemId" class="apple-input mt-1" placeholder="闲鱼新版商品 ID" />
          </label>
        </div>

        <template v-else>
          <label class="block">
            <span class="text-xs font-bold text-gray-600">商品</span>
            <input v-model="keyword" class="apple-input mt-1" placeholder="搜索名称或 ID" />
            <select v-model="itemId" class="apple-select mt-2">
              <option value="">请选择商品</option>
              <option v-for="item in filtered" :key="item.itemId" :value="item.itemId">
                {{ item.title || item.itemId }}
              </option>
            </select>
          </label>
          <div v-if="selected" class="flex items-center gap-2 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-500">
            <ProductThumb :item-id="selected.itemId" :pic-url="selected.picUrl" :base="config.supabaseUrl" :size="28" />
            <span class="truncate">{{ selected.title }}</span>
          </div>
        </template>

        <div v-if="type === 'price_change'" class="grid gap-3 sm:grid-cols-2">
          <label class="block">
            <span class="text-xs font-bold text-gray-600">原价</span>
            <input v-model="oldPrice" class="apple-input mt-1" placeholder="0.00" />
          </label>
          <label class="block">
            <span class="text-xs font-bold text-gray-600">新价</span>
            <input v-model="newPrice" class="apple-input mt-1" placeholder="0.00" />
          </label>
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <label class="block">
            <span class="text-xs font-bold text-gray-600">时间</span>
            <input v-model="occurredAt" type="datetime-local" class="apple-input mt-1" />
          </label>
          <label class="block">
            <span class="text-xs font-bold text-gray-600">备注</span>
            <input v-model="note" class="apple-input mt-1" placeholder="可选" />
          </label>
        </div>

        <label v-if="type === 'edit'" class="flex items-center gap-2 text-xs text-gray-600">
          <input v-model="startRetest" type="checkbox" />
          同时开始 72 小时复测（仅符合条件的商品）
        </label>

        <p v-if="error" class="rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-danger">{{ error }}</p>

        <div class="flex justify-end gap-2 pt-2">
          <button class="btn btn-outline" @click="close">取消</button>
          <button class="btn btn-primary" :disabled="busy" @click="save">
            {{ busy ? '保存中…' : '保存' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
