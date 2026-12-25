import { describe, expect, it } from 'vitest'
import {
  TIME_KEYS,
  buildVitalityRow,
  filterVitalityRows,
  mergeVitalityRows,
  sortVitalityRows,
  vitalityCellTitle,
  vitalityCellValue,
} from './vitalityRows.js'

const snap = (windowEnd, rows, windowStart = '2026-12-08') => ({
  window_start: windowStart,
  window_end: windowEnd,
  payload: { rows },
})

describe('TIME_KEYS', () => {
  it('contains the three time columns', () => {
    expect([...TIME_KEYS].sort()).toEqual(['createTime', 'stageTime', 'terminalTime'])
  })
})

describe('mergeVitalityRows', () => {
  it('dedupes by itemId and marks generated rows metricsMissing when status is available', () => {
    const result = mergeVitalityRows({
      base: [{ itemId: 'a', title: 'base' }],
      newRows: [{ itemId: 'b', title: 'new' }],
      extras: [
        { itemId: 'c', title: 'extra' },
        { itemId: 'a', title: 'dup' },
      ],
      statusAvailable: true,
    })
    expect(result.map((row) => row.itemId)).toEqual(['a', 'b', 'c'])
    expect(result.find((row) => row.itemId === 'a').title).toBe('base')
    expect(result.find((row) => row.itemId === 'b').metricsMissing).toBe(true)
    expect(result.find((row) => row.itemId === 'c').metricsMissing).toBe(true)
  })

  it('drops generated rows when status is unavailable', () => {
    const result = mergeVitalityRows({
      base: [{ itemId: 'a' }],
      newRows: [{ itemId: 'b' }],
      extras: [{ itemId: 'c' }],
      statusAvailable: false,
    })
    expect(result.map((row) => row.itemId)).toEqual(['a'])
  })
})

describe('filterVitalityRows', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((itemId) => ({ itemId }))
  const statusById = new Map([
    ['a', { key: 'onsale' }],
    ['b', { key: 'offline' }],
    ['c', { key: 'sold' }],
    ['d', { key: 'missing' }],
    ['e', { key: 'reposted' }],
  ])
  const onSaleIds = new Set(['a'])

  it('filters rows by lifecycle tab groups', () => {
    expect(filterVitalityRows(rows, 'all', { onSaleIds, statusById }).map((r) => r.itemId)).toEqual([
      'a', 'b', 'c', 'd', 'e',
    ])
    expect(filterVitalityRows(rows, 'onsale', { onSaleIds, statusById }).map((r) => r.itemId)).toEqual(['a'])
    expect(filterVitalityRows(rows, 'offline', { onSaleIds, statusById }).map((r) => r.itemId)).toEqual(['b', 'd'])
    expect(filterVitalityRows(rows, 'sold', { onSaleIds, statusById }).map((r) => r.itemId)).toEqual(['c'])
  })
})

