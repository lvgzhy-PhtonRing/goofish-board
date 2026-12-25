import { describe, expect, it } from 'vitest'
import { buildVitalityStatus, canMarkSold } from './vitalityStatus.js'

const item = (itemId) => ({ itemId, title: `item ${itemId}`, price: '10.00' })

function shopStatus(ids, complete = true) {
  return { payload: { complete, items: ids.map((itemId) => ({ itemId, title: `cdp ${itemId}` })) } }
}

describe('buildVitalityStatus', () => {
  it('marks on-sale, sold, offline and missing items', () => {
    const items = ['a', 'b', 'c', 'd'].map(item)
    const result = buildVitalityStatus(
      items,
      shopStatus(['a', 'b']),
      [
        { item_id: 'a', type: 'offline', occurred_at: '2026-11-22T00:00:00+08:00', data: { source: 'user' } },
        { item_id: 'c', type: 'sold', occurred_at: '2026-11-22T00:00:00+08:00', data: { source: 'ysp' } },
        { item_id: 'd', type: 'offline', occurred_at: '2026-11-23T00:00:00+08:00', data: { source: 'user' } },
      ],
    )

    expect(result.cdpAvailable).toBe(true)
    expect(result.cdpCount).toBe(2)
    expect(result.missingCount).toBe(2)
    expect(result.statusById.get('a').key).toBe('onsale')
    expect(result.statusById.get('c').key).toBe('sold')
    expect(result.statusById.get('c').label).toBe('售出')
    expect(result.statusById.get('d').key).toBe('offline')
    expect(result.statusById.get('d').event.data.source).toBe('user')
  })

  it('prefers a sold event over an offline event', () => {
    const result = buildVitalityStatus(
      [item('x')],
      shopStatus(['other']),
      [
        { item_id: 'x', type: 'offline', occurred_at: '2026-11-23T00:00:00+08:00', data: {} },
        { item_id: 'x', type: 'sold', occurred_at: '2026-11-22T00:00:00+08:00', data: {} },
      ],
    )

    expect(result.statusById.get('x').key).toBe('sold')
  })

  it('treats an empty snapshot as unavailable instead of marking everything missing', () => {
    const result = buildVitalityStatus(
      [item('a'), item('b')],
      { payload: { complete: true, items: [] } },
      [],
    )

    expect(result.cdpAvailable).toBe(false)
    expect(result.reason).toBe('EMPTY_SNAPSHOT')
    expect(result.missingCount).toBe(0)
    expect(result.statusById.get('a').key).toBe('unknown')
    expect(result.statusById.get('a').label).toBe('—')
    expect(result.statusById.get('b').key).toBe('unknown')
  })

  it('counts CDP items that are not in the vitality payload', () => {
    const result = buildVitalityStatus(
      [item('a')],
      shopStatus(['a', 'new-1', 'new-2']),
      [],
    )

    expect(result.cdpCount).toBe(3)
    expect(result.newCdpCount).toBe(2)
    expect(result.newCdpItems.map((entry) => entry.itemId)).toEqual(['new-1', 'new-2'])
    expect(result.newCdpItems[0].cdpStatus).toEqual({ key: 'onsale', label: '在售' })
    expect(result.newCdpItems[0].newCapture).toBe(true)
    expect(result.missingCount).toBe(0)
  })

  it('fills new CDP item thumbnails from discovered events', () => {
    const result = buildVitalityStatus(
      [item('a')],
      shopStatus(['a', 'new-1']),
      [
        {
          item_id: 'new-1',
          type: 'discovered',
          occurred_at: '2026-12-01T08:30:00+08:00',
          data: { title: '新品', picUrl: 'https://img.alicdn.com/x.jpg' },
        },
      ],
    )

    expect(result.newCdpItems[0].title).toBe('cdp new-1')
    expect(result.newCdpItems[0].picUrl).toBe('https://img.alicdn.com/x.jpg')
  })

  it('fills missing sold row title/price/pic from other events', () => {
    const result = buildVitalityStatus(
      [item('a')],
      shopStatus(['a']),
      [
        {
          item_id: 'sold-1',
          type: 'sold',
          occurred_at: '2026-11-30T19:07:00+08:00',
          data: { status: '待发货', title: '', price: '' },
        },
        {
          item_id: 'sold-1',
          type: 'repost',
          occurred_at: '2026-11-23T14:40:00+08:00',
          data: { title: '风火轮运输车队', price: '68.00', picUrl: 'https://img.alicdn.com/a.jpg' },
        },
      ],
    )

    const row = result.missingExtra.find((entry) => entry.itemId === 'sold-1')
    expect(row.title).toBe('风火轮运输车队')
    expect(row.price).toBe('68.00')
    expect(row.picUrl).toBe('https://img.alicdn.com/a.jpg')
  })

  it('counts paid awaiting-shipment/收货 sold items but not 交易成功 history', () => {
    const result = buildVitalityStatus(
      [item('a')],
      shopStatus(['a']),
      [
        {
          item_id: 'ship',
          type: 'sold',
          occurred_at: '2026-12-01T10:13:00+08:00',
          data: { status: '待发货', title: '待发货商品' },
        },
        {
          item_id: 'recv',
          type: 'sold',
          occurred_at: '2026-12-01T09:00:00+08:00',
          data: { status: '等待买家收货', title: '待收货商品' },
        },
        {
          item_id: 'history',
          type: 'sold',
          occurred_at: '2026-12-01T08:00:00+08:00',
          data: { status: '交易成功', title: '历史订单' },
        },
      ],
    )

    expect(result.missingExtra.map((entry) => entry.itemId).sort()).toEqual(['recv', 'ship'])
  })

  it('does not mark every item as missing when no complete snapshot exists', () => {
    const result = buildVitalityStatus([item('a'), item('b')], null, [])

    expect(result.cdpAvailable).toBe(false)
    expect(result.missingCount).toBe(0)
    expect(result.statusById.get('a').key).toBe('unknown')
    expect(result.statusById.get('b').key).toBe('unknown')
  })
})


