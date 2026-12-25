// 事件去重键（与云端 dedupe_key 约定一致，日期按北京时间）。
export function beijingDay(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const utc = date.getTime() + date.getTimezoneOffset() * 60000
  const bj = new Date(utc + 8 * 3_600_000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${bj.getFullYear()}-${pad(bj.getMonth() + 1)}-${pad(bj.getDate())}`
}

export function buildEventKey(event) {
  const type = String(event?.type || '')
  const itemId = String(event?.item_id || '')
  const data = event?.data || {}
  const day = beijingDay(event?.occurred_at)
  if (type === 'discovered') return `discovered:${itemId}`
  if (type === 'repost') {
    return `repost:${data.oldItemId || data.matched || ''}:${itemId}`
  }
  if (type === 'offline') return `offline:${itemId}:${day}`
  if (type === 'relisted') return `relisted:${itemId}:${day}`
  if (type === 'sold') {
    return data.orderId ? `sold:${data.orderId}` : `sold:${itemId}:${day}`
  }
  if (type === 'price_change') {
    const to = Number(data.to)
    const toText = Number.isFinite(to) ? to.toFixed(2) : String(data.to || '')
    return `price_change:${itemId}:${toText}:${day}`
  }
  // edit 等手动事件不参与去重
  return ''
}

// 手动判定售出：item 字段优先，缺失时按事件顺序取首个非空值兜底
export function buildManualSoldEvent({ itemId, item = null, events = [], now = new Date() } = {}) {
  const id = String(itemId || '')
  const meta = { title: '', price: '', picUrl: '', createTime: '' }
  for (const event of events || []) {
    if (String(event?.item_id || '') !== id) continue
    const data = event?.data || {}
    for (const key of Object.keys(meta)) {
      if (meta[key] === '' && data[key] !== undefined && data[key] !== null) {
        meta[key] = String(data[key])
      }
    }
  }
  const at = now instanceof Date ? now : new Date(now)
  const pick = (key) => {
    const value = item?.[key]
    if (value !== undefined && value !== null && value !== '') return String(value)
    return String(meta[key] ?? '')
  }
  return {
    item_id: id,
    type: 'sold',
    occurred_at: at.toISOString(),
    data: {
      title: pick('title'),
      price: pick('price'),
      picUrl: pick('picUrl'),
      createTime: pick('createTime'),
      source: 'user',
    },
  }
}

// 统一日期：空值返回 null；YYYY-MM-DD 或无时区本地时间串直接取前 10 位（本身是北京时间）；
// 带 Z 或偏移的时间按北京时间换算。
const DATE_ONLY_RE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/

export function toDay(value) {
  if (!value) return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : beijingDay(value)
  }
  const text = String(value).trim()
  if (!text) return null
  const hasZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(text)
  if (!hasZone) {
    const match = text.match(DATE_ONLY_RE)
    if (!match) return null
    const [, year, month, day] = match
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  }
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : beijingDay(date)
}

export function eventDay(event) {
  const data = event?.data || {}
  // 重发按记录日（occurred_at）归属；上新按商品实际上架日归属
  if (event?.type === 'discovered' && data.createTime) {
    return toDay(data.createTime)
  }
  return toDay(event?.occurred_at)
}
