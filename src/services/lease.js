// 管理权（租约）：同一时刻只有一台机器抓取并写云端。
// 云端固定单行 goofish_lease(id='main')；active_device 为空表示「已下线、无人管理」。
import { rest } from './automationApi.js'

export const DEVICE_STALE_MINUTES = 10

export async function fetchLease(config, session, onSession) {
  const rows = await rest(
    config,
    session,
    'goofish_lease?id=eq.main&select=id,active_device,active_name,updated_at,updated_by,reason',
    {},
    onSession,
  )
  return rows?.[0] || null
}

export async function fetchDevices(config, session, onSession) {
  const rows = await rest(
    config,
    session,
    'goofish_devices?order=last_seen.desc&select=device_id,name,role,last_seen,login_ok',
    {},
    onSession,
  )
  return Array.isArray(rows) ? rows : []
}

// 网页移交：把管理权交给指定设备（该设备 15 秒内自检生效）。
export async function setActiveDevice(config, session, deviceId, deviceName, onSession) {
  const rows = await rest(
    config,
    session,
    'goofish_lease?id=eq.main&active_device=not.is.null',
    {
      method: 'PATCH',
      body: JSON.stringify({
        active_device: deviceId,
        active_name: deviceName || null,
        updated_at: new Date().toISOString(),
        updated_by: 'web',
        reason: `网页移交给 ${deviceName || deviceId}`,
      }),
    },
    onSession,
  )
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('移交失败：当前没有机器在管理（或目标机未上线），请在那台机器上点「上线接管」')
  }
  return rows[0]
}

function minutesSince(value, now) {
  const at = new Date(value).getTime()
  if (Number.isNaN(at)) return Number.POSITIVE_INFINITY
  return (now.getTime() - at) / 60_000
}

/**
 * 由云端租约 + 设备在线信息 + 心跳推导「谁在管理」。
 * mode: managing | handed-over-wait | released | active-offline | unknown
 */
export function deriveDeviceStatus({ lease, devices, heartbeat, now = new Date() }) {
  if (!lease) {
    return { mode: 'unknown', label: '管理权：未知', detail: '云端租约还没建立，本机启动后会自动写入' }
  }
  if (!lease.active_device) {
    return {
      mode: 'released',
      label: '无人管理',
      detail: '两台机器都没接管，抓取会暂停；请需要用的那台点「上线接管」',
    }
  }

  const name = lease.active_name || lease.active_device
  const target = (devices || []).find((d) => d.device_id === lease.active_device)
  const lastSeen = target?.last_seen
  const heartbeatPayload = heartbeat?.payload || {}
  const heartbeatFresh =
    heartbeatPayload.device_id === lease.active_device &&
    minutesSince(heartbeat?.updated_at, now) <= DEVICE_STALE_MINUTES
  const fresh = heartbeatFresh || minutesSince(lastSeen, now) <= DEVICE_STALE_MINUTES
  const handoverAge = minutesSince(lease.updated_at, now)

  if (!fresh && lease.updated_by === 'web' && handoverAge <= DEVICE_STALE_MINUTES) {
    return {
      mode: 'handed-over-wait',
      label: `已移交：${name}`,
      detail: '等待那台机器上线接管（启动托盘程序即可，15 秒内生效）',
    }
  }
  if (!fresh) {
    return {
      mode: 'active-offline',
      label: `管理端离线：${name}`,
      detail:
        lastSeen || heartbeatPayload.device_id === lease.active_device
          ? `最后一次在线 ${Math.round(minutesSince(lastSeen || heartbeat?.updated_at, now))} 分钟前，抓取已暂停`
          : '目标机从未上线，抓取已暂停',
    }
  }
  return {
    mode: 'managing',
    label: `管理端：${name}`,
    detail: `在线（${Math.max(0, Math.round(minutesSince(lastSeen || heartbeat?.updated_at, now)))} 分钟前上报）`,
  }
}
