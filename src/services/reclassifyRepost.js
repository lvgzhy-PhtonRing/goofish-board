import { fetchEvents, insertEvent, updateEvent } from './automationApi.js'

// 把「误判为新品上架」的记录改成重发：就地改写该商品的 active discovered 事件
// （type 改 repost，不改 dedupe_key，避免去重键与行内数据错位）；
// 没有 discovered 事件时补写一条 repost，不报错。
const META_KEYS = ['title', 'price', 'createTime', 'picUrl']

export async function reclassifyRepost({
  config, session, onSession, newItemId, oldItemId, meta = {}, now = new Date(), deps = {},
} = {}) {
  const api = {
    fetchEvents: deps.fetchEvents || fetchEvents,
    updateEvent: deps.updateEvent || updateEvent,
    insertEvent: deps.insertEvent || insertEvent,
  }
  const newId = String(newItemId || '')
  const oldId = String(oldItemId || '')
  if (!newId || !oldId) throw new Error('缺少新商品或旧商品 ID')

  const at = now instanceof Date ? now : new Date(now)
  const events = await api.fetchEvents(config, session, onSession)
  const discovered = (events || []).find(
    (event) =>
      event?.type === 'discovered' &&
      String(event.item_id || '') === newId &&
      event.status !== 'revoked',
  )

  if (discovered) {
    // 原 data 里缺失的展示字段用 meta 补齐，已有值一律保留
    const data = { ...(discovered.data || {}) }
    for (const key of META_KEYS) {
      if (data[key] === undefined || data[key] === null || data[key] === '') {
        data[key] = String(meta[key] || '')
      }
    }
    Object.assign(data, { oldItemId: oldId, matched: oldId, source: 'user', score: 1, confirmedBy: 'user' })
    const patch = { type: 'repost', occurred_at: at.toISOString(), data }
    await api.updateEvent(config, session, discovered.id, patch, onSession)
    return { updatedId: String(discovered.id), repostEvent: { ...patch, item_id: newId } }
  }

  const repostEvent = {
    item_id: newId,
    type: 'repost',
    occurred_at: at.toISOString(),
    data: {
      title: String(meta.title || ''),
      price: String(meta.price || ''),
      picUrl: String(meta.picUrl || ''),
      createTime: String(meta.createTime || ''),
      source: 'user',
      matched: oldId,
      oldItemId: oldId,
      score: 1,
      confirmedBy: 'user',
    },
  }
  await api.insertEvent(config, session, repostEvent, onSession)
  return { updatedId: null, repostEvent }
}
