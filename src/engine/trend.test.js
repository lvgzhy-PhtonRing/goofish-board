import { describe, expect, it } from 'vitest'
import {
  buildDailySeries,
  buildDayEvents,
  buildPromoMarks,
  collectItemMeta,
  dayContext,
  soldGroupSummary,
} from './trend.js'

function point(day, value = 100) {
  return {
    day,
    showPv: value,
    showUv: value,
    ipv: value,
    ipvUv: value,
    vstPv: value,
    vstUv: value,
    chatUv: value,
  }
}

describe('buildDailySeries', () => {
  it('fills missing days with null and keeps real zero', () => {
    const series = buildDailySeries(
      [
        { day: '2026-11-26', payload: { showPv: 0, ipv: 10 } },
        { day: '2026-11-28', payload: { showPv: 20, ipv: 30 } },
      ],
      '2026-11-26',
      '2026-11-28',
    )
    expect(series.map((entry) => entry.day)).toEqual([
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
    ])
    expect(series[0].showPv).toBe(0)
    expect(series[1].showPv).toBeNull()
    expect(series[2].showPv).toBe(20)
  })

  it('crosses month boundary', () => {
    const series = buildDailySeries(
      [
        { day: '2026-11-30', payload: { showPv: 1 } },
        { day: '2026-12-01', payload: { showPv: 2 } },
      ],
      '2026-11-30',
      '2026-12-01',
    )
    expect(series.map((entry) => entry.day)).toEqual(['2026-11-30', '2026-12-01'])
  })

  it('maps UTC timestamps to Beijing day', () => {
    const series = buildDailySeries(
      [{ day: '2026-11-22T23:30:00Z', payload: { showPv: 5 } }],
      '2026-11-23',
      '2026-11-23',
    )
    expect(series[0].day).toBe('2026-11-23')
    expect(series[0].showPv).toBe(5)
  })
})

describe('dayContext', () => {
  it('requires at least 4 days for the before average', () => {
    const full = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'].map(
      (day) => point(day),
    )
    expect(dayContext(full, '2026-11-21', '2026-11-30').metrics.showPv.before).toBe(100)

    const three = full.filter((entry) => entry.day !== '2026-11-17')
    expect(dayContext(three, '2026-11-21', '2026-11-30').metrics.showPv.before).toBeNull()
  })

  it('marks waiting when the after window is still in the future', () => {
    const series = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'].map(
      (day) => point(day),
    )
    const context = dayContext(series, '2026-11-21', '2026-11-30')
    expect(context.metrics.showPv.afterState).toBe('waiting')
    expect(context.metrics.showPv.after).toBeNull()
  })
})

describe('buildDayEvents', () => {
  it('groups actions and results by event day', () => {
    const { byDay } = buildDayEvents([
      {
        id: '1',
        type: 'discovered',
        item_id: 'a',
        occurred_at: '2026-11-23T14:40:17+08:00',
        data: { source: 'cdp' },
      },
      {
        id: '2',
        type: 'repost',
        item_id: 'new',
        occurred_at: '2026-11-24T10:00:00+08:00',
        data: { oldItemId: 'old', createTime: '2026-11-20 00:00:00' },
      },
      {
        id: '3',
        type: 'sold',
        item_id: 'b',
        occurred_at: '2026-11-23T10:00:00+08:00',
        data: { orderId: 'o1' },
      },
    ])

    expect(byDay['2026-11-23'].actions).toHaveLength(1)
    expect(byDay['2026-11-23'].results).toHaveLength(1)
    expect(byDay['2026-11-20'].actions).toHaveLength(1)
  })
})


describe('soldGroupSummary（2026-12-02 道奇 ×2 事故回归：合并行不能丢数量）', () => {
  it('counts orders and sums amounts across merged events', () => {
    expect(
      soldGroupSummary([
        { data: { amount: '375.00' } },
        { data: { amount: '375.00' } },
      ]),
    ).toEqual({ count: 2, totalAmount: '750.00' })
  })

  it('returns empty total when no amount present', () => {
    expect(soldGroupSummary([{ data: {} }])).toEqual({ count: 1, totalAmount: '' })
  })

  it('handles single order', () => {
    expect(soldGroupSummary([{ data: { amount: '125.00' } }])).toEqual({
      count: 1,
      totalAmount: '125.00',
    })
  })
})

