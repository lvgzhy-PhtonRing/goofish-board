<script setup>
import { computed, ref } from 'vue'
import { makeXScale } from './axis.js'

const props = defineProps({
  series: { type: Array, default: () => [] },
  dayEvents: { type: Object, default: () => ({}) },
  bands: { type: Array, default: () => [] },
  selected: { type: String, default: '' },
  showResults: { type: Boolean, default: false },
  eventDays: { type: Array, default: () => [] },
})
const emit = defineEmits(['select', 'toggle-results'])

const W = 1000
const H = 96
const PAD = { left: 56, right: 20 }
const plotW = W - PAD.left - PAD.right
const LANES = { promo: 8, action: 36, result: 86 }
const TYPE_LABELS = {
  discovered: '上新',
  repost: '重发',
  price_change: '降价',
  edit: '编辑',
  title_change: '改标',
  image_change: '换图',
  offline: '下架',
  promo: '超擦',
}
function typeLabel(type) {
  return TYPE_LABELS[type] || type || ''
}
// 徽章右侧标签定位：会超出右边界时翻转到徽章左侧（右对齐），避免被裁切
const LABEL_W = 20 // 2 字标签估算宽度（实测约 18）
function labelPos(cx) {
  return cx + 13 + LABEL_W > W - PAD.right
    ? { x: cx - 13, anchor: 'end' }
    : { x: cx + 13, anchor: 'start' }
}
const hover = ref(null)

const xScale = computed(() => makeXScale(props.series.length, plotW, PAD.left))
function x(index) {
  return xScale.value(index)
}

const firstDay = computed(() => props.series[0]?.day || '')
const lastDay = computed(() => props.series.at(-1)?.day || '')

const visibleBands = computed(() => {
  if (!props.series.length) return []
  return props.bands
    .filter(
      (band) =>
        band.startDay &&
        band.endDay &&
        band.endDay >= firstDay.value &&
        band.startDay <= lastDay.value,
    )
    .map((band) => {
      const startDay = band.startDay < firstDay.value ? firstDay.value : band.startDay
      const endDay = band.endDay > lastDay.value ? lastDay.value : band.endDay
      const startIdx = Math.max(0, props.series.findIndex((point) => point.day >= startDay))
      const afterIdx = props.series.findIndex((point) => point.day > endDay)
      const endIdx = afterIdx < 0 ? props.series.length - 1 : afterIdx - 1
      return { ...band, x1: x(startIdx), x2: x(Math.max(startIdx, endIdx)) }
    })
})

function marksFor(key) {
  return props.series
    .map((point, index) => {
      const bucket = props.dayEvents[point.day]
      const list = bucket?.[key] || []
      if (!list.length) return null
      // 按类型分组，每个类型独立一个徽章
      const counts = new Map()
      for (const entry of list) {
        counts.set(entry.type, (counts.get(entry.type) || 0) + 1)
      }
      return [...counts.entries()].map(([type, count]) => ({
        day: point.day,
        index,
        type,
        count,
      }))
    })
    .filter(Boolean)
    .flat()
}

const actionMarks = computed(() => marksFor('actions'))
const resultMarks = computed(() => marksFor('results'))
const promoStartMarks = computed(() => {
  const map = new Map()
  for (const band of props.bands || []) {
    if (!band.startDay) continue
    const index = props.series.findIndex((point) => point.day === band.startDay)
    if (index < 0) continue
    if (!map.has(index)) map.set(index, { index, day: band.startDay, count: 0 })
    map.get(index).count += (band.itemIds || []).length
  }
  return [...map.values()]
})

// 同一天多个徽章上下堆叠：promo 占最上行，动作按类型顺序往下排
const slotsByIndex = computed(() => {
  const map = new Map()
  const key = (index, type) => `${index}::${type}`
  const nextSlot = (index) => {
    const cur = map.get(index) || 0
    map.set(index, cur + 1)
    return cur
  }
  const slots = new Map()
  for (const mark of promoStartMarks.value) {
    slots.set(key(mark.index, mark.type || 'promo'), nextSlot(mark.index))
  }
  for (const mark of actionMarks.value) {
    slots.set(key(mark.index, mark.type), nextSlot(mark.index))
  }
  return { slots, key }
})
function slotY(index, type) {
  const { slots, key } = slotsByIndex.value
  const slot = slots.get(key(index, type)) || 0
  return LANES.action + slot * 24
}
const selectedIndex = computed(() =>
  props.series.findIndex((point) => point.day === props.selected),
)
const eventIndexSet = computed(() => new Set(props.eventDays || []))
const eventIndices = computed(() =>
  props.series
    .map((point, index) => (eventIndexSet.value.has(point.day) ? index : -1))
    .filter((index) => index >= 0),
)
const hitWidth = computed(() => plotW / Math.max(props.series.length - 1, 1))

// 今天（最后真实日）横坐标，右侧 3 天为空白尾巴
const tailStartX = computed(() => x(props.series.length - 1))

function selectPoint(point) {
  emit('select', point.day)
}
</script>

