import { describe, expect, it } from 'vitest'
import {
  RELIST_WINDOW_DAYS,
  mergeRelistCandidates,
  recentDepartedCandidates,
} from './relistCandidates.js'

const NOW = new Date('2026-12-09T18:00:00+08:00')

function event(itemId, type, occurredAt, data = {}) {
  return { item_id: itemId, type, occurred_at: occurredAt, data }
}

describe('recentDepartedCandidates', () => {
  it('近 30 天已下架/已售出进入候选，超期与仍在售的排除', () => {
    const rows = recentDepartedCandidates(
      [
        event('old-offline', 'offline', '2026-11-22T00:00:00+08:00', {
          title: 'TLV 超级剪影 skyline 后期型',
          price: '1120.00',
        }),
        event('old-sold', 'sold', '2026-12-07T11:46:53+08:00', { title: '风火轮 老车', amount: '88' }),
        event('too-old', 'offline', '2026-10-01T00:00:00+08:00', { title: '过期商品' }),
        event('still-listed', 'offline', '2026-12-01T00:00:00+08:00', { title: '仍上架' }),
        event('new-today', 'discovered', '2026-12-09T09:00:00+08:00', { title: '上新不进候选' }),
      ],
      { now: NOW, listedIds: ['still-listed', 'new-today'] },
    )

    expect(RELIST_WINDOW_DAYS).toBe(30)
    expect(rows.map((row) => row.itemId)).toEqual(['old-sold', 'old-offline'])
    expect(rows[1]).toMatchObject({ title: 'TLV 超级剪影 skyline 后期型', price: '1120.00' })
    expect(rows[0].price).toBe('88')
  })

  it('同一商品多次事件只保留最新一条', () => {
    const rows = recentDepartedCandidates(
      [
        event('x', 'sold', '2026-11-09T11:56:49+08:00', { title: '旧标题', amount: '10' }),
        event('x', 'offline', '2026-11-22T00:00:00+08:00', { title: '新标题', price: '20' }),
      ],
      { now: NOW },
    )

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ itemId: 'x', title: '新标题', price: '20', type: 'offline' })
  })
})

describe('mergeRelistCandidates', () => {
  it('既有候选优先，候选池补足，按商品 ID 去重并排除商品自身', () => {
    const merged = mergeRelistCandidates(
      [{ itemId: 'a', title: '疑似旧品' }],
      [
        { itemId: 'a', title: '候选池重复项' },
        { itemId: 'self', title: '待确认商品本身' },
        { itemId: 'b', title: '候选池旧品' },
      ],
      'self',
    )

    expect(merged.map((row) => row.itemId)).toEqual(['a', 'b'])
    expect(merged[0].title).toBe('疑似旧品')
  })
})
