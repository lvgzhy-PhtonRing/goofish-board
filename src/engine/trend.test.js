import { describe, expect, it } from 'vitest'
import {
  afterWindow,
  attributionActions,
  buildDailySeries,
  buildDayEvents,
  changeDisplay,
  collectItemMeta,
  dayContext,
  mergePromoBands,
  pickDefaultDay,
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

  it('exposes the after window for display', () => {
    const series = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'].map(
      (day) => point(day),
    )
    const context = dayContext(series, '2026-11-21', '2026-11-30')
    expect(context.afterWindow).toEqual({
      start: '2026-11-22',
      end: '2026-11-28',
      expected: '2026-11-29',
    })
  })

  it('computes current-vs-before change even while the after window is waiting', () => {
    const series = [
      ...['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'].map((day) => point(day, 100)),
      point('2026-11-21', 90),
    ]
    const context = dayContext(series, '2026-11-21', '2026-11-30')
    expect(context.metrics.showPv.current).toBe(90)
    expect(context.metrics.showPv.before).toBe(100)
    expect(context.metrics.showPv.currentChange).toBeCloseTo(-0.1)
    expect(context.metrics.showPv.change).toBeNull()
    expect(context.metrics.showPv.afterState).toBe('waiting')
  })

  it('returns null currentChange when current or before is missing or before is zero', () => {
    const noCurrent = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'].map((day) =>
      point(day, 100),
    )
    expect(dayContext(noCurrent, '2026-11-21', '2026-11-30').metrics.showPv.currentChange).toBeNull()

    const zeroBefore = [
      ...['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'].map((day) => point(day, 0)),
      point('2026-11-21', 10),
    ]
    expect(dayContext(zeroBefore, '2026-11-21', '2026-11-30').metrics.showPv.currentChange).toBeNull()
  })
})

describe('changeDisplay', () => {
  it('formats rise and fall with arrow and signed percent', () => {
    expect(changeDisplay(0.1234)).toEqual({ direction: 'up', text: '↑ +12.3%' })
    expect(changeDisplay(-0.054)).toEqual({ direction: 'down', text: '↓ -5.4%' })
  })

  it('formats zero and missing changes', () => {
    expect(changeDisplay(0)).toEqual({ direction: 'flat', text: '→ 0.0%' })
    expect(changeDisplay(null)).toEqual({ direction: '', text: '—' })
    expect(changeDisplay(undefined)).toEqual({ direction: '', text: '—' })
  })
})

describe('afterWindow', () => {
  it('returns the 7-day window after the action day and the expected capture day', () => {
    expect(afterWindow('2026-11-30')).toEqual({
      start: '2026-12-01',
      end: '2026-12-07',
      expected: '2026-12-08',
    })
  })

  it('crosses month and year boundaries', () => {
    expect(afterWindow('2026-12-30')).toEqual({
      start: '2026-12-31',
      end: '2027-01-06',
      expected: '2027-01-07',
    })
  })

  it('returns null for an invalid day', () => {
    expect(afterWindow('')).toBeNull()
    expect(afterWindow('abc')).toBeNull()
  })
})

describe('pickDefaultDay', () => {
  it('prefers the latest day with metrics', () => {
    expect(pickDefaultDay(['2026-12-06'], '2026-12-05')).toBe('2026-12-05')
  })

  it('falls back to the latest event day when no metrics exist', () => {
    expect(pickDefaultDay(['2026-12-05', '2026-12-06'], null)).toBe('2026-12-06')
  })

  it('returns an empty string when both are empty', () => {
    expect(pickDefaultDay([], null)).toBe('')
  })
})

