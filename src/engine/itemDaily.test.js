import { describe, expect, it } from 'vitest'
import { earlySignal, itemDailySeries } from './itemDaily.js'

function daily(days) {
  return { days }
}

function row(itemId, exposure, viewCount = '', payOrder = '') {
  return { itemId, exposure: String(exposure), viewCount: String(viewCount), payOrder: String(payOrder) }
}

describe('itemDailySeries', () => {
  it('returns a numeric series sorted by day', () => {
    const data = daily({
      '2026-12-06': { items: [row('a', 200, 20, 1)] },
      '2026-12-05': { items: [row('a', 100, 10, 0)] },
    })
    expect(itemDailySeries(data, 'a')).toEqual([
      { day: '2026-12-05', exposure: 100, exposurePeople: null, viewCount: 10, viewPeople: null, inquiry: null, payCount: null, payOrder: 0, payAmount: null, conversion: null },
      { day: '2026-12-06', exposure: 200, exposurePeople: null, viewCount: 20, viewPeople: null, inquiry: null, payCount: null, payOrder: 1, payAmount: null, conversion: null },
    ])
  })

  it('returns an empty array for missing data', () => {
    expect(itemDailySeries(null, 'a')).toEqual([])
    expect(itemDailySeries(daily({}), 'a')).toEqual([])
    expect(itemDailySeries(daily({ '2026-12-06': { items: [] } }), 'a')).toEqual([])
  })
})

describe('earlySignal', () => {
  const actionDay = '2026-12-05'

  function build({ baseline = [], effect = [] }) {
    const days = {}
    for (const [day, value] of baseline) {
      days[day] = { items: [row('a', value, value, 0)] }
    }
    for (const [day, value] of effect) {
      days[day] = { items: [row('a', value, value, 1)] }
    }
    return daily(days)
  }

  it('is ready after 2 or more effect days with a full baseline', () => {
    const data = build({
      baseline: [
        ['2026-11-28', 100],
        ['2026-11-29', 100],
        ['2026-11-30', 100],
        ['2026-12-01', 100],
      ],
      effect: [
        ['2026-12-06', 150],
        ['2026-12-07', 150],
      ],
    })
    const signal = earlySignal(data, { itemId: 'a', actionDay })
    expect(signal.status).toBe('ready')
    expect(signal.effectDays).toBe(2)
    expect(signal.baseline.exposure).toBeCloseTo(100)
    expect(signal.effect.exposure).toBeCloseTo(150)
    expect(signal.lift.exposure).toBeCloseTo(0.5)
  })

  it('waits when no effect day has data yet', () => {
    const data = build({
      baseline: [
        ['2026-11-28', 100],
        ['2026-11-29', 100],
        ['2026-11-30', 100],
        ['2026-12-01', 100],
      ],
      effect: [],
    })
    expect(earlySignal(data, { itemId: 'a', actionDay }).status).toBe('waiting')
  })

  it('waits with one effect day', () => {
    const data = build({
      baseline: [
        ['2026-11-28', 100],
        ['2026-11-29', 100],
        ['2026-11-30', 100],
        ['2026-12-01', 100],
      ],
      effect: [['2026-12-06', 150]],
    })
    const signal = earlySignal(data, { itemId: 'a', actionDay })
    expect(signal.status).toBe('waiting')
    expect(signal.effectDays).toBe(1)
  })

  it('is missing when the baseline is too short', () => {
    const data = build({
      baseline: [['2026-12-01', 100]],
      effect: [
        ['2026-12-06', 150],
        ['2026-12-07', 150],
      ],
    })
    expect(earlySignal(data, { itemId: 'a', actionDay }).status).toBe('missing')
  })

  it('ignores effect days outside the 3-day window', () => {
    const data = build({
      baseline: [
        ['2026-11-28', 100],
        ['2026-11-29', 100],
        ['2026-11-30', 100],
        ['2026-12-01', 100],
      ],
      effect: [
        ['2026-12-06', 150],
        ['2026-12-09', 999],
      ],
    })
    const signal = earlySignal(data, { itemId: 'a', actionDay })
    expect(signal.effectDays).toBe(1)
  })
})
