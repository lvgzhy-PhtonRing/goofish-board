import { describe, expect, it } from 'vitest'
import { beijingDay, buildEventKey, eventDay, toDay } from './events.js'

describe('beijingDay', () => {
  it('formats date in Asia/Shanghai', () => {
    expect(beijingDay('2026-11-30T23:30:00+08:00')).toBe('2026-11-30')
    expect(beijingDay('2026-11-30T16:30:00Z')).toBe('2026-12-01')
  })
})

describe('buildEventKey', () => {
  it('builds discovered key', () => {
    expect(buildEventKey({ type: 'discovered', item_id: 'a' })).toBe('discovered:a')
  })

  it('builds repost key with old and new', () => {
    expect(
      buildEventKey({ type: 'repost', item_id: 'new', data: { oldItemId: 'old' } }),
    ).toBe('repost:old:new')
  })

  it('builds offline key with day', () => {
    expect(
      buildEventKey({
        type: 'offline',
        item_id: 'a',
        occurred_at: '2026-11-30T10:00:00+08:00',
      }),
    ).toBe('offline:a:2026-11-30')
  })

  it('builds relisted key with day', () => {
    expect(
      buildEventKey({
        type: 'relisted',
        item_id: 'a',
        occurred_at: '2026-12-12T00:24:13+08:00',
      }),
    ).toBe('relisted:a:2026-12-12')
  })

  it('prefers order id for sold', () => {
    expect(buildEventKey({ type: 'sold', item_id: 'a', data: { orderId: 'o1' } })).toBe('sold:o1')
    expect(
      buildEventKey({
        type: 'sold',
        item_id: 'a',
        occurred_at: '2026-11-30T10:00:00+08:00',
      }),
    ).toBe('sold:a:2026-11-30')
  })

  it('formats price_change target with two decimals', () => {
    expect(
      buildEventKey({
        type: 'price_change',
        item_id: 'a',
        occurred_at: '2026-11-30T10:00:00+08:00',
        data: { to: '99' },
      }),
    ).toBe('price_change:a:99.00:2026-11-30')
  })

  it('returns empty key for manual edit', () => {
    expect(buildEventKey({ type: 'edit', item_id: 'a' })).toBe('')
  })
})

describe('toDay', () => {
  it('treats date-only and local strings as Beijing dates', () => {
    expect(toDay('2026-11-23')).toBe('2026-11-23')
    expect(toDay('2026-11-23 14:40:17')).toBe('2026-11-23')
    expect(toDay('2025/8/16 00:00:00')).toBe('2025-08-16')
  })

  it('converts UTC timestamps to Beijing day', () => {
    expect(toDay('2026-11-22T23:30:00Z')).toBe('2026-11-23')
    expect(toDay('2026-11-22T23:30:00+08:00')).toBe('2026-11-22')
  })

  it('returns null for empty values', () => {
    expect(toDay('')).toBeNull()
    expect(toDay(null)).toBeNull()
  })
})

describe('eventDay', () => {
  it('prefers createTime for discovered/repost', () => {
    expect(
      eventDay({
        type: 'repost',
        occurred_at: '2026-11-30T10:00:00+08:00',
        data: { createTime: '2026-11-23 14:40:17' },
      }),
    ).toBe('2026-11-23')
  })

  it('falls back to occurred_at for other types', () => {
    expect(
      eventDay({ type: 'edit', occurred_at: '2026-11-30T10:00:00+08:00' }),
    ).toBe('2026-11-30')
  })
})