<template>
  <div class="relative">
    <svg :viewBox="`0 0 ${W} ${H}`" class="w-full" role="img">
      <!-- 尾部 3 天空白区底色 -->
      <rect
        :x="tailStartX"
        y="0"
        :width="Math.max(0, W - PAD.right - tailStartX)"
        :height="H - 16"
        fill="#f9fafb"
      />
      <line
        :x1="tailStartX"
        :x2="tailStartX"
        :y1="0"
        :y2="H - 16"
        stroke="#d1d5db"
        stroke-dasharray="2 3"
      />

      <!-- 事件日纵向虚线 -->
      <line
        v-for="index in eventIndices"
        :key="`ev${index}`"
        :x1="x(index)"
        :x2="x(index)"
        :y1="0"
        :y2="H - 16"
        stroke="#f59e0b"
        stroke-dasharray="3 3"
        stroke-width="1"
        opacity="0.35"
      />

      <g v-for="(band, index) in visibleBands" :key="`band${index}`">
        <rect
          :x="band.x1"
          :y="LANES.promo"
          :width="Math.max(2, band.x2 - band.x1)"
          :height="12"
          rx="3"
          :fill="band.type === 'super_polish' ? '#fef3c7' : '#dbeafe'"
        />
        <text
          :x="(band.x1 + band.x2) / 2"
          :y="LANES.promo + 9"
          text-anchor="middle"
          class="fill-gray-600 text-[9px]"
        >
          {{ band.label }}
        </text>
      </g>

      <g v-for="mark in actionMarks" :key="`action${mark.day}${mark.type}`">
        <circle :cx="x(mark.index)" :cy="slotY(mark.index, mark.type)" r="9" fill="#0066cc" />
        <text
          :x="x(mark.index)"
          :y="slotY(mark.index, mark.type) + 4"
          text-anchor="middle"
          class="fill-white text-[9px] font-bold"
        >
          {{ mark.count }}
        </text>
        <text
          :x="labelPos(x(mark.index)).x"
          :y="slotY(mark.index, mark.type) + 3"
          :text-anchor="labelPos(x(mark.index)).anchor"
          class="fill-gray-500 text-[8px]"
        >
          {{ typeLabel(mark.type) }}
        </text>
      </g>

      <!-- 促销开始：紫色圆徽章，放上行 -->
      <g v-for="mark in promoStartMarks" :key="`promo${mark.index}`">
        <circle :cx="x(mark.index)" :cy="slotY(mark.index, 'promo')" r="9" fill="#7c3aed" />
        <text
          :x="x(mark.index)"
          :y="slotY(mark.index, 'promo') + 4"
          text-anchor="middle"
          class="fill-white text-[9px] font-bold"
        >
          {{ mark.count }}
        </text>
        <text
          :x="labelPos(x(mark.index)).x"
          :y="slotY(mark.index, 'promo') + 3"
          :text-anchor="labelPos(x(mark.index)).anchor"
          class="fill-gray-500 text-[8px]"
        >
          超擦
        </text>
      </g>

      <template v-if="showResults">
        <g v-for="mark in resultMarks" :key="`result${mark.day}`">
          <circle :cx="x(mark.index)" :cy="LANES.result" r="9" fill="#34c759" />
          <text
            :x="x(mark.index)"
            :y="LANES.result + 4"
            text-anchor="middle"
            class="fill-white text-[9px] font-bold"
          >
            {{ mark.count }}
          </text>
        </g>
      </template>

      <line
        v-if="selectedIndex >= 0"
        :x1="x(selectedIndex)"
        :x2="x(selectedIndex)"
        :y1="0"
        :y2="H - 16"
        stroke="#9ca3af"
        stroke-dasharray="4 3"
      />

      <rect
        v-for="(point, i) in series"
        :key="`hit${point.day}`"
        :x="x(i) - hitWidth / 2"
        :y="0"
        :width="hitWidth"
        :height="H - 16"
        fill="transparent"
        class="cursor-pointer"
        @click="selectPoint(point)"
        @mouseenter="hover = point"
        @mouseleave="hover = null"
      />
    </svg>

    <div class="flex items-center justify-end gap-2 text-[11px] text-gray-500">
      <span>结果</span>
      <button
        class="tab-btn"
        :class="showResults ? 'tab-active' : 'tab-inactive'"
        @click="emit('toggle-results')"
      >
        {{ showResults ? '显示中' : '已隐藏' }}
      </button>
    </div>

    <div
      v-if="hover"
      class="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs shadow-sm"
    >
      <span class="font-bold text-gray-800">{{ hover.day }}</span>
      <span v-if="dayEvents[hover.day]?.actions?.length" class="ml-2 text-primary">
        动作 {{ dayEvents[hover.day].actions.length }}
      </span>
      <span
        v-if="showResults && dayEvents[hover.day]?.results?.length"
        class="ml-2 text-success"
      >
        结果 {{ dayEvents[hover.day].results.length }}
      </span>
    </div>
  </div>
</template>
