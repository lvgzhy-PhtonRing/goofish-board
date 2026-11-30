<script setup>
import { computed, ref } from 'vue'
import { makeXScale } from './axis.js'

const props = defineProps({
  series: { type: Array, default: () => [] },
  pvKey: { type: String, required: true },
  uvKey: { type: String, required: true },
  chatKey: { type: String, default: '' },
  selected: { type: String, default: '' },
  eventDays: { type: Array, default: () => [] },
})
const emit = defineEmits(['select'])

const W = 1000
const H = 280
const PAD = { top: 20, right: 20, bottom: 28, left: 56 }
const plotW = W - PAD.left - PAD.right
const plotH = H - PAD.top - PAD.bottom
const CH = 72

const hover = ref(null)

const maxValue = computed(() => {
  let max = 1
  for (const point of props.series) {
    for (const key of [props.pvKey, props.uvKey]) {
      const value = point[key]
      if (value !== null && value !== undefined && value > max) max = value
    }
  }
  return max
})

const chatMax = computed(() => {
  if (!props.chatKey) return 1
  let max = 1
  for (const point of props.series) {
    const value = point[props.chatKey]
    if (value !== null && value !== undefined && value > max) max = value
  }
  return max
})

const xScale = computed(() => makeXScale(props.series.length, plotW, PAD.left))
function x(index) {
  return xScale.value(index)
}
function y(value) {
  return PAD.top + plotH - (value / maxValue.value) * plotH
}
function chatY(value) {
  return CH - 12 - (value / chatMax.value) * (CH - 20)
}

function segments(key) {
  const result = []
  let current = []
  props.series.forEach((point, index) => {
    const value = point[key]
    if (value === null || value === undefined) {
      if (current.length) {
        result.push(current)
        current = []
      }
    } else {
      current.push({ x: x(index), y: y(value) })
    }
  })
  if (current.length) result.push(current)
  return result
}

function chatSegments() {
  const result = []
  let current = []
  props.series.forEach((point, index) => {
    const value = point[props.chatKey]
    if (value === null || value === undefined) {
      if (current.length) {
        result.push(current)
        current = []
      }
    } else {
      current.push({ x: x(index), y: chatY(value) })
    }
  })
  if (current.length) result.push(current)
  return result
}

