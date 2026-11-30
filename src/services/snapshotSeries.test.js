import { describe, expect, it } from 'vitest'
import { normalizeSnapshotSeries } from './snapshotSeries.js'

function row(fetched, start, end) {
  return { fetched_at: fetched, window_start: start, window_end: end, payload: { rows: [] } }
}

describe('normalizeSnapshotSeries', () => {
  it('同一覆盖区间只保留后导入的一份', () => {
    const out = normalizeSnapshotSeries([
      row('2026-11-30T09:00:00+08:00', '2026-11-23', '2026-11-29'),
      row('2026-11-30T10:00:00+08:00', '2026-11-23', '2026-11-29'),
    ])
    expect(out).toHaveLength(1)
    expect(out[0].fetched_at).toBe('2026-11-30T10:00:00+08:00')
  })

  it('超过 30 次导入时仍包含最新窗口', () => {
    const rows = []
    for (let i = 0; i < 40; i += 1) {
      const day = String(1 + (i % 28)).padStart(2, '0')
      rows.push(row(`2026-11-${day}T00:00:00+08:00`, `2026-10-${day}`, `2026-11-${day}`))
    }
    const out = normalizeSnapshotSeries(rows)
    expect(out.at(-1).window_end).toBe('2026-11-28')
  })

  it('按 window_end 升序返回', () => {
    const out = normalizeSnapshotSeries([
      row('t3', '2026-11-23', '2026-11-29'),
      row('t1', '2026-11-21', '2026-11-27'),
      row('t2', '2026-11-22', '2026-11-28'),
    ])
    expect(out.map((entry) => entry.window_end)).toEqual([
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
    ])
  })
})
