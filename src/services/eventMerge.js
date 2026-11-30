// 手动与自动事件合并：同商品同类型、时间差 ≤3 天视为同一事件（降价要求新价相同）。
const MERGE_WINDOW_MS = 3 * 86_400_000

export function mergeEvents(events) {
  const list = (Array.isArray(events) ? events : [])
    .filter((event) => event && event.occurred_at)
    .sort((a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at)))

  const result = []
  for (const event of list) {
    const match = result.find((row) => {
      if (String(row.item_id) !== String(event.item_id)) return false
      if (String(row.type) !== String(event.type)) return false
      if (
        event.type === 'price_change' &&
        String(row.data?.to) !== String(event.data?.to)
      ) {
        return false
      }
      const a = new Date(row.occurred_at).getTime()
      const b = new Date(event.occurred_at).getTime()
      return Number.isFinite(a) && Number.isFinite(b) && Math.abs(b - a) <= MERGE_WINDOW_MS
    })

    if (!match) {
      result.push({ ...event, mergedCount: 1 })
      continue
    }
    match.mergedCount = (match.mergedCount || 1) + 1
    // 手动时间优先
    if (
      String(event.data?.source) === 'user' &&
      String(match.data?.source) !== 'user'
    ) {
      match.occurred_at = event.occurred_at
    }
  }

  return result.sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)))
}
