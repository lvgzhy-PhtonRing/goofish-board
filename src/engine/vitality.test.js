import { describe, expect, it } from 'vitest'
import {
  daysSince,
  diagnoseItem,
  exposureP75,
  lifecycleInfo,
  preTerminalMetrics,
  timeMs,
} from './vitality.js'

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

  it('uses the Beijing calendar day for UTC timestamps crossing midnight', () => {
    expect(daysSince('2026-11-29', '2026-11-29T16:00:00Z')).toBe(1)
  })
})

describe('timeMs', () => {
  it('parses naive Beijing timestamps and UTC timestamps', () => {
    expect(timeMs('2026-11-29 17:57:28')).toBe(Date.parse('2026-11-29T17:57:28+08:00'))
    expect(timeMs('2026-11-29T16:00:00Z')).toBe(Date.parse('2026-11-30T00:00:00+08:00'))
  })

  it('returns null for empty or invalid values', () => {
    expect(timeMs('')).toBeNull()
    expect(timeMs('not-a-date')).toBeNull()
  })
})

describe('lifecycleInfo', () => {
  const row = (itemId, exposure = '100', viewCount = '10') => ({ itemId, exposure, viewCount })
  const snap = (windowEnd, itemId = 'i1', windowStart = '2026-11-22') => ({
    window_start: windowStart,
    window_end: windowEnd,
    payload: { rows: [row(itemId)] },
  })

  it('computes exact terminal and listing days when createTime exists', () => {
    const item = {
      createTime: '2026-12-01 08:24:42',
      cdpStatus: { event: { occurred_at: '2026-12-05 05:31:51' } },
    }
    const result = lifecycleInfo(item, { today: '2026-12-16', snapshots: [] })
    expect(result).toEqual({
      terminalTime: '2026-12-05 05:31:51',
      terminalDays: 11,
      listingDays: 4,
      listingEstimated: false,
      basisDay: null,
    })
  })

  it('estimates listing days from the earliest pre-event snapshot with Beijing day boundaries', () => {
    const item = {
      itemId: 'i1',
      cdpStatus: { event: { occurred_at: '2026-12-14T16:30:00Z' } },
    }
    const snapshots = [
      snap('2026-11-28', 'i1', '2026-11-22'),
      snap('2026-12-14', 'i1', '2026-12-08'),
      snap('2026-12-16', 'i1', '2026-12-10'),
    ]
    const result = lifecycleInfo(item, { today: '2026-12-16', snapshots })
    expect(result.listingDays).toBe(17)
    expect(result.listingEstimated).toBe(true)
    expect(result.basisDay).toBe('2026-11-28')
  })

  it('returns null listing days when both createTime and snapshots are missing', () => {
    const item = { cdpStatus: { event: { occurred_at: '2026-12-10 10:00:00' } } }
    const result = lifecycleInfo(item, { today: '2026-12-16', snapshots: [] })
    expect(result.listingDays).toBeNull()
    expect(result.listingEstimated).toBe(false)
    expect(result.basisDay).toBeNull()
    expect(result.terminalDays).toBe(6)
  })

  it('treats items without a terminal event as on sale', () => {
    const item = { createTime: '2026-12-10 10:00:00' }
    const result = lifecycleInfo(item, { today: '2026-12-16', snapshots: [] })
    expect(result).toEqual({
      terminalTime: null,
      terminalDays: null,
      listingDays: 6,
      listingEstimated: false,
      basisDay: null,
    })
  })

  it('returns unknown durations for missing/reposted items without a terminal event', () => {
    for (const key of ['missing', 'reposted', 'offline', 'sold']) {
      const item = { createTime: '2026-12-01 10:00:00', cdpStatus: { key } }
      expect(lifecycleInfo(item, { today: '2026-12-16', snapshots: [] })).toEqual({
        terminalTime: null,
        terminalDays: null,
        listingDays: null,
        listingEstimated: false,
        basisDay: null,
      })
    }
  })
})

describe('preTerminalMetrics', () => {
  const snapshot = (windowEnd, rows, windowStart = '2026-12-08') => ({
    window_start: windowStart,
    window_end: windowEnd,
    payload: { rows },
  })

  it('picks the latest snapshot on or before the terminal day and ignores later snapshots', () => {
    const snapshots = [
      snapshot('2026-12-07', [{ itemId: 'x', exposure: '100', viewCount: '10' }], '2026-12-01'),
      snapshot('2026-12-14', [{ itemId: 'x', exposure: '200', viewCount: '50' }], '2026-12-08'),
      snapshot('2026-12-15', [{ itemId: 'x', exposure: '999', viewCount: '99' }], '2026-12-09'),
    ]
    const result = preTerminalMetrics(snapshots, 'x', '2026-12-14 23:00:00')
    expect(result).toEqual({
      exposure: 200,
      viewCount: 50,
      ctr: 25,
      windowStart: '2026-12-08',
      windowEnd: '2026-12-14',
    })
  })

  it('returns null metrics when the snapshot exposure is blank', () => {
    const snapshots = [snapshot('2026-12-14', [{ itemId: 'x', exposure: '', viewCount: '5' }])]
    const result = preTerminalMetrics(snapshots, 'x', '2026-12-15 10:00:00')
    expect(result.exposure).toBeNull()
    expect(result.ctr).toBeNull()
  })

  it('returns null when no pre-event snapshot contains the item', () => {
    const snapshots = [
      snapshot('2026-12-16', [{ itemId: 'x', exposure: '100', viewCount: '10' }]),
      snapshot('2026-12-14', [{ itemId: 'other', exposure: '100', viewCount: '10' }]),
    ]
    expect(preTerminalMetrics(snapshots, 'x', '2026-12-14 10:00:00')).toBeNull()
  })

  it('includes a snapshot on the Beijing day of a UTC terminal timestamp', () => {
    const snapshots = [snapshot('2026-12-15', [{ itemId: 'b', exposure: '10', viewCount: '2' }])]
    const result = preTerminalMetrics(snapshots, 'b', '2026-12-14T16:30:00Z')
    expect(result.exposure).toBe(10)
    expect(result.ctr).toBe(20)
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
