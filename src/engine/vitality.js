// 商品诊断纯函数：上架天数、曝光分位、诊断标签（无网络）。
// 标签互斥，按「成交中 → 新品观察 → 7天无曝光 → 有询单未成交 → 点击率偏低 → 曝光偏少 → 平稳」顺序取第一个命中。

function num(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

const bjDayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function bjDay(value) {
  if (value === null || value === undefined) return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    const parts = {}
    for (const part of bjDayFormatter.formatToParts(value)) parts[part.type] = part.value
    return `${parts.year}-${parts.month}-${parts.day}`
  }
  const text = String(value).trim()
  if (!text) return null
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/)
  if (!match) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return match[1]
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(text)) return match[1]
  const date = new Date(text.replace(' ', 'T'))
  return Number.isNaN(date.getTime()) ? null : bjDay(date)
}

function dayNumber(dayText) {
  const match = String(dayText || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return null
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

/** 按北京时间解析时刻，返回毫秒；非法返回 null。 */
export function timeMs(value) {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime()
  const text = String(value).trim()
  if (!text) return null
  let normalized = text.replace(' ', 'T')
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) normalized = `${text}T00:00:00+08:00`
  else if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized)) normalized = `${normalized}+08:00`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

/** 北京时间日历日差：today - createTime 的整天数；空值 / 非法 / 未来日期返回 null。 */
export function daysSince(createTime, today = new Date()) {
  const from = dayNumber(bjDay(createTime))
  const to = dayNumber(bjDay(today))
  if (from === null || to === null) return null
  const days = Math.round((to - from) / 86_400_000)
  return days >= 0 ? days : null
}

const TERMINAL_STATUS_KEYS = new Set(['offline', 'sold', 'missing', 'reposted'])

/** 生命周期时长：终态（下架/售出）时间与天数、在架天数（缺失上架时间时用最早快照估算下限）。 */
export function lifecycleInfo(item, { today = new Date(), snapshots = [] } = {}) {
  const eventTime = item?.cdpStatus?.event?.occurred_at || null
  if (!eventTime) {
    if (TERMINAL_STATUS_KEYS.has(item?.cdpStatus?.key || '')) {
      return {
        terminalTime: null,
        terminalDays: null,
        listingDays: null,
        listingEstimated: false,
        basisDay: null,
      }
    }
    return {
      terminalTime: null,
      terminalDays: null,
      listingDays: daysSince(item?.createTime, today),
      listingEstimated: false,
      basisDay: null,
    }
  }
  const terminalDays = daysSince(eventTime, today)
  const exact = daysSince(item?.createTime, eventTime)
  if (exact !== null) {
    return {
      terminalTime: eventTime,
      terminalDays,
      listingDays: exact,
      listingEstimated: false,
      basisDay: null,
    }
  }
  const terminalDay = bjDay(eventTime)
  const targetId = String(item?.itemId ?? '')
  let basisDay = null
  if (terminalDay && targetId) {
    for (const snap of snapshots || []) {
      const end = bjDay(snap?.window_end)
      if (!end || end > terminalDay) continue
      if (basisDay !== null && end >= basisDay) continue
      const rows = Array.isArray(snap?.payload?.rows) ? snap.payload.rows : []
      if (rows.some((row) => String(row?.itemId ?? '') === targetId)) basisDay = end
    }
  }
  if (basisDay !== null) {
    const days = daysSince(basisDay, eventTime)
    if (days !== null) {
      return {
        terminalTime: eventTime,
        terminalDays,
        listingDays: days,
        listingEstimated: true,
        basisDay,
      }
    }
  }
  return {
    terminalTime: eventTime,
    terminalDays,
    listingDays: null,
    listingEstimated: false,
    basisDay: null,
  }
}

/** 事件前最近一份 7 天快照中该商品的曝光/浏览/点击率；无则返回 null。 */
export function preTerminalMetrics(snapshots, itemId, terminalTime) {
  const terminalDay = bjDay(terminalTime)
  const targetId = String(itemId ?? '')
  if (!terminalDay || !targetId) return null
  let best = null
  for (const snap of snapshots || []) {
    const end = bjDay(snap?.window_end)
    if (!end || end > terminalDay) continue
    const rows = Array.isArray(snap?.payload?.rows) ? snap.payload.rows : []
    const row = rows.find((entry) => String(entry?.itemId ?? '') === targetId)
    if (!row) continue
    if (!best || end > best.end) best = { end, snap, row }
  }
  if (!best) return null
  const exposure = num(best.row.exposure)
  const viewCount = num(best.row.viewCount)
  const ctr = exposure !== null && exposure > 0 && viewCount !== null ? (viewCount / exposure) * 100 : null
  return {
    exposure,
    viewCount,
    ctr,
    windowStart: best.snap.window_start ?? null,
    windowEnd: best.snap.window_end ?? null,
  }
}

function percentile(sorted, p) {
  const n = sorted.length
  if (!n) return null
  const h = (n - 1) * p
  const lo = Math.floor(h)
  const hi = Math.ceil(h)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo])
}

/** 有指标商品的曝光 P75；样本为空返回 null。 */
export function exposureP75(items) {
  const values = []
  for (const item of items || []) {
    if (item?.metricsMissing) continue
    const exposure = num(item?.exposure)
    if (exposure !== null && exposure > 0) values.push(exposure)
  }
  values.sort((a, b) => a - b)
  return percentile(values, 0.75)
}

/**
 * @param {object} item 活力条目
 * @param {{ctr:number|null, ctrLow:number|null, today?:Date}} options
 *   ctr 为百分数（0-100），与 ctrThreshold 口径一致
 * @returns {{key:string,label:string}|null}
 */
export function diagnoseItem(item, { ctr = null, ctrLow = null, today = new Date() } = {}) {
  if (!item) return null

  const pay = num(item.payCount)
  if (pay !== null && pay >= 1) return { key: 'selling', label: '成交中' }

  const days = daysSince(item.createTime, today)
  if (days !== null && days < 7) return { key: 'new', label: '新品观察' }

  if (item.metricsMissing) return { key: 'no_traffic', label: '7天无曝光' }

  const inquiry = num(item.inquiry)
  if (inquiry !== null && inquiry > 0) return { key: 'inquiry', label: '有询单未成交' }

  const exposure = num(item.exposure)
  if (
    exposure !== null &&
    exposure >= 100 &&
    ctr !== null &&
    ctrLow !== null &&
    ctr < ctrLow
  ) {
    return { key: 'low_ctr', label: '点击率偏低' }
  }

  if (exposure !== null && exposure < 100) {
    return { key: 'low_exposure', label: '曝光偏少' }
  }

  return { key: 'normal', label: '平稳' }
}
