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
const LANES = { promo: 8, action: 38, result: 68 }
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
      return {
        day: point.day,
        index,
        count: list.length,
        types: [...new Set(list.map((entry) => entry.type))],
      }
    })
    .filter(Boolean)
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
function markDx(index) {
  return promoIndexSet.value.has(index) ? -11 : 0
}

function promoDx(index) {
  return actionIndexSet.value.has(index) ? 11 : 0
}

const promoIndexSet = computed(
  () => new Set(promoStartMarks.value.map((mark) => mark.index)),
)
const actionIndexSet = computed(
  () => new Set(actionMarks.value.map((mark) => mark.index)),
)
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

function selectPoint(point) {
  emit('select', point.day)
}
</script>

<template>
  <div class="relative">
    <svg :viewBox="`0 0 ${W} ${H}`" class="w-full" role="img">
      <text :x="PAD.left" :y="LANES.promo + 10" class="fill-gray-400 text-[10px]">促销</text>
      <text :x="PAD.left" :y="LANES.action + 10" class="fill-gray-400 text-[10px]">动作</text>
      <text v-if="showResults" :x="PAD.left" :y="LANES.result + 10" class="fill-gray-400 text-[10px]">
        结果
      </text>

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

      <g v-for="mark in actionMarks" :key="`action${mark.day}`">
        <circle :cx="x(mark.index) + markDx(mark.index)" :cy="LANES.action" r="9" fill="#0066cc" />
        <text
          :x="x(mark.index) + markDx(mark.index)"
          :y="LANES.action + 4"
          text-anchor="middle"
          class="fill-white text-[9px] font-bold"
        >
          {{ mark.count }}
        </text>
      </g>

      <!-- 促销开始：蓝色圆徽章（商品数），与动作一致 -->
      <g v-for="mark in promoStartMarks" :key="`promo${mark.index}`">
        <circle :cx="x(mark.index) + promoDx(mark.index)" :cy="LANES.action" r="9" fill="#0066cc" />
        <text
          :x="x(mark.index) + promoDx(mark.index)"
          :y="LANES.action + 4"
          text-anchor="middle"
          class="fill-white text-[9px] font-bold"
        >
          {{ mark.count }}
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
