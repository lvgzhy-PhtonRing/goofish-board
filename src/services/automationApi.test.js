import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchEvents, fetchPromotions } from './automationApi.js'

const config = { supabaseUrl: 'https://example.supabase.co', publishableKey: 'pk' }

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubFetch() {
  const fetchMock = vi.fn().mockResolvedValue({
    status: 200,
    ok: true,
    text: async () => '[]',
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('fetchEvents', () => {
  it('只请求有效事件（过滤已撤销）', async () => {
    const fetchMock = stubFetch()
    await fetchEvents(config, null, null)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toContain('status=eq.active')
  })
})

describe('fetchPromotions', () => {
  it('不传 type 时不生成 type=eq.undefined', async () => {
    const fetchMock = stubFetch()
    await fetchPromotions(config, null, null)
    const url = fetchMock.mock.calls[0][0]
    expect(url).toContain('status=eq.active')
    expect(url).not.toContain('type=eq.')
  })

  it('传 type 时按类型过滤', async () => {
    const fetchMock = stubFetch()
    await fetchPromotions(config, null, null, 'wuyoumai')
    const url = fetchMock.mock.calls[0][0]
    expect(url).toContain('type=eq.wuyoumai')
    expect(url).toContain('status=eq.active')
  })
})
