// 重发待确认的旧商品候选：近 N 天已下架/已售出、且当前不在售的商品。
// 候选只在「最近一次抓取的消失清单」里找会漏掉跨周期的下架商品，所以需要历史事件兜底。
export const RELIST_WINDOW_DAYS = 30

const DEPARTED_TYPES = new Set(['offline', 'sold'])
const DAY_MS = 86_400_000

export function recentDepartedCandidates(
  events,
  { now = new Date(), days = RELIST_WINDOW_DAYS, listedIds = [] } = {},
) {
  const listed = new Set((listedIds || []).map((id) => String(id)))
  const end = now.getTime()
  const cutoff = end - days * DAY_MS
  const byId = new Map()

  for (const event of Array.isArray(events) ? events : []) {
    if (!event || !DEPARTED_TYPES.has(String(event.type))) continue
    const itemId = String(event.item_id || '')
    if (!itemId || listed.has(itemId)) continue
    const at = new Date(event.occurred_at).getTime()
    if (!Number.isFinite(at) || at < cutoff || at > end + 300_000) continue
    const prev = byId.get(itemId)
    if (prev && prev.at >= at) continue
    const data = event.data || {}
    byId.set(itemId, {
      itemId,
      title: String(data.title || ''),
      price: String(data.price || data.amount || ''),
      picUrl: String(data.picUrl || ''),
      type: String(event.type),
      occurredAt: event.occurred_at,
      at,
    })
  }

  return [...byId.values()]
    .sort((a, b) => b.at - a.at)
    .map(({ at, ...row }) => row)
}

export function mergeRelistCandidates(preferred, fallback, excludeId = '') {
  const exclude = String(excludeId || '')
  const seen = new Set()
  const rows = []
  for (const candidate of [...(preferred || []), ...(fallback || [])]) {
    const itemId = String(candidate?.itemId || '')
    if (!itemId || itemId === exclude || seen.has(itemId)) continue
    seen.add(itemId)
    rows.push(candidate)
  }
  return rows
}
