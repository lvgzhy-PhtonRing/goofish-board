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
