<script setup>
import { computed, ref } from 'vue'
import { makeXScale } from './axis.js'
import { mergePromoBands } from '../../engine/trend.js'

const props = defineProps({
  series: { type: Array, default: () => [] },
  dayEvents: { type: Object, default: () => ({}) },
  bands: { type: Array, default: () => [] },
  selected: { type: String, default: '' },
  eventDays: { type: Array, default: () => [] },
})
const emit = defineEmits(['select'])

const W = 1000
const PAD = { left: 56, right: 20 }
const plotW = W - PAD.left - PAD.right

// 泳道固定按类型分行：同类型永远在同一水平线（自上而下）
const LANE_ORDER = [
  { key: 'promo', label: '擦亮' },
  { key: 'discovered', label: '上新' },
  { key: 'price_change', label: '降价' },
  { key: 'edit', label: '编辑' },
  { key: 'repost', label: '重发' },
  { key: 'relisted', label: '重新上架' },
  { key: 'offline', label: '下架' },
  { key: 'result', label: '售出' },
]
// 改标/换图视同编辑，落在编辑泳道
const LANE_FOR_TYPE = { title_change: 'edit', image_change: 'edit' }
const LANE_STEP = 24
const LANE_TOP = 14
const H = LANE_TOP + LANE_ORDER.length * LANE_STEP + 8
const laneIndex = Object.fromEntries(LANE_ORDER.map((lane, index) => [lane.key, index]))
function laneY(key) {
  return LANE_TOP + laneIndex[key] * LANE_STEP
}

// 售出胶囊口径：成交类事件（sold + pay_increment），退款不计入
const RESULT_COUNT_TYPES = new Set(['sold', 'pay_increment'])

const hover = ref(null)

const xScale = computed(() => makeXScale(props.series.length, plotW, PAD.left))
function x(index) {
  return xScale.value(index)
}

const firstDay = computed(() => props.series[0]?.day || '')
const lastDay = computed(() => props.series.at(-1)?.day || '')

