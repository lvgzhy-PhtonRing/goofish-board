import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchEvents } from './automationApi.js'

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
