import { describe, expect, it, vi } from 'vitest'
import { reclassifyRepost } from './reclassifyRepost.js'

function deps(events = []) {
  return {
    fetchEvents: vi.fn(async () => events),
    updateEvent: vi.fn(async () => null),
    insertEvent: vi.fn(async () => null),
  }
}

const NOW = new Date('2026-12-25T02:00:00Z')

describe('reclassifyRepost', () => {
  it('rewrites the active discovered event in place', async () => {
    const d = deps([
      {
        id: 'e1',
        type: 'discovered',
        item_id: 'new1',
        status: 'active',
        data: { title: '新品标题', price: '199', createTime: '2026-12-20 10:00:00', picUrl: 'n.png' },
      },
    ])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new1', oldItemId: 'old1',
      meta: { title: '别的标题' }, now: NOW, deps: d,
    })
    expect(out.updatedId).toBe('e1')
    expect(d.insertEvent).not.toHaveBeenCalled()
    expect(d.updateEvent).toHaveBeenCalledTimes(1)
    const [config, session, id, patch, onSession] = d.updateEvent.mock.calls[0]
    expect([config, session, id, onSession]).toEqual([{}, {}, 'e1', undefined])
    expect(patch.type).toBe('repost')
    expect(patch.occurred_at).toBe('2026-12-25T02:00:00.000Z')
    expect(patch.data).toEqual({
      title: '新品标题',
      price: '199',
      createTime: '2026-12-20 10:00:00',
      picUrl: 'n.png',
      oldItemId: 'old1',
      matched: 'old1',
      source: 'user',
      score: 1,
      confirmedBy: 'user',
    })
    expect(patch.dedupe_key).toBeUndefined()
  })

  it('fills missing event fields from meta', async () => {
    const d = deps([{ id: 'e2', type: 'discovered', item_id: 'new2', status: 'active', data: {} }])
    await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new2', oldItemId: 'old2',
      meta: { title: 'T', price: '88', picUrl: 'p.png', createTime: '2026-12-21 09:00:00' },
      now: NOW, deps: d,
    })
    expect(d.updateEvent.mock.calls[0][3].data).toMatchObject({
      title: 'T', price: '88', picUrl: 'p.png', createTime: '2026-12-21 09:00:00',
    })
  })

  it('inserts a repost event when no discovered event exists', async () => {
    const d = deps([])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new3', oldItemId: 'old3',
      meta: { title: 'T', price: '88' }, now: NOW, deps: d,
    })
    expect(out.updatedId).toBeNull()
    expect(d.updateEvent).not.toHaveBeenCalled()
    expect(d.insertEvent).toHaveBeenCalledTimes(1)
    expect(d.insertEvent.mock.calls[0][2]).toMatchObject({
      item_id: 'new3',
      type: 'repost',
      occurred_at: '2026-12-25T02:00:00.000Z',
      data: { oldItemId: 'old3', matched: 'old3', source: 'user', title: 'T', price: '88', score: 1 },
    })
  })

  it('ignores a revoked discovered event', async () => {
    const d = deps([{ id: 'e9', type: 'discovered', item_id: 'new4', status: 'revoked' }])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new4', oldItemId: 'old4', now: NOW, deps: d,
    })
    expect(out.updatedId).toBeNull()
    expect(d.updateEvent).not.toHaveBeenCalled()
    expect(d.insertEvent).toHaveBeenCalledTimes(1)
  })

  it('keeps the detector score when rewriting', async () => {
    const d = deps([
      { id: 'e10', type: 'discovered', item_id: 'new6', status: 'active', data: { score: 0.72 } },
    ])
    await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new6', oldItemId: 'old6', now: NOW, deps: d,
    })
    const patch = d.updateEvent.mock.calls[0][3]
    expect(patch.data.score).toBe(0.72)
    expect(patch.data.confirmedBy).toBe('user')
  })

  it('reuses an existing active repost instead of inserting again', async () => {
    const d = deps([
      { id: 'r1', type: 'repost', item_id: 'new5', status: 'active', data: { oldItemId: 'old5' } },
    ])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new5', oldItemId: 'old5', now: NOW, deps: d,
    })
    expect(out.updatedId).toBeNull()
    expect(d.insertEvent).not.toHaveBeenCalled()
    expect(out.repostEvent.id).toBe('r1')
  })

  it('rejects empty ids', async () => {
    await expect(reclassifyRepost({ newItemId: '', oldItemId: 'old', deps: deps() })).rejects.toThrow(
      '缺少新商品或旧商品 ID',
    )
    await expect(reclassifyRepost({ newItemId: 'new', oldItemId: '', deps: deps() })).rejects.toThrow(
      '缺少新商品或旧商品 ID',
    )
  })
})
