// 商品活力列表行模型纯函数：合并、按页签过滤、行增强、排序、单元格格式化（无网络）。
import { parseNumber } from './republish.js'
import { formatDateTime as formatDateTimeBj } from '../services/beijingTime.js'
import { diagnoseItem, lifecycleInfo, preTerminalMetrics, timeMs } from './vitality.js'

export const TIME_KEYS = new Set(['createTime', 'terminalTime', 'stageTime'])
const INT_METRIC_KEYS = new Set(['exposure', 'viewCount'])
const EMPTY_TERMINAL_KEYS = new Set(['missing', 'reposted'])
const DAY_KEYS = new Set(['listingDays', 'terminalDays', 'stageDays'])

/** 合并基础活力行、CDP 新品与下架/售出合成行；按 itemId 去重。 */
export function mergeVitalityRows({
  base = [],
  newRows = [],
  extras = [],
  statusAvailable = false,
} = {}) {
  const added = statusAvailable
    ? [...newRows, ...extras].map((item) => ({ ...item, metricsMissing: true }))
    : []
  const map = new Map()
  for (const item of [...base, ...added]) {
    const id = String(item?.itemId || '')
    if (!id || map.has(id)) continue
    map.set(id, item)
  }
  return [...map.values()]
}

/** 按页签过滤：all / onsale / offline（含 missing） / sold。 */
export function filterVitalityRows(rows = [], group = 'all', { onSaleIds = new Set(), statusById = new Map() } = {}) {
  if (!group || group === 'all') return rows
  return rows.filter((item) => {
    const itemId = String(item?.itemId || '')
    const key = item?.cdpStatus?.key || statusById.get(itemId)?.key
    if (group === 'onsale') return onSaleIds.has(itemId)
    if (group === 'offline') {
      return !onSaleIds.has(itemId) && (key === 'offline' || key === 'missing')
    }
    if (group === 'sold') return !onSaleIds.has(itemId) && key === 'sold'
    return true
  })
}

/** 生成一行展示模型：生命周期、事件前快照指标、在售诊断、全部页签阶段字段。 */
export function buildVitalityRow(
  item,
  { statusById = new Map(), snapshots = [], ctrLow = null, today = new Date(), createTimeById = new Map() } = {},
) {
  const itemId = String(item?.itemId || '')
  const cdpStatus = item?.cdpStatus || statusById.get(itemId) || null
  const statusKey = cdpStatus?.key || ''
  const event = cdpStatus?.event || null
  const createTime = item?.createTime || createTimeById.get(itemId) || ''
  const lifecycle = lifecycleInfo({ ...item, createTime, cdpStatus }, { today, snapshots })
  let exposureRaw
  let viewRaw
  let ctr = null
  let metricsMissing
  let metricWindow = ''
  if (event) {
    const pre = preTerminalMetrics(snapshots, itemId, event.occurred_at)
    exposureRaw = pre?.exposure ?? ''
    viewRaw = pre?.viewCount ?? ''
    ctr = pre?.ctr ?? null
    metricsMissing = !pre || pre.exposure === null
    metricWindow = pre?.windowStart && pre?.windowEnd ? `${pre.windowStart}~${pre.windowEnd}` : ''
  } else if (EMPTY_TERMINAL_KEYS.has(statusKey)) {
    exposureRaw = ''
    viewRaw = ''
    metricsMissing = true
  } else {
    exposureRaw = item?.exposure
    viewRaw = item?.viewCount
    const exposure = parseNumber(exposureRaw)
    const views = parseNumber(viewRaw)
    ctr = exposure !== null && exposure > 0 && views !== null ? (views / exposure) * 100 : null
    metricsMissing = Boolean(item?.metricsMissing)
  }
  const repost = item?.repost || cdpStatus?.repost || null
  const base =
    statusKey === 'onsale'
      ? diagnoseItem(
          { ...item, createTime, metricsMissing, exposure: exposureRaw, viewCount: viewRaw },
          { ctr, ctrLow, today },
        )
      : null
  // 重发观察只替代「新品观察」，成交中/点击率偏低等真实诊断保留
  const diagnostic = base && repost && base.key === 'new' ? { key: 'repost', label: '重发观察' } : base
  const statusLabel = statusKey === 'sold' ? event?.data?.status || '售出' : cdpStatus?.label || '—'
  const stageTime = statusKey === 'onsale' ? createTime || null : lifecycle.terminalTime || null
  const stageDays =
    statusKey === 'offline' || statusKey === 'missing' ? lifecycle.terminalDays : lifecycle.listingDays
  const stageDaysEstimated = statusKey === 'sold' ? lifecycle.listingEstimated : false
  return {
    ...item,
    itemId,
    createTime,
    cdpStatus,
    repost,
    exposure: exposureRaw,
    viewCount: viewRaw,
    ctr,
    metricsMissing,
    metricWindow,
    diagnostic,
    statusLabel,
    terminalTime: lifecycle.terminalTime,
    terminalDays: lifecycle.terminalDays,
    listingDays: lifecycle.listingDays,
    listingEstimated: lifecycle.listingEstimated,
    basisDay: lifecycle.basisDay,
    stageTime,
    stageDays,
    stageDaysEstimated,
  }
}

/** 排序：时间列按北京时间戳，其余按数值；缺失值始终排末尾。 */
export function sortVitalityRows(rows = [], key, dir = 'desc') {
  const direction = dir === 'asc' ? 1 : -1
  const valueOf = (item) => (TIME_KEYS.has(key) ? timeMs(item?.[key]) : parseNumber(item?.[key]))
  return [...rows].sort((a, b) => {
    const av = a?.[key]
    const bv = b?.[key]
    const na = valueOf(a)
    const nb = valueOf(b)
    if (na !== null && nb !== null) return (na - nb) * direction
    if (na !== null) return -1
    if (nb !== null) return 1
    return String(av ?? '').localeCompare(String(bv ?? '')) * direction
  })
}

export function vitalityCellValue(item, column) {
  if (column.metric && item?.metricsMissing) return '—'
  if (DAY_KEYS.has(column.key)) {
    const days = item?.[column.key]
    if (days === null || days === undefined) return '—'
    const estimated =
      column.key === 'listingDays'
        ? item.listingEstimated
        : column.key === 'stageDays'
          ? item.stageDaysEstimated
          : false
    return estimated ? `≥${days} 天*` : String(days)
  }
  const value = item?.[column.key]
  if (value === null || value === undefined || value === '') return '—'
  if (TIME_KEYS.has(column.key)) return formatDateTimeBj(value, '—')
  if (INT_METRIC_KEYS.has(column.key)) {
    const number = parseNumber(value)
    return number === null ? '—' : String(Math.round(number))
  }
  return value
}

export function vitalityCellTitle(item, column) {
  if (column.key === 'title') return item?.title
  if (column.key === 'stageDays' && item?.cdpStatus?.key === 'offline') {
    const days = item.listingDays
    if (days === null || days === undefined) return '在架 —'
    return `在架 ${item.listingEstimated ? '≥' : ''}${days} 天${item.listingEstimated ? '*' : ''}`
  }
  if (
    (column.key === 'listingDays' && item?.listingEstimated) ||
    (column.key === 'stageDays' && item?.stageDaysEstimated)
  ) {
    return `最早快照 ${item.basisDay} 已存在，真实上架时间缺失`
  }
  if (column.metric && item?.metricWindow) return `数据口径：${item.metricWindow} 7天快照`
  return undefined
}
