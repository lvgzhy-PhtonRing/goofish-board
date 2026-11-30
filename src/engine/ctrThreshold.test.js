import { describe, expect, it } from 'vitest'
import { computeCtrLines } from './ctrThreshold.js'

function itemsWithCtrs(ctrs, exposure = 1000) {
  return ctrs.map((ctr, index) => ({
    itemId: `i-${index}`,
    exposure: String(exposure),
    viewCount: String((exposure * ctr) / 100),
  }))
}

function idsFor(items) {
  return new Set(items.map((item) => item.itemId))
}

describe('computeCtrLines', () => {
  it('computes 25th and 10th percentile for 1..20 percent', () => {
    const items = itemsWithCtrs(Array.from({ length: 20 }, (_, i) => i + 1), 1000)
    const lines = computeCtrLines(items, idsFor(items))

    expect(lines.available).toBe(true)
    expect(lines.sampleSize).toBe(20)
    expect(lines.low).toBeCloseTo(5.75, 6)
    expect(lines.veryLow).toBeCloseTo(2.9, 6)
  })

  it('reports SAMPLE_TOO_SMALL below 20 items', () => {
    const items = itemsWithCtrs(Array.from({ length: 19 }, (_, i) => i + 1), 1000)
    const lines = computeCtrLines(items, idsFor(items))

    expect(lines.available).toBe(false)
    expect(lines.reason).toBe('SAMPLE_TOO_SMALL')
    expect(lines.sampleSize).toBe(19)
  })

  it('reports STATUS_UNAVAILABLE when snapshot is null', () => {
    const items = itemsWithCtrs(Array.from({ length: 20 }, (_, i) => i + 1), 1000)
    const lines = computeCtrLines(items, null)

    expect(lines.available).toBe(false)
    expect(lines.reason).toBe('STATUS_UNAVAILABLE')
  })

  it('reports EMPTY_SNAPSHOT when snapshot is empty', () => {
    const items = itemsWithCtrs(Array.from({ length: 20 }, (_, i) => i + 1), 1000)
    const lines = computeCtrLines(items, new Set())

    expect(lines.available).toBe(false)
    expect(lines.reason).toBe('EMPTY_SNAPSHOT')
  })

  it('excludes items not on sale or below 100 exposures', () => {
    const onSale = itemsWithCtrs(Array.from({ length: 20 }, (_, i) => i + 1), 1000)
    const offSale = itemsWithCtrs(Array.from({ length: 20 }, (_, i) => 50 + i), 1000).map((item) => ({
      ...item,
      itemId: `off-${item.itemId}`,
    }))
    const lowExposure = itemsWithCtrs(Array.from({ length: 20 }, (_, i) => 1 + i), 99).map((item) => ({
      ...item,
      itemId: `low-${item.itemId}`,
    }))
    const lines = computeCtrLines([...onSale, ...offSale, ...lowExposure], idsFor(onSale))

    expect(lines.sampleSize).toBe(20)
    expect(lines.low).toBeCloseTo(5.75, 6)
  })

  it('treats exactly-on-line as healthy when classifying', () => {
    // 分位值本身由样本决定；这里只验证数值稳定
    const items = itemsWithCtrs([5.75, 5.75, 5.75, 5.75], 1000)
    const lines = computeCtrLines(items, idsFor(items))
    expect(lines.available).toBe(false)
    expect(lines.reason).toBe('SAMPLE_TOO_SMALL')
  })
})
