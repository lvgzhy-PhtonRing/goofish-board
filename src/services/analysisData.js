// 分析数据读取与参数组装：分析中心与经营趋势首页共用。
// 促销 = 无忧卖行 + 超级擦亮报表行（spend>0），忽略 goofish_promotions 里的 super_polish，
// 避免与报表重复；两端都过滤已撤销。
import {
  fetchEvents,
  fetchPromoStats,
  fetchPromotions,
  fetchSnapshotSeries,
} from './automationApi.js'
import { loadRow } from './supabaseClient.js'

export async function loadAnalysisData(config, session, onSession) {
  const [snaps, events, promos, promoStats, vitality] = await Promise.all([
    fetchSnapshotSeries(config, session, onSession).catch(() => []),
    fetchEvents(config, session, onSession).catch(() => []),
    fetchPromotions(config, session, onSession).catch(() => []),
    fetchPromoStats(config, session, onSession).catch(() => []),
    loadRow(config, 'goofish_vitality', session, { onSession }).catch(() => ({ payload: null })),
  ])

  const snapshotRows = (snaps || []).map((snap) => ({
    windowStart: snap.window_start,
    windowEnd: snap.window_end,
    rows: Array.isArray(snap.payload?.rows) ? snap.payload.rows : [],
    deletedAt: null,
  }))

  const actions = (events || [])
    .filter((event) => ['price_change', 'edit', 'repost'].includes(event.type))
    .filter((event) => event.status !== 'revoked')
    .map((event) => ({
      itemId: String(event.item_id || ''),
      occurredAt: event.occurred_at,
      type: event.type,
      id: event.id,
      oldItemId: String(event.data?.oldItemId || event.data?.matched || ''),
    }))
    .filter((event) => event.itemId && event.occurredAt)

  const items = Array.isArray(vitality?.payload?.vitality) ? vitality.payload.vitality : []

  const promotions = [
    ...(promos || [])
      .filter((promo) => promo.status !== 'revoked' && promo.type !== 'super_polish')
      .map((promo) => ({
        item_ids: promo.item_ids || [],
        start_at: promo.start_at,
        end_at: promo.end_at,
      })),
    ...(promoStats || [])
      .filter((stat) => Number(stat.spend) > 0 && stat.item_id && stat.date_start && stat.date_end)
      .map((stat) => ({
        item_ids: [String(stat.item_id)],
        startDay: stat.date_start,
        endDay: stat.date_end,
      })),
  ]

  return { snapshotRows, actions, items, promotions }
}
