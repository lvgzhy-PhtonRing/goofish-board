import { describe, expect, it, vi } from 'vitest'
import { revokeSoldEvents } from './markOffline.js'

function deps(events = []) {
  return {
    fetchEvents: vi.fn(async () => events),
    revokeEvent: vi.fn(async () => null),
  }
}

describe('revokeSoldEvents', () => {
  it('revokes every active sold event of the item', async () => {
    const d = deps([
      { id: 's1', type: 'sold', item_id: 'i1', status: 'active' },
      { id: 's2', type: 'sold', item_id: 'i1', status: 'active' },
      { id: 'o1', type: 'offline', item_id: 'i1', status: 'active' },
      { id: 's3', type: 'sold', item_id: 'i2', status: 'active' },
    ])
    const out = await revokeSoldEvents({ config: {}, session: {}, itemId: 'i1', deps: d })
    expect(out.revokedIds).toEqual(['s1', 's2'])
    expect(d.revokeEvent.mock.calls.map((call) => call[2])).toEqual(['s1', 's2'])
    expect(d.revokeEvent.mock.calls[0][3]).toBeUndefined()
  })

  it('does nothing when the item has no sold event', async () => {
    const d = deps([{ id: 'o1', type: 'offline', item_id: 'i1', status: 'active' }])
    const out = await revokeSoldEvents({ config: {}, session: {}, itemId: 'i1', deps: d })
    expect(out.revokedIds).toEqual([])
    expect(d.revokeEvent).not.toHaveBeenCalled()
  })

  it('rejects an empty item id', async () => {
    await expect(revokeSoldEvents({ itemId: '', deps: deps() })).rejects.toThrow('缺少商品 ID')
  })
})