describe('buildPromoMarks（超级擦亮逐日在擦件数：区间覆盖推导）', () => {
  const series = ['2026-11-21', '2026-11-22', '2026-11-23', '2026-11-28'].map((day) => ({ day }))

  it('区间内每一天都在擦：件数 = 覆盖该日的商品数', () => {
    const bands = [
      {
        type: 'super_polish',
        startDay: '2026-11-21',
        endDay: '2026-11-23',
        itemIds: ['1', '2'],
      },
    ]
    expect(buildPromoMarks(series, bands)).toEqual([
      { day: '2026-11-21', index: 0, type: 'super_polish', count: 2 },
      { day: '2026-11-22', index: 1, type: 'super_polish', count: 2 },
      { day: '2026-11-23', index: 2, type: 'super_polish', count: 2 },
    ])
  })

  it('不同日起始的区间逐日累加，区间外无徽章', () => {
    const bands = [
      {
        type: 'super_polish',
        startDay: '2026-11-21',
        endDay: '2026-11-23',
        itemIds: Array.from({ length: 10 }, (_, i) => String(i)),
      },
      { type: 'super_polish', startDay: '2026-11-22', endDay: '2026-11-22', itemIds: ['a', 'b', 'c'] },
    ]
    const marks = buildPromoMarks(series, bands)
    expect(marks.find((mark) => mark.day === '2026-11-21')?.count).toBe(10)
    expect(marks.find((mark) => mark.day === '2026-11-22')?.count).toBe(13)
    expect(marks.find((mark) => mark.day === '2026-11-23')?.count).toBe(10)
    expect(marks.find((mark) => mark.day === '2026-11-28')).toBeUndefined()
  })

  it('忽略非超级擦亮色带（无忧卖不产逐日徽章）', () => {
    const bands = [
      { type: 'wuyoumai', startDay: '2026-11-21', endDay: '2026-11-23', itemIds: ['1'] },
    ]
    expect(buildPromoMarks(series, bands)).toEqual([])
  })

  it('itemIds 为空或缺失的区间不产徽章（不凭空造数）', () => {
    const bands = [
      { type: 'super_polish', startDay: '2026-11-21', endDay: '2026-11-22', itemIds: [] },
      { type: 'super_polish', startDay: '2026-11-21', endDay: '2026-11-21' },
    ]
    expect(buildPromoMarks(series, bands)).toEqual([])
  })

  it('同一商品多行重叠区间按商品去重（在擦件数不重复计）', () => {
    const bands = [
      { type: 'super_polish', startDay: '2026-11-21', endDay: '2026-11-23', itemIds: ['a'] },
      { type: 'super_polish', startDay: '2026-11-22', endDay: '2026-11-24', itemIds: ['a'] },
      { type: 'super_polish', startDay: '2026-11-22', endDay: '2026-11-22', itemIds: ['b'] },
    ]
    const marks = buildPromoMarks(series, bands)
    expect(marks.find((mark) => mark.day === '2026-11-21')?.count).toBe(1)
    expect(marks.find((mark) => mark.day === '2026-11-22')?.count).toBe(2)
    expect(marks.find((mark) => mark.day === '2026-11-23')?.count).toBe(1)
  })

  it('band 端点超出序列窗口时只统计窗口内的日', () => {
    const bands = [
      { type: 'super_polish', startDay: '2026-11-19', endDay: '2026-11-30', itemIds: ['a', 'b', 'c'] },
    ]
    const marks = buildPromoMarks(series, bands)
    expect(marks.map((mark) => mark.day)).toEqual([
      '2026-11-21',
      '2026-11-22',
      '2026-11-23',
      '2026-11-28',
    ])
    expect(marks.every((mark) => mark.count === 3)).toBe(true)
  })

  it('空序列或空色带返回空数组', () => {
    expect(buildPromoMarks([], [])).toEqual([])
    expect(buildPromoMarks(series, [])).toEqual([])
    expect(buildPromoMarks(null, null)).toEqual([])
  })
})

describe('collectItemMeta（缩略条取不到售出商品图的事故回归）', () => {
  it('indexes both actions and results; actions win, results fill gaps', () => {
    const meta = collectItemMeta(
      [
        { item_id: 'a', data: { title: 'A', picUrl: 'a.jpg' } },
        { item_id: 'b', data: { title: 'B 有标题无图' } },
      ],
      [
        { item_id: 'b', data: { title: 'B', picUrl: 'b.jpg' } },
        { item_id: 'c', data: { title: 'C', picUrl: 'c.jpg' } },
      ],
    )
    expect(meta.get('a')).toEqual({ title: 'A', picUrl: 'a.jpg' })
    expect(meta.get('b')).toEqual({ title: 'B 有标题无图', picUrl: 'b.jpg' })
    expect(meta.get('c')).toEqual({ title: 'C', picUrl: 'c.jpg' })
  })

  it('skips empty entries so later results can fill', () => {
    const meta = collectItemMeta(
      [{ item_id: 'x', data: {} }],
      [{ item_id: 'x', data: { title: 'X', picUrl: 'x.jpg' } }],
    )
    expect(meta.get('x')).toEqual({ title: 'X', picUrl: 'x.jpg' })
  })
})