describe('buildVitalityRow', () => {
  it('enriches an on-sale row with current metrics and diagnosis', () => {
    const item = {
      itemId: 'on',
      title: 'On',
      createTime: '2026-11-20 10:00:00',
      exposure: '200',
      viewCount: '20',
      inquiry: '1',
      payCount: '0',
    }
    const statusById = new Map([['on', { key: 'onsale', label: '在售' }]])
    const row = buildVitalityRow(item, {
      statusById,
      snapshots: [],
      ctrLow: 2,
      today: '2026-12-16',
    })
    expect(row.exposure).toBe('200')
    expect(row.ctr).toBe(10)
    expect(row.metricsMissing).toBe(false)
    expect(row.stageTime).toBe('2026-11-20 10:00:00')
    expect(row.listingDays).toBe(26)
    expect(row.stageDays).toBe(26)
    expect(row.diagnostic?.key).toBe('inquiry')
    expect(row.statusLabel).toBe('在售')
  })

  it('keeps the real diagnosis for a reposted item that is already selling', () => {
    const item = {
      itemId: 'rp',
      title: 'Repost',
      createTime: '2026-12-14 10:00:00',
      exposure: '200',
      viewCount: '20',
      inquiry: '0',
      payCount: '1',
      repost: { oldItemId: 'old', at: '2026-12-13 10:00:00' },
    }
    const row = buildVitalityRow(item, {
      statusById: new Map([['rp', { key: 'onsale', label: '在售' }]]),
      snapshots: [],
      ctrLow: 2,
      today: '2026-12-16',
    })
    expect(row.diagnostic?.key).toBe('selling')
  })

  it('uses pre-terminal snapshot metrics instead of current metrics for offline rows', () => {
    const item = {
      itemId: 'off',
      title: 'Off',
      exposure: '999',
      viewCount: '99',
      cdpStatus: { key: 'offline', label: '下架', event: { occurred_at: '2026-12-15 10:00:00' } },
    }
    const snapshots = [
      snap('2026-11-28', [{ itemId: 'off', exposure: '100', viewCount: '10' }], '2026-11-22'),
      snap('2026-12-14', [{ itemId: 'off', exposure: '200', viewCount: '50' }], '2026-12-08'),
    ]
    const row = buildVitalityRow(item, {
      statusById: new Map(),
      snapshots,
      ctrLow: 2,
      today: '2026-12-16',
    })
    expect(row.exposure).toBe(200)
    expect(row.viewCount).toBe(50)
    expect(row.ctr).toBe(25)
    expect(row.metricsMissing).toBe(false)
    expect(row.metricWindow).toBe('2026-12-08~2026-12-14')
    expect(row.diagnostic).toBeNull()
    expect(row.listingDays).toBe(17)
    expect(row.listingEstimated).toBe(true)
    expect(row.basisDay).toBe('2026-11-28')
    expect(row.stageDays).toBe(1)
    expect(row.stageDaysEstimated).toBe(false)
  })

  it('treats missing items without an event as empty terminal metrics and unknown durations', () => {
    const item = {
      itemId: 'm',
      title: 'Missing',
      createTime: '2026-12-01 10:00:00',
      exposure: '999',
      viewCount: '99',
      metricsMissing: false,
      cdpStatus: { key: 'missing', label: 'CDP 已无' },
    }
    const row = buildVitalityRow(item, {
      statusById: new Map(),
      snapshots: [],
      ctrLow: 2,
      today: '2026-12-16',
    })
    expect(row.exposure).toBe('')
    expect(row.viewCount).toBe('')
    expect(row.ctr).toBeNull()
    expect(row.metricsMissing).toBe(true)
    expect(row.listingDays).toBeNull()
    expect(row.terminalDays).toBeNull()
    expect(row.stageDays).toBeNull()
    expect(row.stageDaysEstimated).toBe(false)
    expect(row.diagnostic).toBeNull()
  })

  it('backfills createTime from events and labels sold order status', () => {
    const item = {
      itemId: 's',
      title: 'Sold',
      metricsMissing: true,
      cdpStatus: {
        key: 'sold',
        label: '售出',
        event: { occurred_at: '2026-12-10 12:00:00', data: { status: '待发货' } },
      },
    }
    const snapshots = [snap('2026-12-09', [{ itemId: 's', exposure: '100', viewCount: '10' }], '2026-12-03')]
    const row = buildVitalityRow(item, {
      statusById: new Map(),
      snapshots,
      ctrLow: 2,
      today: '2026-12-16',
      createTimeById: new Map([['s', '2026-12-05 08:00:00']]),
    })
    expect(row.createTime).toBe('2026-12-05 08:00:00')
    expect(row.listingDays).toBe(5)
    expect(row.listingEstimated).toBe(false)
    expect(row.stageDaysEstimated).toBe(false)
    expect(row.statusLabel).toBe('待发货')
    expect(row.exposure).toBe(100)
    expect(row.ctr).toBe(10)
  })

  it('marks a snapshot with blank exposure as missing instead of zero', () => {
    const item = {
      itemId: 'blank',
      cdpStatus: { key: 'offline', label: '下架', event: { occurred_at: '2026-12-15 10:00:00' } },
    }
    const snapshots = [snap('2026-12-14', [{ itemId: 'blank', exposure: '', viewCount: '5' }])]
    const row = buildVitalityRow(item, {
      statusById: new Map(),
      snapshots,
      ctrLow: 2,
      today: '2026-12-16',
    })
    expect(row.exposure).toBe('')
    expect(row.metricsMissing).toBe(true)
    expect(vitalityCellValue(row, { key: 'exposure', metric: true })).toBe('—')
  })

  it('keeps current metrics for unknown status in degraded mode without diagnosis', () => {
    const item = {
      itemId: 'u',
      exposure: '150',
      viewCount: '15',
      metricsMissing: false,
      cdpStatus: { key: 'unknown', label: '—' },
    }
    const row = buildVitalityRow(item, {
      statusById: new Map(),
      snapshots: [],
      ctrLow: 2,
      today: '2026-12-16',
    })
    expect(row.exposure).toBe('150')
    expect(row.ctr).toBe(10)
    expect(row.diagnostic).toBeNull()
  })
})

