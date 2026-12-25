import { describe, expect, it, vi } from 'vitest'
import { reclassifyRepost } from './reclassifyRepost.js'

function deps(events = []) {
  return {
    fetchEvents: vi.fn(async () => events),
    revokeEvent: vi.fn(async () => null),
    insertEvent: vi.fn(async () => null),
  }
}

describe('reclassifyRepost', () => {
  it('revokes the active discovered event and writes a repost event', async () => {
    const d = deps([{ id: 'e1', type: 'discovered', item_id: 'new1', status: 'active' }])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new1', oldItemId: 'old1',
      meta: { title: 'T', price: '88', createTime: '2026-12-01 10:00:00' },
      now: new Date('2026-12-25T02:00:00Z'), deps: d,
    })
    expect(d.revokeEvent).toHaveBeenCalledWith({}, {}, 'e1', undefined)
    expect(out.revokedId).toBe('e1')
    expect(d.insertEvent).toHaveBeenCalledTimes(1)
    // 先写 repost 再撤销 discovered，避免中途失败留下空档
    expect(d.insertEvent.mock.invocationCallOrder[0]).toBeLessThan(
      d.revokeEvent.mock.invocationCallOrder[0],
    )
    const event = d.insertEvent.mock.calls[0][2]
    expect(event).toMatchObject({
      item_id: 'new1',
      type: 'repost',
      occurred_at: '2026-12-25T02:00:00.000Z',
      data: { oldItemId: 'old1', matched: 'old1', source: 'user', title: 'T', price: '88' },
    })
  })

  it('skips revocation when no discovered event exists', async () => {
    const d = deps([])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new2', oldItemId: 'old2', meta: {},
      now: new Date('2026-12-25T02:00:00Z'), deps: d,
    })
    expect(d.revokeEvent).not.toHaveBeenCalled()
    expect(out.revokedId).toBeNull()
    expect(d.insertEvent).toHaveBeenCalledTimes(1)
  })

  it('does not revoke an already revoked event', async () => {
    const d = deps([{ id: 'e9', type: 'discovered', item_id: 'new3', status: 'revoked' }])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new3', oldItemId: 'old3', meta: {},
      now: new Date('2026-12-25T02:00:00Z'), deps: d,
    })
    expect(out.revokedId).toBeNull()
  })
})
