import { describe, expect, it } from 'vitest'
import { buildAlerts } from './alerts.js'

function day(ds, payload) {
  return { day: ds, payload }
}

function series(values, startDay = '2026-11-22') {
  const start = new Date(`${startDay}T00:00:00Z`)
  return values.map((value, index) => {
    const date = new Date(start)
    date.setUTCDate(date.getUTCDate() + index)
    return day(date.toISOString().slice(0, 10), { showPv: value, payOrdCnt: 0, rfdOrdCnt: 0 })
  })
}

describe('buildAlerts', () => {
  it('returns no alerts for healthy data', () => {
    const rows = series([100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100])
    expect(buildAlerts({ dailyRows: rows, latestShopItems: [], today: new Date('2026-12-06') })).toEqual([])
  })

  it('flags items stuck in an audit or abnormal state', () => {
    const alerts = buildAlerts({
      dailyRows: [],
      latestShopItems: [
        { itemId: 'a', title: '审核中' },
        { itemId: 'b', title: '【特价TLV】正常商品' },
        { itemId: 'c', title: '违规下架' },
      ],
      today: new Date('2026-12-06'),
    })
    const audit = alerts.find((alert) => alert.key === 'audit')
    expect(audit).toBeTruthy()
    expect(audit.detail).toContain('2')
  })

  it('flags a 7-day exposure drop over 30 percent', () => {
    const rows = series([100, 100, 100, 100, 100, 100, 100, 50, 50, 50, 50, 50, 50, 50])
    const alerts = buildAlerts({
      dailyRows: rows,
      latestShopItems: [],
      today: new Date('2026-12-06'),
    })
    expect(alerts.map((alert) => alert.key)).toContain('exposure_drop')
  })

  it('does not flag a drop under 30 percent or with too few days', () => {
    const rows = series([100, 100, 100, 100, 100, 100, 100, 80, 80, 80, 80, 80, 80, 80])
    expect(
      buildAlerts({ dailyRows: rows, latestShopItems: [], today: new Date('2026-12-06') }),
    ).toEqual([])
    const few = series([100, 100, 100, 50, 50, 50])
    expect(
      buildAlerts({ dailyRows: few, latestShopItems: [], today: new Date('2026-12-06') }),
    ).toEqual([])
  })

  it('flags a refund rate over 10 percent when there are enough orders', () => {
    const rows = series(
      [0, 0, 0, 0, 0, 0, 0].map((_, index) => index),
    ).map((row, index) => ({
      day: row.day,
      payload: { payOrdCnt: index < 3 ? 0 : 4, rfdOrdCnt: index < 3 ? 0 : 1 },
    }))
    const alerts = buildAlerts({
      dailyRows: rows,
      latestShopItems: [],
      today: new Date('2026-12-06'),
    })
    expect(alerts.map((alert) => alert.key)).toContain('refund_rate')
  })

  it('skips the refund rule when the order sample is small', () => {
    const rows = series([0, 0, 0, 0, 0, 0, 0]).map((row) => ({
      day: row.day,
      payload: { payOrdCnt: 0, rfdOrdCnt: 0 },
    }))
    rows[0].payload.payOrdCnt = 2
    rows[0].payload.rfdOrdCnt = 2
    expect(
      buildAlerts({ dailyRows: rows, latestShopItems: [], today: new Date('2026-12-06') }),
    ).toEqual([])
  })
})
