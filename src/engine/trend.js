// 经营趋势纯函数（无网络）：全店逐日序列、按日事件、选中日上下文。
import { eventDay, toDay } from '../services/events.js'

export const METRIC_KEYS = ['showPv', 'showUv', 'ipv', 'ipvUv', 'vstPv', 'vstUv', 'chatUv']

// 派生转化率：由逐日 payload 计算，随基础指标一起参与前后 7 天对比
export const DERIVED_KEYS = ['ctr', 'chatRate', 'payConv', 'aov', 'refundRate']

export const ACTION_TYPES = [
  'discovered',
  'repost',
  'relisted',
  'price_change',
  'edit',
  'title_change',
  'image_change',
  'offline',
]
export const RESULT_TYPES = ['sold', 'pay_increment', 'refund_increment']

/**
 * 归因卡片用的动作列表：relisted 只进当日摘要与泳道，不做效果归因（spec 非目标）。
 * 保持原数组不变，返回过滤后的新数组。
 */
export function attributionActions(actions = []) {
  return (actions || []).filter((event) => event?.type !== 'relisted')
}

function parseNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function ratio(numerator, denominator) {
  const a = parseNumber(numerator)
  const b = parseNumber(denominator)
  if (a === null || b === null || b === 0) return null
  return a / b
}

function addDays(day, delta) {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + delta)
  return date.toISOString().slice(0, 10)
}

/** 动作日之后的有效效果窗（7 天）与预计出数日（窗口结束次日抓取）。 */
export function afterWindow(day) {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const base = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(base.getTime())) return null
  return {
    start: addDays(day, 1),
    end: addDays(day, 7),
    expected: addDays(day, 8),
  }
}

/** 默认选中日：优先最近有指标的日期，否则最近事件日。 */
export function pickDefaultDay(eventDays, latestDataDay) {
  if (latestDataDay) return latestDataDay
  const list = eventDays || []
  return list.length ? list[list.length - 1] : ''
}

/** rows: [{ day, payload }] → 每个自然日一项，缺失为 null。 */
export function buildDailySeries(rows, from, to) {
  const byDay = new Map()
  for (const row of rows || []) {
    const day = toDay(row?.day)
    if (!day) continue
    byDay.set(day, row.payload || {})
  }
  const days = [...byDay.keys()].sort()
  if (!days.length) return []
  const start = from || days[0]
  const end = to || days[days.length - 1]
  if (start > end) return []

  const series = []
  for (let day = start; day <= end; day = addDays(day, 1)) {
    const payload = byDay.get(day) || null
    const point = { day }
    for (const key of METRIC_KEYS) {
      point[key] = payload ? parseNumber(payload[key]) : null
    }
    if (payload) {
      point.ctr = ratio(payload.ipv, payload.showPv)
      point.chatRate = ratio(payload.chatUv, payload.vstUv)
      point.payConv = ratio(payload.payByrCnt, payload.vstUv)
      point.aov = ratio(payload.payAmt, payload.payOrdCnt)
      point.refundRate = ratio(payload.rfdOrdCnt, payload.payOrdCnt)
    } else {
      for (const key of DERIVED_KEYS) point[key] = null
    }
    series.push(point)
  }
  return series
}

/**
 * 同商品多笔售出合并后的摘要：笔数（订单数）与合计金额。
 * 金额是字符串（如 '375.00'），求和后保留两位；无任何金额时 totalAmount 为空。
 */
export function soldGroupSummary(events) {
  let count = 0
  let total = 0
  let hasAmount = false
  for (const event of events || []) {
    count += 1
    const amount = Number(event?.data?.amount)
    if (Number.isFinite(amount) && amount > 0) {
      total += amount
      hasAmount = true
    }
  }
  return { count, totalAmount: hasAmount ? total.toFixed(2) : '' }
}

/** itemId → { title, picUrl }：actions 优先、results（售出）兜底；title 与 picUrl 各自按先见者胜，空值由后见者补全。 */
export function collectItemMeta(actions, results) {
  const map = new Map()
  for (const event of [...(actions || []), ...(results || [])]) {
    const itemId = String(event?.item_id || '')
    if (!itemId) continue
    const existing = map.get(itemId) || { title: '', picUrl: '' }
    const title = existing.title || event?.data?.title || ''
    const picUrl = existing.picUrl || event?.data?.picUrl || ''
    if (title || picUrl) map.set(itemId, { title, picUrl })
  }
  return map
}

