import { describe, expect, it } from 'vitest'
import { ANALYSIS_ACTION_TYPES, toAnalysisAction } from './analysisActions.js'

describe('toAnalysisAction', () => {
  it('maps a price change event to an action', () => {
    expect(
      toAnalysisAction({
        id: 7,
        item_id: '1106992240194',
        type: 'price_change',
        occurred_at: '2026-12-06T03:11:28Z',
        data: { matched: 'old-1' },
      }),
    ).toEqual({
      itemId: '1106992240194',
      occurredAt: '2026-12-06T03:11:28Z',
      type: 'price_change',
      id: 7,
      oldItemId: 'old-1',
    })
  })

  it('accepts title and image changes as actions', () => {
    expect(ANALYSIS_ACTION_TYPES).toContain('title_change')
    expect(ANALYSIS_ACTION_TYPES).toContain('image_change')
    expect(toAnalysisAction({ item_id: 'a', occurred_at: '2026-12-05', type: 'title_change' })).not.toBeNull()
    expect(toAnalysisAction({ item_id: 'a', occurred_at: '2026-12-05', type: 'image_change' })).not.toBeNull()
  })

  it('rejects other event types', () => {
    expect(toAnalysisAction({ item_id: 'a', occurred_at: '2026-12-05', type: 'discovered' })).toBeNull()
    expect(toAnalysisAction({ item_id: 'a', occurred_at: '2026-12-05', type: 'sold' })).toBeNull()
  })

  it('rejects events missing item id or occurrence time', () => {
    expect(toAnalysisAction({ item_id: '', occurred_at: '2026-12-05', type: 'edit' })).toBeNull()
    expect(toAnalysisAction({ item_id: 'a', type: 'edit' })).toBeNull()
  })

  it('ignores revoked events', () => {
    expect(
      toAnalysisAction({ item_id: 'a', occurred_at: '2026-12-05', type: 'edit', status: 'revoked' }),
    ).toBeNull()
  })
})
