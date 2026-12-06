// 分析动作的纯函数：哪些事件算“我做的动作”，以及事件 → 归因输入的映射。
// 换标题 / 换图 与降价 / 编辑 / 重发 一样是效果可归因的主动动作。

export const ANALYSIS_ACTION_TYPES = [
  'price_change',
  'edit',
  'repost',
  'title_change',
  'image_change',
]

export function toAnalysisAction(event) {
  if (!event || event.status === 'revoked') return null
  if (!ANALYSIS_ACTION_TYPES.includes(event.type)) return null
  const itemId = String(event.item_id || '')
  if (!itemId || !event.occurred_at) return null
  return {
    itemId,
    occurredAt: event.occurred_at,
    type: event.type,
    id: event.id,
    oldItemId: String(event.data?.oldItemId || event.data?.matched || ''),
  }
}