const visibleBands = computed(() => {
  if (!props.series.length) return []
  return mergePromoBands(props.bands)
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
      // 按泳道分组（改标/换图并入编辑），每个泳道独立一个徽章
      const counts = new Map()
      for (const entry of list) {
        const lane = LANE_FOR_TYPE[entry.type] || entry.type
        counts.set(lane, (counts.get(lane) || 0) + 1)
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
const resultMarks = computed(() =>
  props.series
    .map((point, index) => {
      const list = props.dayEvents[point.day]?.results || []
      const count = list.filter((entry) => RESULT_COUNT_TYPES.has(entry.type)).length
      return count ? { day: point.day, index, count } : null
    })
    .filter(Boolean),
)
function pillWidth(count) {
  return Math.max(20, 12 + String(count).length * 8)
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
        :height="H - 8"
        fill="#f9fafb"
      />
      <line
        :x1="tailStartX"
        :x2="tailStartX"
        :y1="0"
        :y2="H - 8"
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
        :y2="H - 8"
        stroke="#f59e0b"
        stroke-dasharray="3 3"
        stroke-width="1"
        opacity="0.35"
      />

      <!-- 泳道左侧类型标签（自带图例作用） -->
      <text
        v-for="lane in LANE_ORDER"
        :key="`lane${lane.key}`"
        :x="6"
        :y="laneY(lane.key) + 3"
        text-anchor="start"
        class="fill-gray-400 text-[9px]"
      >
        {{ lane.label }}
      </text>

      <!-- 泳道右侧镜像标签：看右侧徽章时无需回看左侧 -->
      <text
        v-for="lane in LANE_ORDER"
        :key="`laneR${lane.key}`"
        :x="W - 2"
        :y="laneY(lane.key) + 3"
        text-anchor="end"
        class="fill-gray-400 text-[9px]"
      >
        {{ lane.label }}
      </text>

      <!-- 事件区与售出行分隔线 -->
      <line
        :x1="PAD.left - 8"
        :x2="W - PAD.right"
        :y1="laneY('result') - 13"
        :y2="laneY('result') - 13"
        stroke="#ececec"
      />

      <!-- 促销时间色带：超级擦亮在条上显示「件数圈 + 标签」，无忧卖仅起点标签 -->
      <g v-for="(band, index) in visibleBands" :key="`band${index}`">
        <rect
          :x="band.x1"
          :y="laneY('promo') - 9"
          :width="Math.max(2, band.x2 - band.x1)"
          :height="18"
          rx="4"
          :fill="band.type === 'super_polish' ? '#fef3c7' : '#dbeafe'"
        />
        <template v-if="band.type === 'super_polish'">
          <circle
            :cx="Math.max(band.x1 + 9, (band.x1 + band.x2) / 2 - 20)"
            :cy="laneY('promo')"
            r="9"
            fill="#7c3aed"
          />
          <text
            :x="Math.max(band.x1 + 9, (band.x1 + band.x2) / 2 - 20)"
            :y="laneY('promo') + 4"
            text-anchor="middle"
            class="fill-white text-[9px] font-bold"
          >
            {{ band.itemIds.length }}
          </text>
          <text
            :x="Math.max(band.x1 + 9, (band.x1 + band.x2) / 2 - 7)"
            :y="laneY('promo') + 3"
            text-anchor="start"
            class="fill-gray-600 text-[9px]"
          >
            {{ band.label }}
          </text>
        </template>
        <text
          v-else
          :x="band.x1 + 5"
          :y="laneY('promo') + 3"
          text-anchor="start"
          class="fill-gray-500 text-[8px]"
        >
          {{ band.label }}
        </text>
      </g>

      <!-- 动作徽章：按类型落在固定泳道 -->
      <g v-for="mark in actionMarks" :key="`action${mark.day}${mark.type}`">
        <circle :cx="x(mark.index)" :cy="laneY(mark.type)" r="9" fill="#0066cc" />
        <text
          :x="x(mark.index)"
          :y="laneY(mark.type) + 4"
          text-anchor="middle"
          class="fill-white text-[9px] font-bold"
        >
          {{ mark.count }}
        </text>
      </g>

      <!-- 售出：描边胶囊（常显，视觉重量低于事件徽章） -->
      <g v-for="mark in resultMarks" :key="`result${mark.day}`">
        <rect
          :x="x(mark.index) - pillWidth(mark.count) / 2"
          :y="laneY('result') - 9"
          :width="pillWidth(mark.count)"
          :height="18"
          rx="9"
          fill="#f2fbf6"
          stroke="#34b27b"
          stroke-width="1"
        />
        <text
          :x="x(mark.index)"
          :y="laneY('result') + 4"
          text-anchor="middle"
          class="fill-[#2a8f62] text-[9px] font-bold"
        >
          {{ mark.count }}
        </text>
      </g>

      <line
        v-if="selectedIndex >= 0"
        :x1="x(selectedIndex)"
        :x2="x(selectedIndex)"
        :y1="0"
        :y2="H - 8"
        stroke="#9ca3af"
        stroke-dasharray="4 3"
      />

      <rect
        v-for="(point, i) in series"
        :key="`hit${point.day}`"
        :x="x(i) - hitWidth / 2"
        :y="0"
        :width="hitWidth"
        :height="H - 8"
        fill="transparent"
        class="cursor-pointer"
        @click="selectPoint(point)"
        @mouseenter="hover = point"
        @mouseleave="hover = null"
      />
    </svg>

    <div
      v-if="hover"
      class="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs shadow-sm"
    >
      <span class="font-bold text-gray-800">{{ hover.day }}</span>
      <span v-if="dayEvents[hover.day]?.actions?.length" class="ml-2 text-primary">
        动作 {{ dayEvents[hover.day].actions.length }}
      </span>
      <span v-if="dayEvents[hover.day]?.results?.length" class="ml-2 text-success">
        结果 {{ dayEvents[hover.day].results.length }}
      </span>
    </div>
  </div>
</template>
