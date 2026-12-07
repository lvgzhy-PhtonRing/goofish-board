import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveDeviceStatus, fetchDevices, fetchLease, setActiveDevice } from './lease.js'

const config = { supabaseUrl: 'https://example.supabase.co', publishableKey: 'pk' }
const NOW = new Date('2026-12-07T12:00:00+08:00')

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubFetch(body = []) {
  const fetchMock = vi.fn().mockResolvedValue({
    status: 200,
    ok: true,
    text: async () => JSON.stringify(body),
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function minutesAgo(min) {
  return new Date(NOW.getTime() - min * 60_000).toISOString()
}

describe('fetchLease / fetchDevices / setActiveDevice', () => {
  it('读取固定单行租约', async () => {
    const fetchMock = stubFetch([{ id: 'main', active_device: 'a' }])
    const row = await fetchLease(config, null, null)
    expect(row.active_device).toBe('a')
    expect(fetchMock.mock.calls[0][0]).toContain('goofish_lease?id=eq.main')
  })

  it('设备列表按最后在线倒序', async () => {
    const fetchMock = stubFetch([])
    await fetchDevices(config, null, null)
    expect(fetchMock.mock.calls[0][0]).toContain('goofish_devices?order=last_seen.desc')
  })

  it('移交用条件 PATCH，目标机未上线时提示失败', async () => {
    const fetchMock = stubFetch([])
    await expect(setActiveDevice(config, { user: { id: 'u1' } }, 'dev-b', '出差本')).rejects.toThrow(
      '未上线',
    )
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toContain('goofish_lease?id=eq.main')
    expect(url).toContain('active_device=not.is.null')
    expect(options.method).toBe('PATCH')
    const body = JSON.parse(options.body)
    expect(body.active_device).toBe('dev-b')
    expect(body.updated_by).toBe('web')
    expect(body.reason).toContain('出差本')
  })

  it('移交成功返回更新后的租约行', async () => {
    stubFetch([{ id: 'main', active_device: 'dev-b' }])
    const row = await setActiveDevice(config, { user: { id: 'u1' } }, 'dev-b', '出差本')
    expect(row.active_device).toBe('dev-b')
  })
})

describe('deriveDeviceStatus', () => {
  it('租约缺失时为未知，不谎报正常', () => {
    const state = deriveDeviceStatus({ lease: null, devices: [], now: NOW })
    expect(state.mode).toBe('unknown')
  })

  it('active_device 为空 = 无人管理', () => {
    const state = deriveDeviceStatus({
      lease: { active_device: null, updated_at: minutesAgo(1) },
      devices: [],
      now: NOW,
    })
    expect(state.mode).toBe('released')
  })

  it('管理机 2 分钟前在线 = 正常管理', () => {
    const state = deriveDeviceStatus({
      lease: { active_device: 'dev-a', active_name: '台式机', updated_by: 'dev-a', updated_at: minutesAgo(30) },
      devices: [{ device_id: 'dev-a', name: '台式机', last_seen: minutesAgo(2) }],
      now: NOW,
    })
    expect(state.mode).toBe('managing')
    expect(state.label).toContain('台式机')
  })

  it('管理机 40 分钟没上线 = 管理端离线', () => {
    const state = deriveDeviceStatus({
      lease: { active_device: 'dev-a', active_name: '台式机', updated_by: 'dev-a', updated_at: minutesAgo(60) },
      devices: [{ device_id: 'dev-a', name: '台式机', last_seen: minutesAgo(40) }],
      now: NOW,
    })
    expect(state.mode).toBe('active-offline')
  })

  it('网页刚移交给未上线的目标机 = 等待其上线（不算离线）', () => {
    const state = deriveDeviceStatus({
      lease: {
        active_device: 'dev-b',
        active_name: '出差本',
        updated_by: 'web',
        updated_at: minutesAgo(3),
      },
      devices: [{ device_id: 'dev-b', name: '出差本', last_seen: minutesAgo(120) }],
      now: NOW,
    })
    expect(state.mode).toBe('handed-over-wait')
    expect(state.label).toContain('出差本')
  })

  it('移交给从未登记的设备也会等待，而不是显示正常', () => {
    const state = deriveDeviceStatus({
      lease: { active_device: 'dev-c', active_name: '新机', updated_by: 'web', updated_at: minutesAgo(1) },
      devices: [],
      now: NOW,
    })
    expect(state.mode).toBe('handed-over-wait')
  })

  it('移交后目标机已上线 = 正常管理', () => {
    const state = deriveDeviceStatus({
      lease: { active_device: 'dev-b', active_name: '出差本', updated_by: 'web', updated_at: minutesAgo(10) },
      devices: [{ device_id: 'dev-b', name: '出差本', last_seen: minutesAgo(1) }],
      now: NOW,
    })
    expect(state.mode).toBe('managing')
  })

  it('移交超过阈值仍没上线 = 管理端离线（并说明目标机未上线）', () => {
    const state = deriveDeviceStatus({
      lease: { active_device: 'dev-b', active_name: '出差本', updated_by: 'web', updated_at: minutesAgo(30) },
      devices: [],
      now: NOW,
    })
    expect(state.mode).toBe('active-offline')
    expect(state.detail).toContain('未上线')
  })

  it('心跳里带着其他设备 id 时不算管理机在线', () => {
    const state = deriveDeviceStatus({
      lease: { active_device: 'dev-a', active_name: '台式机', updated_by: 'dev-a', updated_at: minutesAgo(60) },
      devices: [],
      heartbeat: { payload: { device_id: 'dev-b' }, updated_at: minutesAgo(1) },
      now: NOW,
    })
    expect(state.mode).toBe('active-offline')
  })
})
