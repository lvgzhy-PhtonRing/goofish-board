import { describe, expect, it } from 'vitest'
import { compare } from './attribution.js'

const ACTION = { itemId: 'a', occurredAt: '2026-11-20T10:00:00+08:00', type: 'edit' }
const NOW = new Date('2026-11-28T10:00:00+08:00')

function row(itemId, exposure, extra = {}) {
  return {
    itemId,
    exposure,
    exposurePeople: exposure,
    viewCount: exposure,
    viewPeople: exposure,
    inquiry: 0,
    ...extra,
  }
}

function snapshot(windowStart, windowEnd, rows) {
  return { windowStart, windowEnd, rows }
}

const baseline = snapshot('2026-11-12', '2026-11-18', [
  row('a', 100),
  row('c1', 200),
  row('c2', 200),
  row('c3', 200),
  row('c4', 200),
  row('c5', 200),
])
const effect = snapshot('2026-11-21', '2026-11-27', [
  row('a', 180),
  row('c1', 240),
  row('c2', 240),
  row('c3', 240),
  row('c4', 240),
  row('c5', 240),
])

describe('compare', () => {
  it('computes expected/delta/lift with control correction', () => {
    const result = compare({
      action: ACTION,
      snapshots: [baseline, effect],
      today: NOW,
    })

    expect(result.status).toBe('comparable')
    expect(result.lowControl).toBe(false)
    expect(result.controlIds).toHaveLength(5)
    const exposure = result.metrics.exposure
    expect(exposure.base).toBe(100)
    expect(exposure.effect).toBe(180)
    expect(exposure.expected).toBeCloseTo(120, 6)
    expect(exposure.delta).toBeCloseTo(60, 6)
    expect(exposure.lift).toBeCloseTo(0.5, 6)
  })

  it('marks lowControl with fewer than 5 controls', () => {
    const smallBaseline = snapshot('2026-11-12', '2026-11-18', [
      row('a', 100),
      row('c1', 200),
      row('c2', 200),
      row('c3', 200),
      row('c4', 200),
    ])
    const smallEffect = snapshot('2026-11-21', '2026-11-27', [
      row('a', 180),
      row('c1', 240),
      row('c2', 240),
      row('c3', 240),
      row('c4', 240),
    ])

    const result = compare({ action: ACTION, snapshots: [smallBaseline, smallEffect], today: NOW })

    expect(result.lowControl).toBe(true)
    expect(result.metrics.exposure.expected).toBeNull()
    expect(result.metrics.exposure.lift).toBeNull()
  })

  it('returns missing without baseline', () => {
    const result = compare({ action: ACTION, snapshots: [effect], today: NOW })
    expect(result.status).toBe('missing')
    expect(result.reason).toBe('NO_BASELINE')
  })

  it('returns waiting when effect snapshot may still arrive', () => {
    const result = compare({
      action: { ...ACTION, occurredAt: '2026-11-26T10:00:00+08:00' },
      snapshots: [snapshot('2026-11-20', '2026-11-25', [row('a', 100)])],
      today: NOW,
    })
    expect(result.status).toBe('waiting')
  })

  it('returns missing when effect window has passed', () => {
    const result = compare({
      action: { ...ACTION, occurredAt: '2026-11-01T10:00:00+08:00' },
      snapshots: [snapshot('2026-10-20', '2026-10-26', [row('a', 100)])],
      today: NOW,
    })
    expect(result.status).toBe('missing')
    expect(result.reason).toBe('NO_EFFECT')
  })

  it('marks mixed when another action overlaps the window', () => {
    const result = compare({
      action: ACTION,
      snapshots: [baseline, effect],
      allActions: [ACTION, { itemId: 'a', occurredAt: '2026-11-23T10:00:00+08:00', type: 'price_change' }],
      today: NOW,
    })
    expect(result.status).toBe('mixed')
  })

  it('ignores revoked actions when checking mixed', () => {
    const result = compare({
      action: ACTION,
      snapshots: [baseline, effect],
      allActions: [
        ACTION,
        { itemId: 'a', occurredAt: '2026-11-23T10:00:00+08:00', type: 'price_change', revoked: true },
      ],
      today: NOW,
    })
    expect(result.status).toBe('comparable')
  })

  it('returns null lift when baseline is zero', () => {
    const zeroBase = snapshot('2026-11-12', '2026-11-18', [
      row('a', 0),
      row('c1', 100),
      row('c2', 100),
      row('c3', 100),
      row('c4', 100),
      row('c5', 100),
    ])
    const zeroEffect = snapshot('2026-11-21', '2026-11-27', [
      row('a', 50),
      row('c1', 200),
      row('c2', 200),
      row('c3', 200),
      row('c4', 200),
      row('c5', 200),
    ])

    const result = compare({ action: ACTION, snapshots: [zeroBase, zeroEffect], today: NOW })

    expect(result.metrics.exposure.expected).toBe(0)
    expect(result.metrics.exposure.lift).toBeNull()
  })

  it('reports negative delta when effect is below expectation', () => {
    const weakEffect = snapshot('2026-11-21', '2026-11-27', [
      row('a', 90),
      row('c1', 240),
      row('c2', 240),
      row('c3', 240),
      row('c4', 240),
      row('c5', 240),
    ])
    const result = compare({ action: ACTION, snapshots: [baseline, weakEffect], today: NOW })

    expect(result.metrics.exposure.delta).toBeLessThan(0)
  })

  it('does not use a baseline snapshot ending on the action day', () => {
    const result = compare({
      action: { itemId: 'a', occurredAt: '2026-11-29T10:00:00+08:00', type: 'edit' },
      snapshots: [
        snapshot('2026-11-23', '2026-11-29', [row('a', 100)]),
        snapshot('2026-11-30', '2026-12-06', [row('a', 180)]),
      ],
      today: new Date('2026-12-07T10:00:00+08:00'),
    })
    expect(result.status).toBe('missing')
    expect(result.reason).toBe('NO_BASELINE')
  })

  it('does not use an effect snapshot starting on the action day', () => {
    const result = compare({
      action: { itemId: 'a', occurredAt: '2026-11-30T07:00:00+08:00', type: 'edit' },
      snapshots: [
        snapshot('2026-11-23', '2026-11-29', [row('a', 100)]),
        snapshot('2026-11-30', '2026-12-06', [row('a', 180)]),
      ],
      today: new Date('2026-12-07T10:00:00+08:00'),
    })
    expect(result.status).not.toBe('comparable')
  })

  it('keeps missing target values as null', () => {
    const base = snapshot('2026-11-12', '2026-11-18', [
      row('a', null),
      row('c1', 200),
      row('c2', 200),
      row('c3', 200),
      row('c4', 200),
      row('c5', 200),
    ])
    const eff = snapshot('2026-11-21', '2026-11-27', [
      row('a', 50),
      row('c1', 240),
      row('c2', 240),
      row('c3', 240),
      row('c4', 240),
      row('c5', 240),
    ])
    const result = compare({ action: ACTION, snapshots: [base, eff], today: NOW })

    expect(result.metrics.exposure.base).toBeNull()
    expect(result.metrics.exposure.effect).toBe(50)
    expect(result.metrics.exposure.expected).toBeNull()
    expect(result.metrics.exposure.delta).toBeNull()
    expect(result.metrics.exposure.lift).toBeNull()
  })

  it('counts controls per metric and flags low control', () => {
    const base = snapshot('2026-11-12', '2026-11-18', [
      row('a', 100),
      row('c1', 200, { inquiry: 5 }),
      row('c2', 200, { inquiry: 5 }),
      row('c3', 200, { inquiry: 5 }),
      row('c4', 200, { inquiry: 5 }),
      row('c5', 200, { inquiry: 5 }),
    ])
    const eff = snapshot('2026-11-21', '2026-11-27', [
      row('a', 180),
      row('c1', 240, { inquiry: 8 }),
      row('c2', 240, { inquiry: 8 }),
      row('c3', 240, { inquiry: 8 }),
      row('c4', 240, { inquiry: null }),
      row('c5', 240, { inquiry: null }),
    ])
    const result = compare({ action: ACTION, snapshots: [base, eff], today: NOW })

    expect(result.metrics.inquiry.controlCount).toBe(3)
    expect(result.metrics.inquiry.lowControl).toBe(true)
    expect(result.metrics.inquiry.expected).toBeNull()
    expect(result.metrics.exposure.controlCount).toBe(5)
    expect(result.metrics.exposure.lowControl).toBe(false)
  })

  it('uses old-item baseline and new-item effect for repost', () => {
    const oldBase = snapshot('2026-11-12', '2026-11-18', [
      row('old', 100),
      row('c1', 200),
      row('c2', 200),
      row('c3', 200),
      row('c4', 200),
      row('c5', 200),
    ])
    const newEffect = snapshot('2026-11-21', '2026-11-27', [
      row('new', 180),
      row('c1', 240),
      row('c2', 240),
      row('c3', 240),
      row('c4', 240),
      row('c5', 240),
    ])
    const repostAction = {
      itemId: 'new',
      oldItemId: 'old',
      occurredAt: '2026-11-20T10:00:00+08:00',
      type: 'repost',
    }
    const result = compare({
      action: repostAction,
      snapshots: [oldBase, newEffect],
      allActions: [
        repostAction,
        { itemId: 'old', type: 'offline', occurredAt: '2026-11-19T10:00:00+08:00' },
      ],
      today: NOW,
    })

    expect(result.status).toBe('comparable')
    expect(result.metrics.exposure.base).toBe(100)
    expect(result.metrics.exposure.effect).toBe(180)
    expect(result.baseline).toEqual({ start: '2026-11-12', end: '2026-11-18' })
  })

  it('does not treat same-day same-item actions as mixed', () => {
    const result = compare({
      action: ACTION,
      snapshots: [baseline, effect],
      allActions: [
        ACTION,
        { itemId: 'a', occurredAt: '2026-11-20T10:00:00+08:00', type: 'price_change' },
      ],
      today: NOW,
    })

    expect(result.status).toBe('comparable')
  })

  it('marks mixed when a polish report covers the item', () => {
    const result = compare({
      action: ACTION,
      snapshots: [baseline, effect],
      promotions: [{ item_ids: ['a'], startDay: '2026-11-20', endDay: '2026-11-24' }],
      today: NOW,
    })
    expect(result.status).toBe('mixed')
  })

  it('excludes polish report items from controls', () => {
    const result = compare({
      action: ACTION,
      snapshots: [baseline, effect],
      promotions: [{ item_ids: ['c1'], startDay: '2026-11-20', endDay: '2026-11-24' }],
      today: NOW,
    })
    expect(result.controlIds).not.toContain('c1')
  })

  it('returns INVALID_ACTION without action time', () => {
    const result = compare({
      action: { itemId: 'a' },
      snapshots: [baseline, effect],
      today: NOW,
    })
    expect(result.status).toBe('missing')
    expect(result.reason).toBe('INVALID_ACTION')
  })

  it('returns ITEM_NOT_IN_SNAPSHOT when the target row is missing', () => {
    const result = compare({
      action: ACTION,
      snapshots: [
        snapshot('2026-11-12', '2026-11-18', [row('c1', 200)]),
        snapshot('2026-11-21', '2026-11-27', [row('a', 180), row('c1', 240)]),
      ],
      today: NOW,
    })
    expect(result.status).toBe('missing')
    expect(result.reason).toBe('ITEM_NOT_IN_SNAPSHOT')
  })
})
