import { describe, expect, it } from 'vitest'
import { buildDailySeries, buildDayEvents, dayContext } from './trend.js'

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
