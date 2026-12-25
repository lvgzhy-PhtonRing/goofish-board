const EVENT_RANK = { offline: 1, sold: 2 }
// 已付款的售出状态：待发货/已发货/待收货都算售出；
// 「交易成功」多为历史/预定单（从未上架），为避免刷出大量幻影行仍排除。
const SOLD_VISIBLE_STATUS = new Set(['待发货', '已发货', '等待卖家发货', '等待买家收货'])

/** 下架（含 CDP 已无）商品才允许在详情里手动判定为售出。 */
export function canMarkSold(status) {
  return status?.key === 'offline' || status?.key === 'missing'
}

function eventKey(event) {
  return String(event?.item_id || event?.itemId || '')
}

/** 事件时间比较：优先按时间戳，非法时间退回字符串比较。 */
function isNewer(a, b) {
  const ta = Date.parse(String(a?.occurred_at || ''))
  const tb = Date.parse(String(b?.occurred_at || ''))
  if (Number.isFinite(ta) && Number.isFinite(tb)) return ta > tb
  return String(a?.occurred_at || '') > String(b?.occurred_at || '')
}

/**
 * 合并商品活力、最新 CDP 在售快照与生命周期事件。
 * 只有完整快照才用于判断「下架/售出」；无快照时全部标为未知，避免误判。
 */