describe('下架/售出拆分与重发关联（2026-12-04 需求）', () => {
  it('splits offline and sold counts, including synthesized rows', () => {
    const result = buildVitalityStatus(
      [item('a'), item('b'), item('c')],
      shopStatus(['a']),
      [
        { item_id: 'b', type: 'offline', occurred_at: '2026-12-02T10:00:00+08:00', data: {} },
        { item_id: 'c', type: 'sold', occurred_at: '2026-12-02T11:00:00+08:00', data: { status: '待发货' } },
        { item_id: 'x1', type: 'offline', occurred_at: '2026-12-02T12:00:00+08:00', data: { title: 'X1' } },
        { item_id: 'x2', type: 'sold', occurred_at: '2026-12-02T13:00:00+08:00', data: { title: 'X2', status: '待发货' } },
      ],
    )

    expect(result.offlineCount).toBe(2)
    expect(result.soldCount).toBe(2)
    expect(result.offlineExtras.map((entry) => entry.itemId)).toEqual(['x1'])
    expect(result.soldExtras.map((entry) => entry.itemId)).toEqual(['x2'])
    expect(result.missingCount).toBe(4)
  })

  it('treats a reposted old item as 已重发, not 下架', () => {
    const result = buildVitalityStatus(
      [item('old')],
      shopStatus(['other']),
      [
        { item_id: 'old', type: 'offline', occurred_at: '2026-12-01T10:00:00+08:00', data: {} },
        { item_id: 'new', type: 'repost', occurred_at: '2026-12-02T10:00:00+08:00', data: { oldItemId: 'old' } },
      ],
    )

    expect(result.statusById.get('old').key).toBe('reposted')
    expect(result.statusById.get('old').label).toBe('已重发')
    expect(result.repostedCount).toBe(1)
    expect(result.offlineCount).toBe(0)
  })

  it('keeps sold priority over repost linkage', () => {
    const result = buildVitalityStatus(
      [item('old')],
      shopStatus(['other']),
      [
        { item_id: 'old', type: 'sold', occurred_at: '2026-12-01T10:00:00+08:00', data: {} },
        { item_id: 'new', type: 'repost', occurred_at: '2026-12-02T10:00:00+08:00', data: { matched: 'old' } },
      ],
    )

    expect(result.statusById.get('old').key).toBe('sold')
    expect(result.soldCount).toBe(1)
    expect(result.repostedCount).toBe(0)
  })

  it('shows a reposted new item in sold extras when it sells', () => {
    const result = buildVitalityStatus(
      [item('a')],
      shopStatus(['a']),
      [
        { item_id: 'old1', type: 'offline', occurred_at: '2026-11-30T10:00:00+08:00', data: {} },
        { item_id: 'new1', type: 'repost', occurred_at: '2026-12-01T10:00:00+08:00', data: { oldItemId: 'old1' } },
        { item_id: 'new1', type: 'sold', occurred_at: '2026-12-02T10:00:00+08:00', data: { status: '待发货', title: '新品' } },
      ],
    )

    expect(result.soldExtras.map((entry) => entry.itemId)).toEqual(['new1'])
    expect(result.offlineCount).toBe(0)
    expect(result.missingExtra.map((entry) => entry.itemId)).toEqual(['new1'])
  })
})

