<script setup>
import { computed } from 'vue'

const props = defineProps({
  values: { type: Array, default: () => [] },
  height: { type: Number, default: 32 },
  color: { type: String, default: '#0066cc' },
})

const segments = computed(() => {
  const values = props.values || []
  const valid = values.filter((value) => value !== null && value !== undefined)
  const max = valid.length ? Math.max(...valid, 1) : 1
  const total = values.length
  const result = []
  let current = []
  values.forEach((value, index) => {
    if (value === null || value === undefined) {
      if (current.length) {
        result.push(current)
        current = []
      }
      return
    }
    const x = total <= 1 ? 50 : (index / (total - 1)) * 100
    const y = 100 - (value / max) * 100
    current.push({ x, y })
  })
  if (current.length) result.push(current)
  return result
})
</script>

<template>
  <svg
    viewBox="0 0 100 100"
    preserveAspectRatio="none"
    class="w-full"
    :style="{ height: `${height}px` }"
    role="img"
  >
    <template v-for="(segment, index) in segments" :key="index">
      <polyline
        v-if="segment.length > 1"
        :points="segment.map((point) => `${point.x},${point.y}`).join(' ')"
        fill="none"
        :stroke="color"
        stroke-width="2"
        vector-effect="non-scaling-stroke"
      />
      <circle
        v-else
        :cx="segment[0].x"
        :cy="segment[0].y"
        r="1.6"
        :fill="color"
      />
    </template>
  </svg>
</template>