// 平滑曲线：Catmull-Rom → 三次贝塞尔；缺值段仍是独立路径，不跨缺口连线。
function smoothPath(points) {
  if (points.length < 2) return ''
  let d = `M ${points[0].x},${points[0].y}`
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] || points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] || p2
    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = p1.y + (p2.y - p0.y) / 6
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x},${p2.y}`
  }
  return d
}

const pvSegments = computed(() => segments(props.pvKey))
const uvSegments = computed(() => segments(props.uvKey))
const chatSeries = computed(() => (props.chatKey ? chatSegments() : []))
const selectedIndex = computed(() =>
  props.series.findIndex((point) => point.day === props.selected),
)

const ticks = computed(() => {
  const max = maxValue.value
  return [0, Math.round(max / 2), max]
})

const chatTicks = computed(() => {
  const max = chatMax.value
  return [0, Math.round(max / 2), max]
})

const eventIndexSet = computed(() => new Set(props.eventDays || []))
const eventIndices = computed(() =>
  props.series
    .map((point, index) => (eventIndexSet.value.has(point.day) ? index : -1))
    .filter((index) => index >= 0),
)

const labels = computed(() =>
  props.series.map((point, index) => ({
    day: point.day,
    index,
    text: point.day.endsWith('-01') ? point.day.slice(5) : point.day.slice(8),
  })),
)

const hitWidth = computed(() => plotW / Math.max(props.series.length - 1, 1))

// 今天（最后真实日）的横坐标，右侧 3 天为空白尾巴
const tailStartX = computed(() => x(props.series.length - 1))

function viewValue(value) {
  return value === null || value === undefined ? '—' : value
}

function selectPoint(point) {
  emit('select', point.day)
}
</script>

<template>
  <div class="relative">
    <svg :viewBox="`0 0 ${W} ${H}`" class="w-full" role="img">
      <line
        v-for="tick in ticks"
        :key="`g${tick}`"
        :x1="PAD.left"
        :x2="W - PAD.right"
        :y1="y(tick)"
        :y2="y(tick)"
        stroke="#f3f4f6"
      />
      <text
        v-for="tick in ticks"
        :key="`t${tick}`"
        :x="PAD.left - 8"
        :y="y(tick) + 4"
        text-anchor="end"
        class="fill-gray-400 text-[11px]"
      >
        {{ tick }}
      </text>

      <!-- 尾部 3 天空白区：底色区分，提示右侧无数据 -->
      <rect
        :x="tailStartX"
        :y="PAD.top"
        :width="Math.max(0, W - PAD.right - tailStartX)"
        :height="plotH"
        fill="#f9fafb"
      />
      <line
        :x1="tailStartX"
        :x2="tailStartX"
        :y1="PAD.top"
        :y2="PAD.top + plotH"
        stroke="#d1d5db"
        stroke-dasharray="2 3"
      />

      <!-- 事件日纵向贯穿虚线 -->
      <line
        v-for="index in eventIndices"
        :key="`ev${index}`"
        :x1="x(index)"
        :x2="x(index)"
        :y1="PAD.top"
        :y2="PAD.top + plotH"
        stroke="#f59e0b"
        stroke-dasharray="3 3"
        stroke-width="1"
        opacity="0.45"
      />

      <line
        v-if="selectedIndex >= 0"
        :x1="x(selectedIndex)"
        :x2="x(selectedIndex)"
        :y1="PAD.top"
        :y2="PAD.top + plotH"
        stroke="#9ca3af"
        stroke-dasharray="4 3"
      />

      <template v-for="(seg, si) in uvSegments" :key="`uv${si}`">
        <path
          v-if="seg.length > 1"
          :d="smoothPath(seg)"
          fill="none"
          stroke="#6b7280"
          stroke-width="1.5"
          stroke-dasharray="5 4"
          vector-effect="non-scaling-stroke"
        />
        <circle v-else :cx="seg[0].x" :cy="seg[0].y" r="2.5" fill="#6b7280" />
      </template>

      <template v-for="(seg, si) in pvSegments" :key="`pv${si}`">
        <path
          v-if="seg.length > 1"
          :d="smoothPath(seg)"
          fill="none"
          stroke="#0066cc"
          stroke-width="2"
          vector-effect="non-scaling-stroke"
        />
        <circle v-else :cx="seg[0].x" :cy="seg[0].y" r="3" fill="#0066cc" />
      </template>

      <!-- 每天刻度 -->
      <text
        v-for="point in labels"
        :key="`l${point.day}`"
        :x="x(point.index)"
        :y="H - 8"
        text-anchor="middle"
        class="fill-gray-400 text-[9px]"
      >
        {{ point.text }}
      </text>

      <rect
        v-for="(point, i) in series"
        :key="`hit${point.day}`"
        :x="x(i) - hitWidth / 2"
        :y="PAD.top"
        :width="hitWidth"
        :height="plotH"
        fill="transparent"
        class="cursor-pointer"
        @click="selectPoint(point)"
        @mouseenter="hover = point"
        @mouseleave="hover = null"
      />
    </svg>

    <div
      v-if="hover"
      class="pointer-events-none absolute left-1/2 top-1 -translate-x-1/2 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs shadow-sm"
    >
      <span class="font-bold text-gray-800">{{ hover.day }}</span>
      <span class="ml-2 text-primary">{{ viewValue(hover[pvKey]) }}</span>
      <span class="ml-1 text-gray-500">{{ viewValue(hover[uvKey]) }}</span>
    </div>

    <svg v-if="chatKey" :viewBox="`0 0 ${W} ${CH}`" class="mt-1 w-full" role="img">
      <line
        :x1="PAD.left"
        :x2="W - PAD.right"
        :y1="CH - 12"
        :y2="CH - 12"
        stroke="#f3f4f6"
      />
      <!-- 尾部空白区 -->
      <rect
        :x="tailStartX"
        y="0"
        :width="Math.max(0, W - PAD.right - tailStartX)"
        :height="CH"
        fill="#f9fafb"
      />
      <text
        v-for="tick in chatTicks"
        :key="`ct${tick}`"
        :x="PAD.left - 8"
        :y="chatY(tick) + 4"
        text-anchor="end"
        class="fill-gray-400 text-[11px]"
      >
        {{ tick }}
      </text>
      <template v-for="(seg, si) in chatSeries" :key="`c${si}`">
        <path
          v-if="seg.length > 1"
          :d="smoothPath(seg)"
          fill="none"
          stroke="#ff9500"
          stroke-width="1.5"
          vector-effect="non-scaling-stroke"
        />
        <circle v-else :cx="seg[0].x" :cy="seg[0].y" r="2" fill="#ff9500" />
      </template>
      <text :x="W - PAD.right" :y="14" text-anchor="end" class="fill-gray-400 text-[10px]">询单人数</text>
    </svg>

    <div class="mt-1 flex items-center gap-4 text-[11px] text-gray-500">
      <span class="flex items-center gap-1">
        <span class="inline-block h-0.5 w-5 bg-primary"></span>次数（实线）
      </span>
      <span class="flex items-center gap-1">
        <span class="inline-block h-0.5 w-5 border-t border-dashed border-gray-500"></span>人数（虚线）
      </span>
      <span v-if="chatKey" class="flex items-center gap-1">
        <span class="inline-block h-0.5 w-5 bg-warning"></span>询单
      </span>
      <span class="flex items-center gap-1">
        <span class="inline-block h-0.5 w-5 border-t border-dashed border-amber-500"></span>事件日
      </span>
    </div>
  </div>
</template>
