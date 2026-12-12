import { describe, expect, it } from 'vitest'
import { mergeCandidateOptions } from './pendingCandidates.js'

describe('mergeCandidateOptions', () => {
  it('merges pending candidates and known items, dedupes, excludes current', () => {
    const item = {
      item_id: 'new',
      extra: { candidates: [{ itemId: 'a', title: 'A', price: '1' }] },
    }
    const known = [
      { itemId: 'new', title: 'New' },
      { itemId: 'a', title: 'A2' },
      { itemId: 'b', title: 'B' },
    ]

    expect(mergeCandidateOptions(item, known)).toEqual([
      { itemId: 'a', title: 'A', price: '1', createTime: '', picUrl: '' },
      { itemId: 'b', title: 'B', price: '', createTime: '', picUrl: '' },
    ])
  })

  it('keeps all merged items for caller-side filtering', () => {
    const known = Array.from({ length: 120 }, (_, index) => ({
      itemId: String(index),
      title: `T${index}`,
    }))
    expect(mergeCandidateOptions({ item_id: 'new' }, known)).toHaveLength(120)
  })
})
