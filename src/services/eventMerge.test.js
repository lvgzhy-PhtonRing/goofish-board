import { describe, expect, it } from 'vitest'
import { mergeEvents } from './eventMerge.js'

const at = (day, hour = 10) => `2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00+08:00`

describe('mergeEvents', () => {
  it('merges same item and type within 3 days', () => {
    const merged = mergeEvents([
      { item_id: 'a', type: 'price_change', occurred_at: at(20), data: { to: '99', source: 'cdp' } },
      { item_id: 'a', type: 'price_change', occurred_at: at(22), data: { to: '99', source: 'user' } },
    ])

    expect(merged).toHaveLength(1)
    expect(merged[0].mergedCount).toBe(2)
    // 手动时间优先
    expect(merged[0].occurred_at).toBe(at(22))
  })

  it('keeps events apart when more than 3 days', () => {
    const merged = mergeEvents([
      { item_id: 'a', type: 'price_change', occurred_at: at(10), data: { to: '99', source: 'cdp' } },
      { item_id: 'a', type: 'price_change', occurred_at: at(20), data: { to: '99', source: 'user' } },
    ])

    expect(merged).toHaveLength(2)
  })

  it('does not merge price changes with different target', () => {
    const merged = mergeEvents([
      { item_id: 'a', type: 'price_change', occurred_at: at(20), data: { to: '99', source: 'cdp' } },
      { item_id: 'a', type: 'price_change', occurred_at: at(21), data: { to: '88', source: 'user' } },
    ])

    expect(merged).toHaveLength(2)
  })

  it('does not merge different items or types', () => {
    const merged = mergeEvents([
      { item_id: 'a', type: 'offline', occurred_at: at(20) },
      { item_id: 'b', type: 'offline', occurred_at: at(20) },
      { item_id: 'a', type: 'sold', occurred_at: at(21) },
    ])

    expect(merged).toHaveLength(3)
  })

  it('ignores records without occurred_at', () => {
    const merged = mergeEvents([
      { item_id: 'a', type: 'offline', occurred_at: '' },
      { item_id: 'a', type: 'offline', occurred_at: at(20) },
    ])

    expect(merged).toHaveLength(1)
  })

  it('does not merge two manual events', () => {
    const merged = mergeEvents([
      { item_id: 'a', type: 'edit', occurred_at: at(20), data: { source: 'user' }, id: 'u1' },
      { item_id: 'a', type: 'edit', occurred_at: at(21), data: { source: 'user' }, id: 'u2' },
    ])

    expect(merged).toHaveLength(2)
  })

  it('auto + manual + manual yields two and keeps manual source', () => {
    const merged = mergeEvents([
      { item_id: 'a', type: 'edit', occurred_at: at(20), data: { source: 'cdp' }, id: 'auto1' },
      { item_id: 'a', type: 'edit', occurred_at: at(21), data: { source: 'user' }, id: 'u1' },
      { item_id: 'a', type: 'edit', occurred_at: at(22), data: { source: 'user' }, id: 'u2' },
    ])

    expect(merged).toHaveLength(2)
    expect(merged.find((entry) => entry.id === 'u1')?.mergedCount).toBe(2)
    expect(merged.find((entry) => entry.id === 'u2')?.mergedCount).toBe(1)
  })

  it('does not merge sold with different orderId', () => {
    const merged = mergeEvents([
      { item_id: 'a', type: 'sold', occurred_at: at(20), data: { source: 'cdp', orderId: 'o1' } },
      { item_id: 'a', type: 'sold', occurred_at: at(20), data: { source: 'user', orderId: 'o2' } },
    ])

    expect(merged).toHaveLength(2)
  })
})
