import { describe, expect, it } from 'vitest'
import { daysSince, diagnoseItem, exposureP75 } from './vitality.js'

describe('daysSince', () => {
  it('counts whole days from createTime', () => {
    expect(daysSince('2026-11-29 10:00:00', new Date('2026-12-06T12:00:00'))).toBe(7)
  })

  it('crosses month boundaries', () => {
    expect(daysSince('2026-11-30 23:00:00', new Date('2026-12-02T08:00:00'))).toBe(2)
  })

  it('returns null for empty, invalid or future dates', () => {
    expect(daysSince('', new Date())).toBeNull()
    expect(daysSince('abc', new Date())).toBeNull()
    expect(daysSince('2026-12-07 10:00:00', new Date('2026-12-06T12:00:00'))).toBeNull()
  })
})

describe('exposureP75', () => {
  it('returns the 75th percentile of numeric exposures', () => {
    const items = [10, 20, 30, 40, 50, 60, 70, 80].map((exposure) => ({ exposure }))
    expect(exposureP75(items)).toBeCloseTo(62.5)
  })

  it('ignores missing metrics and invalid values', () => {
    const items = [{ exposure: '100' }, { exposure: '' }, { metricsMissing: true, exposure: '900' }]
    expect(exposureP75(items)).toBe(100)
  })

  it('returns null for empty input', () => {
    expect(exposureP75([])).toBeNull()
  })
})

describe('diagnoseItem', () => {
  const today = new Date('2026-12-06T12:00:00')
  const opts = { ctr: 10, ctrLow: 2, today }

  it('marks metrics-missing items listed at least 7 days as no traffic', () => {
    const item = { metricsMissing: true, createTime: '2026-11-01 10:00:00' }
    expect(diagnoseItem(item, opts)).toEqual({ key: 'no_traffic', label: '7天无曝光' })
  })

  it('marks metrics-missing new items as new observation', () => {
    const item = { metricsMissing: true, createTime: '2026-12-04 10:00:00' }
    expect(diagnoseItem(item, opts)).toEqual({ key: 'new', label: '新品观察' })
  })

  it('prioritises selling over other tags', () => {
    const item = { payCount: '2', exposure: '999', createTime: '2026-12-05 10:00:00' }
    expect(diagnoseItem(item, opts)).toEqual({ key: 'selling', label: '成交中' })
  })

  it('marks items with inquiry as inquiry without deal', () => {
    const item = { payCount: '0', inquiry: '1', exposure: '500', createTime: '2026-11-20 10:00:00' }
    expect(diagnoseItem(item, opts)).toEqual({ key: 'inquiry', label: '有询单未成交' })
  })

  it('marks low CTR only with exposure >= 100 and available threshold', () => {
    const item = { payCount: '0', inquiry: '0', exposure: '500', createTime: '2026-11-20 10:00:00' }
    expect(diagnoseItem(item, { ...opts, ctr: 1, ctrLow: 2 })).toEqual({ key: 'low_ctr', label: '点击率偏低' })
    expect(diagnoseItem(item, { ...opts, ctr: 1, ctrLow: null })).toEqual({ key: 'normal', label: '平稳' })
    expect(diagnoseItem(item, { ...opts, ctr: 3, ctrLow: 2 })).toEqual({ key: 'normal', label: '平稳' })
  })

  it('marks items with exposure below 100 as low exposure', () => {
    const item = { payCount: '0', inquiry: '0', exposure: '80', createTime: '2026-11-20 10:00:00' }
    expect(diagnoseItem(item, opts)).toEqual({ key: 'low_exposure', label: '曝光偏少' })
  })

  it('marks healthy items as normal', () => {
    const item = { payCount: '0', inquiry: '0', exposure: '150', createTime: '2026-11-20 10:00:00' }
    expect(diagnoseItem(item, { ...opts, ctr: 10, ctrLow: 2 })).toEqual({ key: 'normal', label: '平稳' })
  })

  it('returns null for non-items', () => {
    expect(diagnoseItem(null, opts)).toBeNull()
  })
})
