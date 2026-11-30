<script setup>
import { computed, ref } from 'vue'
import { makeXScale } from './axis.js'

const props = defineProps({
  series: { type: Array, default: () => [] },
  pvKey: { type: String, required: true },
  uvKey: { type: String, required: true },
  chatKey: { type: String, default: '' },
  selected: { type: String, default: '' },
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

const pvSegments = computed(() => segments(props.pvKey))
const uvSegments = computed(() => segments(props.uvKey))
const chatSeries = computed(() => (props.chatKey ? chatSegments() : []))
const selectedIndex = computed(() => props.series.findIndex((point) => point.day === props.selected))

const ticks = computed(() => {
  const max = maxValue.value
  return [0, Math.round(max / 2), max]
})

const labels = computed(() => {
  const n = props.series.length
  if (!n) return []
  const step = Math.max(1, Math.ceil(n / 7))
  return props.series.filter((point, index) => index % step === 0 || index === n - 1)
})

const hitWidth = computed(() => plotW / Math.max(props.series.length - 1, 1))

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

      <line
        v-if="selectedIndex >= 0"
        :x1="x(selectedIndex)"
        :x2="x(selectedIndex)"
        :y1="PAD.top"
        :y2="PAD.top + plotH"
        stroke="#d1d5db"
        stroke-dasharray="4 3"
      />

      <template v-for="(seg, si) in uvSegments" :key="`uv${si}`">
        <polyline
          v-if="seg.length > 1"
          :points="seg.map((p) => `${p.x},${p.y}`).join(' ')"
          fill="none"
          stroke="#6b7280"
          stroke-width="1.5"
          stroke-dasharray="5 4"
          vector-effect="non-scaling-stroke"
        />
        <circle v-else :cx="seg[0].x" :cy="seg[0].y" r="2.5" fill="#6b7280" />
      </template>

      <template v-for="(seg, si) in pvSegments" :key="`pv${si}`">
        <polyline
          v-if="seg.length > 1"
          :points="seg.map((p) => `${p.x},${p.y}`).join(' ')"
          fill="none"
          stroke="#0066cc"
          stroke-width="2"
          vector-effect="non-scaling-stroke"
        />
        <circle v-else :cx="seg[0].x" :cy="seg[0].y" r="3" fill="#0066cc" />
      </template>

      <text
        v-for="point in labels"
        :key="`l${point.day}`"
        :x="x(series.indexOf(point))"
        :y="H - 8"
        text-anchor="middle"
        class="fill-gray-400 text-[10px]"
      >
        {{ point.day.slice(5) }}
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
      <template v-for="(seg, si) in chatSeries" :key="`c${si}`">
        <polyline
          v-if="seg.length > 1"
          :points="seg.map((p) => `${p.x},${p.y}`).join(' ')"
          fill="none"
          stroke="#ff9500"
          stroke-width="1.5"
          vector-effect="non-scaling-stroke"
        />
        <circle v-else :cx="seg[0].x" :cy="seg[0].y" r="2" fill="#ff9500" />
      </template>
      <text :x="PAD.left" :y="14" class="fill-gray-400 text-[10px]">询单人数</text>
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
    </div>
  </div>
</template>