/** 按事件日分组动作 / 促销 / 结果，并返回促销色带。 */
export function buildDayEvents(mergedEvents, promotions = [], promoStats = [], today = new Date()) {
  const byDay = {}
  const ensure = (day) => {
    if (!byDay[day]) byDay[day] = { actions: [], promos: [], results: [] }
    return byDay[day]
  }
  for (const event of mergedEvents || []) {
    if (!event || event.status === 'revoked') continue
    const day = eventDay(event)
    if (!day) continue
    const bucket = ensure(day)
    if (ACTION_TYPES.includes(event.type)) bucket.actions.push(event)
    else if (RESULT_TYPES.includes(event.type)) bucket.results.push(event)
  }

  const todayDay = toDay(today)
  const bands = []
  for (const promo of promotions || []) {
    if (!promo || promo.status === 'revoked' || promo.type === 'super_polish') continue
    const start = toDay(promo.start_at)
    const end = toDay(promo.end_at) || todayDay
    if (!start) continue
    bands.push({
      kind: 'promo',
      type: 'wuyoumai',
      label: '无忧卖',
      startDay: start,
      endDay: end,
      itemIds: (promo.item_ids || []).map(String),
    })
  }
  for (const stat of promoStats || []) {
    if (!stat || Number(stat.spend) <= 0) continue
    const start = toDay(stat.date_start)
    const end = toDay(stat.date_end)
    if (!start || !end) continue
    bands.push({
      kind: 'promo',
      type: 'super_polish',
      label: '超级擦亮',
      startDay: start,
      endDay: end,
      itemIds: [String(stat.item_id)],
      spend: Number(stat.spend),
      exposure: parseNumber(stat.exposure),
      clicks: parseNumber(stat.clicks),
    })
  }
  return { byDay, bands }
}

/** 超级擦亮色带合并：相同起止区间的多行（多件商品）并成一条，件数按商品去重。 */
export function mergePromoBands(bands) {
  const grouped = new Map()
  const others = []
  for (const band of bands || []) {
    if (!band || band.type !== 'super_polish' || !band.startDay || !band.endDay) {
      if (band) others.push(band)
      continue
    }
    const key = `${band.startDay}|${band.endDay}`
    if (!grouped.has(key)) {
      grouped.set(key, { ...band, itemIds: [] })
    }
    for (const id of band.itemIds || []) {
      if (id) grouped.get(key).itemIds.push(String(id))
    }
  }
  const merged = [...grouped.values()].map((band) => ({
    ...band,
    itemIds: [...new Set(band.itemIds)],
  }))
  return [...merged, ...others]
}

function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

/** 变化率展示：上升/下降/持平，带箭头与带符号百分比；空值返回 —。 */
export function changeDisplay(change) {
  if (change === null || change === undefined || !Number.isFinite(Number(change))) {
    return { direction: '', text: '—' }
  }
  const value = Number(change)
  const pct = Math.abs(value * 100).toFixed(1)
  if (value > 0) return { direction: 'up', text: `↑ +${pct}%` }
  if (value < 0) return { direction: 'down', text: `↓ -${pct}%` }
  return { direction: 'flat', text: '→ 0.0%' }
}

/** 选中日：当天 / 前 7 天均值 / 后 7 天均值 / 变化。 */
export function dayContext(series, day, today = new Date()) {
  const map = new Map((series || []).map((point) => [point.day, point]))
  const current = map.get(day) || null
  const lastDataDay = [...(series || [])]
    .filter((point) => METRIC_KEYS.some((key) => point[key] !== null && point[key] !== undefined))
    .map((point) => point.day)
    .sort()
    .at(-1)

  const metrics = {}
  for (const key of [...METRIC_KEYS, ...DERIVED_KEYS]) {
    const beforeValues = []
    for (let i = 1; i <= 7; i += 1) {
      const point = map.get(addDays(day, -i))
      const value = point ? point[key] : null
      if (value !== null && value !== undefined) beforeValues.push(value)
    }
    const afterValues = []
    for (let i = 1; i <= 7; i += 1) {
      const point = map.get(addDays(day, i))
      const value = point ? point[key] : null
      if (value !== null && value !== undefined) afterValues.push(value)
    }

    const before = beforeValues.length >= 4 ? average(beforeValues) : null
    let afterState = 'ready'
    let after = null
    if (afterValues.length >= 4) {
      after = average(afterValues)
    } else {
      const windowEnd = addDays(day, 7)
      afterState = lastDataDay && windowEnd > lastDataDay ? 'waiting' : 'insufficient'
    }
    const change = before !== null && after !== null && before !== 0 ? (after - before) / before : null
    const currentValue = current ? current[key] : null
    const currentChange =
      currentValue !== null &&
      currentValue !== undefined &&
      before !== null &&
      before !== 0
        ? (currentValue - before) / before
        : null
    metrics[key] = {
      current: currentValue,
      before,
      after,
      change,
      currentChange,
      beforeCount: beforeValues.length,
      afterCount: afterValues.length,
      afterState,
    }
  }
  return { day, metrics, afterWindow: afterWindow(day) }
}