describe('手动判定售出', () => {
  it('keeps manually sold synthetic rows visible in sold extras', () => {
    const result = buildVitalityStatus([item('a')], shopStatus(['a']), [
      { item_id: 'x', type: 'offline', occurred_at: '2026-12-21T10:00:00+08:00', data: { title: 'X' } },
      { item_id: 'x', type: 'sold', occurred_at: '2026-12-22T10:00:00+08:00', data: { title: 'X', source: 'user' } },
    ])
    expect(result.soldExtras.map((entry) => entry.itemId)).toEqual(['x'])
    expect(result.offlineExtras).toEqual([])
    expect(result.soldCount).toBe(1)
    expect(result.offlineCount).toBe(0)
  })

  it('still hides non-manual sold extras without a visible platform status', () => {
    const result = buildVitalityStatus([item('a')], shopStatus(['a']), [
      { item_id: 'y', type: 'sold', occurred_at: '2026-12-22T10:00:00+08:00', data: { source: 'cdp' } },
    ])
    expect(result.soldExtras).toEqual([])
    expect(result.soldCount).toBe(0)
  })

  it('allows marking only offline and missing items as sold', () => {
    expect(canMarkSold({ key: 'offline' })).toBe(true)
    expect(canMarkSold({ key: 'missing' })).toBe(true)
    for (const key of ['onsale', 'sold', 'reposted', 'unknown']) {
      expect(canMarkSold({ key })).toBe(false)
    }
    expect(canMarkSold(null)).toBe(false)
  })

  it('keeps a manually sold synthetic row when a newer platform sold event arrives', () => {
    const result = buildVitalityStatus([item('a')], shopStatus(['a']), [
      { item_id: 'x', type: 'sold', occurred_at: '2026-12-22T10:00:00+08:00', data: { title: 'X', source: 'user' } },
      { item_id: 'x', type: 'sold', occurred_at: '2026-12-22T11:00:00+08:00', data: { title: 'X', status: '交易成功' } },
    ])
    expect(result.soldExtras.map((entry) => entry.itemId)).toEqual(['x'])
    expect(result.soldCount).toBe(1)
  })

  it('compares occurred_at by time, not string, when offsets differ', () => {
    const result = buildVitalityStatus([item('x')], shopStatus(['other']), [
      { item_id: 'x', type: 'sold', occurred_at: '2026-12-22T02:00:00.000Z', data: { source: 'user', title: '手动' } },
      { item_id: 'x', type: 'sold', occurred_at: '2026-12-22T09:30:00+08:00', data: { status: '交易成功', title: 'CDP' } },
    ])
    expect(result.statusById.get('x').event.data.source).toBe('user')
  })
})

describe('重发新 ID', () => {
  it('marks a reposted new CDP item instead of treating it as a new capture', () => {
    const result = buildVitalityStatus([item('a')], shopStatus(['new1', 'a']), [
      { item_id: 'new1', type: 'repost', occurred_at: '2026-12-24T10:00:00+08:00', data: { oldItemId: 'old1', matched: 'old1' } },
    ])
    const row = result.newCdpItems.find((entry) => entry.itemId === 'new1')
    expect(row.repost).toEqual({ oldItemId: 'old1', at: '2026-12-24T10:00:00+08:00' })
    expect(result.repostNewIds.get('new1')).toEqual({ oldItemId: 'old1', occurredAt: '2026-12-24T10:00:00+08:00' })
  })

  it('marks an already exported reposted item on the onsale status', () => {
    const result = buildVitalityStatus([item('new1')], shopStatus(['new1']), [
      { item_id: 'new1', type: 'repost', occurred_at: '2026-12-24T10:00:00+08:00', data: { oldItemId: 'old1' } },
    ])
    expect(result.statusById.get('new1').repost).toEqual({ oldItemId: 'old1', at: '2026-12-24T10:00:00+08:00' })
  })

  it('leaves ordinary new CDP items with repost = null', () => {
    const result = buildVitalityStatus([item('a')], shopStatus(['new2', 'a']), [])
    expect(result.newCdpItems.find((entry) => entry.itemId === 'new2').repost).toBeNull()
  })
})
