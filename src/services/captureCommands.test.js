import { describe, expect, it } from 'vitest'
import { deriveCaptureStatus, heartbeatAgeMinutes, startOfTodayIso } from './captureCommands.js'

const NOW = new Date('2026-11-30T10:00:00+08:00').getTime()

function heartbeat(minutesAgo, payload = {}) {
  return {
    updated_at: new Date(NOW - minutesAgo * 60_000).toISOString(),
    payload: { state: 'idle', xianyu_login: true, ...payload },
  }
}

describe('heartbeatAgeMinutes', () => {
  it('computes minutes since last heartbeat', () => {
    expect(heartbeatAgeMinutes(heartbeat(2), NOW)).toBeCloseTo(2, 5)
  })

  it('returns Infinity when heartbeat missing', () => {
    expect(heartbeatAgeMinutes(null, NOW)).toBe(Infinity)
  })
})

describe('deriveCaptureStatus', () => {
  it('offline when no heartbeat', () => {
    const status = deriveCaptureStatus({ heartbeat: null, now: NOW })
    expect(status.mode).toBe('offline')
  })

  it('offline when heartbeat older than 3 minutes', () => {
    const status = deriveCaptureStatus({ heartbeat: heartbeat(4), now: NOW })
    expect(status.mode).toBe('offline')
  })

  it('capturing when heartbeat state is capturing', () => {
    const status = deriveCaptureStatus({
      heartbeat: heartbeat(0.5, { state: 'capturing' }),
      now: NOW,
    })
    expect(status.mode).toBe('capturing')
  })

  it('capturing when latest command is running', () => {
    const status = deriveCaptureStatus({
      heartbeat: heartbeat(0.5),
      latestCommand: { status: 'running', progress: '3/8 页' },
      now: NOW,
    })
    expect(status.mode).toBe('capturing')
    expect(status.detail).toContain('3/8')
  })

  it('login-required when xianyu_login is false', () => {
    const status = deriveCaptureStatus({
      heartbeat: heartbeat(0.5, { xianyu_login: false }),
      now: NOW,
    })
    expect(status.mode).toBe('login-required')
  })

  it('queued when a pending capture exists', () => {
    const status = deriveCaptureStatus({
      heartbeat: heartbeat(0.5),
      latestCommand: { status: 'pending' },
      now: NOW,
    })
    expect(status.mode).toBe('queued')
  })

  it('failed when latest command failed', () => {
    const status = deriveCaptureStatus({
      heartbeat: heartbeat(0.5),
      latestCommand: { status: 'failed', error: 'cookie 过期' },
      now: NOW,
    })
    expect(status.mode).toBe('failed')
    expect(status.detail).toContain('cookie')
  })

  it('done when today already succeeded', () => {
    const status = deriveCaptureStatus({
      heartbeat: heartbeat(0.5),
      todaySuccess: true,
      now: NOW,
    })
    expect(status.mode).toBe('done')
  })

  it('idle when online and nothing captured today', () => {
    const status = deriveCaptureStatus({ heartbeat: heartbeat(0.5), now: NOW })
    expect(status.mode).toBe('idle')
  })

  it('uses unified capture model: success', () => {
    const status = deriveCaptureStatus({
      heartbeat: heartbeat(0.5),
      capture: { overall: 'success', overallLabel: '成功', steps: {} },
      now: NOW,
    })
    expect(status.mode).toBe('done')
    expect(status.label).toContain('成功')
  })

  it('uses unified capture model: partial with failed step label', () => {
    const status = deriveCaptureStatus({
      heartbeat: heartbeat(0.5),
      capture: {
        overall: 'partial',
        overallLabel: '部分成功',
        steps: {
          orders: { ok: false, label: '订单' },
          status: { ok: true, label: '在售清单' },
        },
      },
      now: NOW,
    })
    expect(status.mode).toBe('partial')
    expect(status.detail).toContain('订单')
  })

  it('uses unified capture model: failed', () => {
    const status = deriveCaptureStatus({
      heartbeat: heartbeat(0.5),
      latestCommand: { status: 'succeeded' },
      capture: {
        overall: 'failed',
        overallLabel: '失败',
        steps: { orders: { ok: false, label: '订单' } },
      },
      now: NOW,
    })
    expect(status.mode).toBe('failed')
  })

  it('unified capture model overrides stale failed command', () => {
    const status = deriveCaptureStatus({
      heartbeat: heartbeat(0.5),
      latestCommand: { status: 'failed', error: '旧命令' },
      capture: { overall: 'success', overallLabel: '成功', steps: {} },
      now: NOW,
    })
    expect(status.mode).toBe('done')
  })
})

describe('startOfTodayIso', () => {
  it('returns local midnight in UTC ISO', () => {
    const iso = startOfTodayIso(new Date('2026-11-30T10:00:00+08:00'))
    expect(iso.endsWith('Z')).toBe(true)
  })
})
