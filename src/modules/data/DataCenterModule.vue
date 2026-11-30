<script setup>
import { computed, onMounted, ref } from 'vue'
import { createCommand, fetchCaptures, fetchSnapshots } from '../../services/automationApi.js'

const props = defineProps({
  config: { type: Object, required: true },
  session: { type: Object, default: null },
  onSession: { type: Function, default: null },
})

const loading = ref(true)
const error = ref('')
const notice = ref('')
const snapshots = ref([])
const captures = ref([])

const activeSnapshots = computed(() =>
  snapshots.value.filter((row) => !row.deleted_at && row.window_start && row.window_end),
)

const coveredDates = computed(() => {
  const set = new Set()
  for (const row of activeSnapshots.value) {
    const start = new Date(`${row.window_start}T00:00:00`)
    const end = new Date(`${row.window_end}T00:00:00`)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue
    for (let day = new Date(start); day <= end; day.setDate(day.getDate() + 1)) {
      const pad = (n) => String(n).padStart(2, '0')
      set.add(`${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`)
    }
  }
  return set
})

const calendar = computed(() => {
  const days = []
  const today = new Date()
  for (let i = 29; i >= 0; i -= 1) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    const pad = (n) => String(n).padStart(2, '0')
    const key = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
    days.push({ key, label: key.slice(5), covered: coveredDates.value.has(key) })
  }
  return days
})

const gaps = computed(() => calendar.value.filter((day) => !day.covered).map((day) => day.label))

function formatTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [snaps, caps] = await Promise.all([
      fetchSnapshots(props.config, props.session, props.onSession || undefined),
      fetchCaptures(props.config, props.session, props.onSession || undefined),
    ])
    snapshots.value = snaps
    captures.value = caps
  } catch (err) {
    error.value = err?.message || '读取数据中心失败'
  } finally {
    loading.value = false
  }
}

async function fixDates(row) {
  const start = window.prompt('覆盖开始日期（YYYY-MM-DD）', row.window_start || '')
  if (!start) return
  const end = window.prompt('覆盖结束日期（YYYY-MM-DD）', row.window_end || '')
  if (!end) return
  try {
    await createCommand(
      props.config,
      props.session,
      'import_fix',
      { snapshot_id: row.id, window_start: start, window_end: end },
      props.onSession || undefined,
    )
    notice.value = '修正指令已提交，本地程序启动后执行。'
  } catch (err) {
    error.value = err?.message || '提交修正指令失败'
  }
}

async function deleteSnapshot(row) {
  if (!window.confirm(`确认删除快照「${row.source_file || row.fetched_at}」？该操作会软删除，不影响已推送的本地数据。`)) {
    return
  }
  try {
    await createCommand(
      props.config,
      props.session,
      'import_delete',
      { snapshot_id: row.id },
      props.onSession || undefined,
    )
    notice.value = '删除指令已提交，本地程序启动后执行。'
  } catch (err) {
    error.value = err?.message || '提交删除指令失败'
  }
}

onMounted(load)
</script>

<template>
  <div class="mx-auto w-full max-w-[1440px] space-y-5 pb-10">
    <header class="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
      <div>
        <div class="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-gray-400">
          <span class="h-2 w-2 rounded-full bg-primary"></span>数据
        </div>
        <h1 class="text-2xl font-black tracking-tight text-gray-900">数据中心</h1>
        <p class="mt-1 max-w-3xl text-sm text-gray-500">数据是否新鲜完整：导入历史、覆盖日历与抓取记录。</p>
      </div>
      <button class="btn btn-outline" :disabled="loading" @click="load">
        <i class="fa-solid fa-arrows-rotate" :class="loading ? 'animate-spin' : ''" />刷新
      </button>
    </header>

    <p v-if="error" class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-danger">{{ error }}</p>
    <p v-if="notice" class="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-success">{{ notice }}</p>

    <section class="apple-card">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-sm font-bold text-gray-800">覆盖日历（最近 30 天）</p>
        <p class="text-xs text-gray-500">
          缺口：<span class="font-semibold text-amber-700">{{ gaps.length ? gaps.join('、') : '无' }}</span>
        </p>
      </div>
      <div class="mt-3 flex flex-wrap gap-1.5">
        <span
          v-for="day in calendar"
          :key="day.key"
          class="rounded px-1.5 py-1 text-[10px] font-semibold"
          :class="day.covered ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-400'"
          :title="day.covered ? `${day.key} 已覆盖` : `${day.key} 缺口`"
        >
          {{ day.label }}
        </span>
      </div>
    </section>

    <section class="apple-card">
      <p class="text-sm font-bold text-gray-800">导入历史</p>
      <div class="mt-3 overflow-x-auto">
        <table class="apple-table">
          <thead>
            <tr>
              <th>文件</th>
              <th>导入时间</th>
              <th>覆盖日期</th>
              <th>行数</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in snapshots" :key="row.id || row.fetched_at">
              <td class="max-w-[260px] truncate" :title="row.source_file">{{ row.source_file || '—' }}</td>
              <td>{{ formatTime(row.fetched_at) }}</td>
              <td>
                <span v-if="row.window_start">{{ row.window_start }} ~ {{ row.window_end }}</span>
                <span v-else class="text-gray-400">旧数据（无覆盖日期）</span>
              </td>
              <td>{{ row.item_count ?? '—' }}</td>
              <td>
                <span
                  class="rounded px-2 py-0.5 text-[10px] font-bold"
                  :class="row.deleted_at ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'"
                >
                  {{ row.deleted_at ? '已删除' : '有效' }}
                </span>
              </td>
              <td>
                <div class="flex gap-2">
                  <button class="btn btn-outline btn-xs" :disabled="!!row.deleted_at" @click="fixDates(row)">修正日期</button>
                  <button class="btn btn-outline btn-xs" :disabled="!!row.deleted_at" @click="deleteSnapshot(row)">删除</button>
                </div>
              </td>
            </tr>
            <tr v-if="!snapshots.length">
              <td colspan="6" class="py-8 text-center text-sm text-gray-400">暂无导入记录</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="mt-2 text-[11px] text-gray-400">修正与删除在网页发起，由本地程序启动后执行。</p>
    </section>

    <section class="apple-card">
      <p class="text-sm font-bold text-gray-800">抓取记录</p>
      <div class="mt-3 overflow-x-auto">
        <table class="apple-table">
          <thead>
            <tr>
              <th>开始时间</th>
              <th>来源</th>
              <th>结果</th>
              <th>失败原因</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in captures" :key="row.id">
              <td>{{ formatTime(row.started_at) }}</td>
              <td>{{ { auto: '自动', manual: '手动', web: '网页' }[row.trigger] || row.trigger }}</td>
              <td>
                <span class="rounded px-2 py-0.5 text-[10px] font-bold" :class="row.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'">
                  {{ row.ok ? '成功' : '失败' }}
                </span>
              </td>
              <td class="max-w-[320px] truncate" :title="row.reason">{{ row.reason || '—' }}</td>
            </tr>
            <tr v-if="!captures.length">
              <td colspan="4" class="py-8 text-center text-sm text-gray-400">暂无抓取记录</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
