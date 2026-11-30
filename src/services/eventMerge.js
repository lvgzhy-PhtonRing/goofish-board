// 手动与自动事件合并：同商品同类型、时间差 ≤3 天，且必须「一条 user + 一条非 user」。
// 两条手动或两条自动都不合并；合并后 id/data/occurred_at 取手动那条。
const MERGE_WINDOW_MS = 3 * 86_400_000

function isUser(event) {
  return String(event?.data?.source) === 'user'
}

function canMerge(row, event) {
  if (String(row.item_id) !== String(event.item_id)) return false
  if (String(row.type) !== String(event.type)) return false
  if (event.type === 'price_change' && String(row.data?.to) !== String(event.data?.to)) {
    return false
  }
  if (
    event.type === 'sold' &&
    String(row.data?.orderId || '') !== String(event.data?.orderId || '')
  ) {
    return false
  }
  // 只合并「一条手动 + 一条自动」
  if (isUser(row) === isUser(event)) return false
  const a = new Date(row.occurred_at).getTime()
  const b = new Date(event.occurred_at).getTime()
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(b - a) <= MERGE_WINDOW_MS
}

export function mergeEvents(events) {
  const list = (Array.isArray(events) ? events : [])
    .filter((event) => event && event.occurred_at)
    .sort((a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at)))

  const result = []
  for (const event of list) {
    const match = result.find((row) => canMerge(row, event))

    if (!match) {
      result.push({ ...event, mergedCount: 1 })
      continue
    }
    const count = (match.mergedCount || 1) + 1
    if (isUser(event)) {
      // 合并后 id/data/occurred_at 取手动那条
      Object.assign(match, { ...event, mergedCount: count })
    } else {
      match.mergedCount = count
    }
  }

  return result.sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)))
}
