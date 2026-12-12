import { describe, expect, it } from 'vitest'
import { relistedBlockTitle, relistedDetail } from './relisted.js'

describe('relistedBlockTitle', () => {
  it('uses 补货上架 when all items are stock', () => {
    expect(
      relistedBlockTitle([{ data: { reason: 'stock' } }, { data: { reason: 'stock' } }]),
    ).toBe('补货上架 2 件宝贝')
  })

  it('uses 重新上架 for mixed reasons', () => {
    expect(
      relistedBlockTitle([{ data: { reason: 'stock' } }, { data: { reason: 'manual' } }]),
    ).toBe('重新上架 2 件宝贝')
  })

  it('handles empty list', () => {
    expect(relistedBlockTitle([])).toBe('重新上架 0 件宝贝')
  })
})

describe('relistedDetail', () => {
  it('maps reasons to detail copy', () => {
    expect(relistedDetail({ data: { reason: 'stock' } })).toBe('售出后补货上架')
    expect(relistedDetail({ data: { reason: 'manual' } })).toBe('下架后重新上架')
    expect(relistedDetail({ data: {} })).toBe('重新回到在售')
  })
})