describe('sortVitalityRows', () => {
  it('sorts numbers and keeps missing values last in both directions', () => {
    const rows = [
      { id: 'a', exposure: '100' },
      { id: 'b', exposure: '' },
      { id: 'c', exposure: '50' },
      { id: 'd', exposure: null },
    ]
    expect(sortVitalityRows(rows, 'exposure', 'desc').map((r) => r.id)).toEqual(['a', 'c', 'b', 'd'])
    expect(sortVitalityRows(rows, 'exposure', 'asc').map((r) => r.id)).toEqual(['c', 'a', 'b', 'd'])
  })

  it('sorts time columns by Beijing timestamp and keeps missing last', () => {
    const rows = [
      { id: 'old', terminalTime: '2026-12-01 10:00:00' },
      { id: 'new', terminalTime: '2026-12-14T16:30:00Z' },
      { id: 'none', terminalTime: null },
    ]
    expect(sortVitalityRows(rows, 'terminalTime', 'desc').map((r) => r.id)).toEqual(['new', 'old', 'none'])
    expect(sortVitalityRows(rows, 'terminalTime', 'asc').map((r) => r.id)).toEqual(['old', 'new', 'none'])
  })
})

describe('vitalityCellValue', () => {
  const row = {
    metricsMissing: false,
    ctr: 5,
    exposure: 200,
    viewCount: 20,
    listingDays: 17,
    listingEstimated: true,
    terminalDays: 1,
    stageDays: 10,
    stageDaysEstimated: false,
    stageTime: '2026-12-15T00:47:30.136Z',
    basisDay: '2026-11-28',
    metricWindow: '2026-12-08~2026-12-14',
  }

  it('formats exact and estimated days', () => {
    expect(vitalityCellValue(row, { key: 'listingDays' })).toBe('≥17 天*')
    expect(vitalityCellValue(row, { key: 'terminalDays' })).toBe('1')
    expect(vitalityCellValue(row, { key: 'stageDays' })).toBe('10')
    expect(vitalityCellValue({ stageDays: null }, { key: 'stageDays' })).toBe('—')
  })

  it('formats Beijing time, integers and missing metrics', () => {
    expect(vitalityCellValue(row, { key: 'stageTime' })).toBe('2026-12-15 08:47:30')
    expect(vitalityCellValue(row, { key: 'exposure', metric: true })).toBe('200')
    expect(vitalityCellValue({ metricsMissing: true, exposure: '' }, { key: 'exposure', metric: true })).toBe('—')
  })
})

describe('vitalityCellTitle', () => {
  it('shows listing duration on offline stage days hover', () => {
    expect(
      vitalityCellTitle(
        {
          cdpStatus: { key: 'offline' },
          listingDays: 17,
          listingEstimated: true,
          stageDaysEstimated: false,
        },
        { key: 'stageDays' },
      ),
    ).toBe('在架 ≥17 天*')
    expect(
      vitalityCellTitle(
        { cdpStatus: { key: 'offline' }, listingDays: 5, listingEstimated: false, stageDaysEstimated: false },
        { key: 'stageDays' },
      ),
    ).toBe('在架 5 天')
    expect(
      vitalityCellTitle(
        { cdpStatus: { key: 'offline' }, listingDays: null, listingEstimated: false, stageDaysEstimated: false },
        { key: 'stageDays' },
      ),
    ).toBe('在架 —')
  })

  it('shows snapshot estimate and metric window tooltips', () => {
    expect(
      vitalityCellTitle(
        { cdpStatus: { key: 'sold' }, listingEstimated: true, stageDaysEstimated: true, basisDay: '2026-11-28' },
        { key: 'stageDays' },
      ),
    ).toBe('最早快照 2026-11-28 已存在，真实上架时间缺失')
    expect(
      vitalityCellTitle(
        { metricsMissing: false, metricWindow: '2026-12-08~2026-12-14' },
        { key: 'exposure', metric: true },
      ),
    ).toBe('数据口径：2026-12-08~2026-12-14 7天快照')
    expect(vitalityCellTitle({ title: 'T' }, { key: 'title' })).toBe('T')
  })
})

it('shows 重发观察 instead of 新品观察 for a reposted item', () => {
  const row = buildVitalityRow(
    { itemId: 'n1', createTime: '2026-12-24 10:00:00', repost: { oldItemId: 'o1', at: '2026-12-24T10:00:00+08:00' } },
    { statusById: new Map([['n1', { key: 'onsale', label: '在售', repost: { oldItemId: 'o1', at: '2026-12-24T10:00:00+08:00' } }]]), today: new Date('2026-12-25T00:00:00+08:00') },
  )
  expect(row.diagnostic).toEqual({ key: 'repost', label: '重发观察' })
})

it('carries repost from the onsale status onto an already exported base row', () => {
  const row = buildVitalityRow(
    { itemId: 'b1', createTime: '2026-12-24 10:00:00' },
    { statusById: new Map([['b1', { key: 'onsale', label: '在售', repost: { oldItemId: 'o1', at: '2026-12-24T10:00:00+08:00' } }]]), today: new Date('2026-12-25T00:00:00+08:00') },
  )
  expect(row.repost).toEqual({ oldItemId: 'o1', at: '2026-12-24T10:00:00+08:00' })
})