describe('derived metrics', () => {
  it('computes conversion rates from the daily payload', () => {
    const series = buildDailySeries(
      [
        {
          day: '2026-12-05',
          payload: {
            showPv: 1000,
            ipv: 100,
            chatUv: 5,
            vstUv: 50,
            payByrCnt: 2,
            payOrdCnt: 4,
            rfdOrdCnt: 1,
            payAmt: 800,
          },
        },
      ],
      '2026-12-05',
      '2026-12-05',
    )
    expect(series[0].ctr).toBeCloseTo(0.1)
    expect(series[0].chatRate).toBeCloseTo(0.1)
    expect(series[0].payConv).toBeCloseTo(0.04)
    expect(series[0].aov).toBeCloseTo(200)
    expect(series[0].refundRate).toBeCloseTo(0.25)
  })

  it('returns null when the divisor is zero', () => {
    const series = buildDailySeries(
      [
        {
          day: '2026-12-05',
          payload: { showPv: 0, ipv: 0, vstUv: 0, payOrdCnt: 0 },
        },
      ],
      '2026-12-05',
      '2026-12-05',
    )
    expect(series[0].ctr).toBeNull()
    expect(series[0].chatRate).toBeNull()
    expect(series[0].payConv).toBeNull()
    expect(series[0].aov).toBeNull()
    expect(series[0].refundRate).toBeNull()
  })

  it('includes derived metrics in dayContext averages', () => {
    const series = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'].map(
      (day) => ({ ...point(day), ctr: 0.1 }),
    )
    expect(dayContext(series, '2026-11-21', '2026-11-30').metrics.ctr.before).toBeCloseTo(0.1)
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
    // 重发按记录日（occurred_at）归属，不看 createTime
    expect(byDay['2026-11-24'].actions).toHaveLength(1)
  })

  it('treats relisted as a day action', () => {
    const { byDay } = buildDayEvents([
      {
        id: 'r1',
        type: 'relisted',
        item_id: 'a',
        occurred_at: '2026-12-12T10:00:00+08:00',
        data: {},
      },
    ])

    expect(byDay['2026-12-12'].actions).toHaveLength(1)
  })
})


describe('attributionActions（relisted 不进归因卡片，但保留在当日摘要）', () => {
  it('drops relisted while keeping price_change', () => {
    const actions = [
      { type: 'relisted', item_id: 'a' },
      { type: 'price_change', item_id: 'b' },
      { type: 'discovered', item_id: 'c' },
    ]

    expect(attributionActions(actions).map((event) => event.type)).toEqual([
      'price_change',
      'discovered',
    ])
    // 不修改输入数组：摘要仍用原始 actions 渲染「重新上架 N 件」
    expect(actions).toHaveLength(3)
  })

  it('tolerates empty input', () => {
    expect(attributionActions()).toEqual([])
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

describe('mergePromoBands（超级擦亮色带合并：相同区间并一条，件数按商品去重）', () => {
  it('相同起止区间的多行合并为一条，itemIds 去重', () => {
    const bands = Array.from({ length: 10 }, (_, i) => ({
      type: 'super_polish',
      startDay: '2026-11-21',
      endDay: '2026-11-27',
      itemIds: [String(i)],
    }))
    bands.push({
      type: 'super_polish',
      startDay: '2026-11-21',
      endDay: '2026-11-27',
      itemIds: ['0'], // 与已有行重复的商品
    })
    const merged = mergePromoBands(bands)
    const polish = merged.filter((band) => band.type === 'super_polish')
    expect(polish).toHaveLength(1)
    expect(polish[0].itemIds).toHaveLength(10)
    expect(polish[0].startDay).toBe('2026-11-21')
    expect(polish[0].endDay).toBe('2026-11-27')
  })

  it('不同区间保持独立（不去并不同起止的行）', () => {
    const bands = [
      { type: 'super_polish', startDay: '2026-11-21', endDay: '2026-11-27', itemIds: ['a'] },
      { type: 'super_polish', startDay: '2026-11-22', endDay: '2026-11-28', itemIds: ['b'] },
    ]
    expect(mergePromoBands(bands)).toHaveLength(2)
  })

  it('非超级擦亮色带原样保留', () => {
    const wuyoumai = { type: 'wuyoumai', startDay: '2026-11-21', endDay: '2026-11-23', itemIds: ['1'] }
    expect(mergePromoBands([wuyoumai])).toEqual([wuyoumai])
  })

  it('空输入返回空数组', () => {
    expect(mergePromoBands([])).toEqual([])
    expect(mergePromoBands(null)).toEqual([])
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