export function buildVitalityStatus(items = [], shopStatus = null, events = []) {
  const cdpItems = Array.isArray(shopStatus?.payload?.items) ? shopStatus.payload.items : null
  const snapshotEmpty = Array.isArray(cdpItems) && cdpItems.length === 0
  const cdpAvailable = Boolean(
    cdpItems && cdpItems.length > 0 && shopStatus?.payload?.complete !== false,
  )
  const reason = !cdpItems
    ? 'STATUS_UNAVAILABLE'
    : snapshotEmpty
      ? 'EMPTY_SNAPSHOT'
      : shopStatus?.payload?.complete === false
        ? 'INCOMPLETE_SNAPSHOT'
        : null
  const onSaleIds = new Set((cdpItems || []).map((item) => String(item?.itemId || '')).filter(Boolean))
  const vitalityIds = new Set((items || []).map((item) => String(item?.itemId || '')).filter(Boolean))
  const metaById = new Map()
  for (const event of events || []) {
    const key = eventKey(event)
    if (!key || metaById.has(key)) continue
    const data = event?.data || {}
    if (data.title || data.picUrl) metaById.set(key, data)
  }

  const eventById = new Map()
  for (const event of events || []) {
    if (event?.type !== 'sold' && event?.type !== 'offline') continue
    const key = eventKey(event)
    if (!key) continue
    const prev = eventById.get(key)
    const rank = EVENT_RANK[event.type] || 0
    const prevRank = prev ? EVENT_RANK[prev.type] || 0 : 0
    const newer = !prev || isNewer(event, prev)
    if (!prev || rank > prevRank || (rank === prevRank && newer)) {
      eventById.set(key, event)
    }
  }

  // 重发关联：repost 事件指向的旧商品（oldItemId / matched）视为「已重发」，
  // 不再计入下架候选（2026-12-04 需求：下架商品做关联重发后不算下架）。
  const repostedOldIds = new Set()
  for (const event of events || []) {
    if (event?.type !== 'repost') continue
    const oldId = String(event?.data?.oldItemId || event?.data?.matched || '')
    if (oldId && oldId !== String(event?.item_id || '')) repostedOldIds.add(oldId)
  }

  // 重发的新商品 ID：仍在售，但不应再显示成「新品」
  const repostNewIds = new Map()
  for (const event of events || []) {
    if (event?.type !== 'repost') continue
    const newId = String(event?.item_id || '')
    if (!newId) continue
    const oldItemId = String(event?.data?.oldItemId || event?.data?.matched || '')
    if (oldItemId && oldItemId === newId) continue
    const prev = repostNewIds.get(newId)
    if (!prev || isNewer(event, { occurred_at: prev.occurredAt })) {
      repostNewIds.set(newId, { oldItemId, occurredAt: String(event.occurred_at || '') })
    }
  }

  const manualSoldById = new Map()
  for (const event of events || []) {
    if (event?.type !== 'sold') continue
    if (String(event?.data?.source || '') !== 'user') continue
    const key = eventKey(event)
    if (!key) continue
    const prev = manualSoldById.get(key)
    if (!prev || isNewer(event, prev)) manualSoldById.set(key, event)
  }

  const statusById = new Map()
  for (const item of items || []) {
    const itemId = String(item?.itemId || '')
    if (!itemId) continue
    if (!cdpAvailable) {
      statusById.set(itemId, { key: 'unknown', label: '—' })
      continue
    }
    if (onSaleIds.has(itemId)) {
      const repost = repostNewIds.get(itemId)
      statusById.set(itemId, {
        key: 'onsale',
        label: '在售',
        repost: repost ? { oldItemId: repost.oldItemId, at: repost.occurredAt } : null,
      })
      continue
    }
    const event = eventById.get(itemId)
    // 手动判定售出优先于任何平台事件，避免被后续 CDP sold/交易成功 覆盖
    if (manualSoldById.has(itemId)) {
      statusById.set(itemId, { key: 'sold', label: '售出', event: manualSoldById.get(itemId) || event })
      continue
    }
    if (event?.type === 'sold') {
      statusById.set(itemId, { key: 'sold', label: '售出', event })
      continue
    }
    if (repostedOldIds.has(itemId)) {
      statusById.set(itemId, { key: 'reposted', label: '已重发' })
      continue
    }
    if (event?.type === 'offline') {
      statusById.set(itemId, { key: 'offline', label: '下架', event })
      continue
    }
    statusById.set(itemId, { key: 'missing', label: 'CDP 已无' })
  }

  // 合成行：offline/sold 事件里、从未进活力列表的商品（Excel 未导出过）
  // 只保留近 30 天的事件，避免把几个月前的历史售出全部算进来
  const RECENT_MS = 30 * 24 * 3600 * 1000
  const latestMs = (() => {
    let max = 0
    for (const event of [...eventById.values(), ...manualSoldById.values()]) {
      const t = Date.parse(String(event.occurred_at || ''))
      if (Number.isFinite(t) && t > max) max = t
    }
    return max
  })()
  const withinRecent = (event) => {
    if (!latestMs) return false
    const t = Date.parse(String(event?.occurred_at || ''))
    if (!Number.isFinite(t)) return false
    return latestMs - t <= RECENT_MS
  }

  const missingExtra = []
  const offlineExtras = []
  const soldExtras = []
  for (const [itemId, baseEvent] of eventById.entries()) {
    if (vitalityIds.has(itemId)) continue
    if (onSaleIds.has(itemId)) continue
    if (repostedOldIds.has(itemId)) continue
    const manualEvent = manualSoldById.get(itemId) || null
    // 手动判定售出优先：即使之后同步到 CDP 的「交易成功」等不可见状态，合成行仍保留
    const effective = manualEvent && (!baseEvent || isNewer(manualEvent, baseEvent)) ? manualEvent : baseEvent
    if (!withinRecent(effective)) continue
    const data = effective?.data || {}
    const isSold = effective?.type === 'sold'
    const manualSold = Boolean(manualEvent) && isSold
    if (isSold && !manualSold && !SOLD_VISIBLE_STATUS.has(String(data.status || ''))) continue
    const meta = metaById.get(itemId) || {}
    const row = {
      itemId,
      title: data.title || meta.title || '',
      price: data.amount || data.price || meta.price || '',
      picUrl: data.picUrl || meta.picUrl || '',
      cdpStatus: { key: isSold ? 'sold' : 'offline', label: isSold ? '售出' : '下架', event: effective },
    }
    missingExtra.push(row)
    if (isSold) soldExtras.push(row)
    else offlineExtras.push(row)
  }

  // 合成行：CDP 在售、但 Excel 尚未导出过的新品（通常 1-2 天后才进 Excel）
  const newCdpItems = []
  if (cdpAvailable) {
    for (const item of cdpItems || []) {
      const itemId = String(item?.itemId || '')
      if (!itemId || vitalityIds.has(itemId)) continue
      const meta = metaById.get(itemId) || {}
      newCdpItems.push({
        itemId,
        title: item.title || meta.title || '',
        price: item.price ?? meta.price ?? '',
        createTime: item.createTime || '',
        picUrl: item.picUrl || meta.picUrl || '',
        newCapture: true,
        repost: (() => {
          const repost = repostNewIds.get(itemId)
          return repost ? { oldItemId: repost.oldItemId, at: repost.occurredAt } : null
        })(),
        cdpStatus: { key: 'onsale', label: '在售' },
      })
    }
  }

  // 活力列表内的缺失（差集），与合成行分开计数
  const missingVitalityCount = cdpAvailable
    ? (items || []).filter((item) => !onSaleIds.has(String(item?.itemId || ''))).length
    : 0
  const missingCount = cdpAvailable ? missingVitalityCount + missingExtra.length : 0

  // 下架/售出拆分计数（重发旧品不算下架，售出优先）
  let offlineVitalityCount = 0
  let soldVitalityCount = 0
  let repostedCount = 0
  for (const status of statusById.values()) {
    if (status.key === 'offline' || status.key === 'missing') offlineVitalityCount += 1
    else if (status.key === 'sold') soldVitalityCount += 1
    else if (status.key === 'reposted') repostedCount += 1
  }
  const offlineCount = cdpAvailable ? offlineVitalityCount + offlineExtras.length : 0
  const soldCount = cdpAvailable ? soldVitalityCount + soldExtras.length : 0

  return {
    cdpAvailable,
    reason,
    onSaleIds,
    statusById,
    cdpCount: onSaleIds.size,
    missingCount,
    missingVitalityCount,
    missingExtra,
    offlineCount,
    soldCount,
    repostedCount,
    offlineExtras,
    soldExtras,
    repostedOldIds,
    repostNewIds,
    newCdpItems,
    newCdpCount: newCdpItems.length,
  }
}
