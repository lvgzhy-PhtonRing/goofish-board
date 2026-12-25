import { fetchEvents, insertEvent, revokeEvent } from './automationApi.js'

/**
 * 把「误判为新品上架」的记录改成重发：先写入 repost 事件，再撤销原 discovered 事件。
 * 没有 discovered 事件时只写 repost，不报错。
 */
export async function reclassifyRepost({
  config, session, onSession, newItemId, oldItemId, meta = {}, now = new Date(), deps = {},
} = {}) {
  const api = {
    fetchEvents: deps.fetchEvents || fetchEvents,
    revokeEvent: deps.revokeEvent || revokeEvent,
    insertEvent: deps.insertEvent || insertEvent,
  }
  const newId = String(newItemId || '')
  const oldId = String(oldItemId || '')
  if (!newId || !oldId) throw new Error('缺少新商品或旧商品 ID')

  const events = await api.fetchEvents(config, session, onSession)
  const discovered = (events || []).find(
    (event) =>
      event?.type === 'discovered' &&
      String(event.item_id || '') === newId &&
      event.status !== 'revoked',
  )
  let revokedId = null
  const at = now instanceof Date ? now : new Date(now)
  const repostEvent = {
    item_id: newId,
    type: 'repost',
    occurred_at: at.toISOString(),
    data: {
      title: String(meta.title || ''),
      price: String(meta.price || ''),
      source: 'user',
      matched: oldId,
      oldItemId: oldId,
      score: 1,
      createTime: String(meta.createTime || ''),
      picUrl: String(meta.picUrl || ''),
      confirmedBy: 'user',
    },
  }
  // 先写 repost 再撤销 discovered：中途失败最多重复而非两个事件都缺失
  await api.insertEvent(config, session, repostEvent, onSession)
  if (discovered?.id) {
    await api.revokeEvent(config, session, discovered.id, onSession)
    revokedId = String(discovered.id)
  }
  return { revokedId, repostEvent }
}
