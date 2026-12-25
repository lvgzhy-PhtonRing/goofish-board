import { fetchEvents, revokeEvent } from './automationApi.js'

// 判定为下架 = 撤销该商品全部 active 售出事件；无售出事件时什么也不做。
export async function revokeSoldEvents({ config, session, onSession, itemId, deps = {} } = {}) {
  const api = {
    fetchEvents: deps.fetchEvents || fetchEvents,
    revokeEvent: deps.revokeEvent || revokeEvent,
  }
  const id = String(itemId || '')
  if (!id) throw new Error('缺少商品 ID')

  const events = await api.fetchEvents(config, session, onSession)
  const sold = (events || []).filter(
    (event) =>
      event?.type === 'sold' &&
      String(event.item_id || '') === id &&
      event.status !== 'revoked',
  )
  const revokedIds = []
  for (const event of sold) {
    await api.revokeEvent(config, session, event.id, onSession)
    revokedIds.push(String(event.id))
  }
  return { revokedIds }
}
