// 自动化数据通道：待确认项与生命周期事件（多行表查询）。
import { ensureSession } from './supabaseClient.js'
import { buildEventKey } from './events.js'
import { normalizeSnapshotSeries } from './snapshotSeries.js'

const FETCH_TIMEOUT_MS = 20_000

export async function rest(config, session, path, options = {}, onSession) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const resp = await fetch(`${config.supabaseUrl}/rest/v1/${path}`, {
      ...options,
      headers: {
        apikey: config.publishableKey,
        Authorization: `Bearer ${session?.accessToken || config.publishableKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(options.headers || {}),
      },
      signal: controller.signal,
    })
    if (resp.status === 401 || resp.status === 403) {
      if (typeof onSession === 'function') onSession(null)
      throw new Error('登录已失效，请重新登录')
    }
    const text = await resp.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = { message: text }
    }
    if (!resp.ok) throw new Error(data?.message || `请求失败 (HTTP ${resp.status})`)
    return data
  } catch (error) {
    if (controller.signal.aborted) throw new Error('云端请求超时，请检查网络后重试')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchPending(config, session, onSession) {
  return rest(
    config,
    session,
    'goofish_pending?status=eq.pending&order=created_at.asc&select=*',
    {},
    onSession,
  )
}

export async function resolvePending(config, session, id, resolution, onSession) {
  return rest(
    config,
    session,
    `goofish_pending?id=eq.${id}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        status: 'resolved',
        resolution,
        resolved_at: new Date().toISOString(),
      }),
    },
    onSession,
  )
}

export async function insertEvent(config, session, event, onSession) {
  const dedupeKey = buildEventKey(event)
  const row = { ...event, owner_id: session?.user?.id || undefined }
  if (dedupeKey) row.dedupe_key = dedupeKey
  return rest(
    config,
    session,
    dedupeKey ? 'goofish_events?on_conflict=owner_id,dedupe_key' : 'goofish_events',
    {
      method: 'POST',
      body: JSON.stringify([row]),
      headers: dedupeKey
        ? { Prefer: 'resolution=ignore-duplicates,return=representation' }
        : undefined,
    },
    onSession,
  )
}

export async function revokeEvent(config, session, id, onSession) {
  return rest(
    config,
    session,
    `goofish_events?id=eq.${encodeURIComponent(String(id || ''))}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status: 'revoked', updated_at: new Date().toISOString() }),
    },
    onSession,
  )
}

export async function updateEvent(config, session, id, patch, onSession) {
  return rest(
    config,
    session,
    `goofish_events?id=eq.${encodeURIComponent(String(id || ''))}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
    },
    onSession,
  )
}

export async function fetchEvents(config, session, onSession, limit = 1000) {
  return rest(
    config,
    session,
    `goofish_events?status=eq.active&order=occurred_at.desc&limit=${limit}&select=*`,
    {},
    onSession,
  )
}

export async function fetchShopMetrics(config, session, onSession, limit = 30) {
  return rest(
    config,
    session,
    `goofish_shop_metrics?order=created_at.desc&limit=${limit}&select=*`,
    {},
    onSession,
  )
}

export async function fetchShopStatus(config, session, onSession) {
  let nextSession = session
  try {
    nextSession = await ensureSession(config, session, onSession)
  } catch {
    nextSession = session
  }
  const rows = await rest(
    config,
    nextSession,
    'goofish_shop_status?complete=eq.true&order=created_at.desc&limit=1&select=payload,captured_at,count',
    {},
    onSession,
  )
  return rows?.[0] || null
}

// ---------- 抓取指令与心跳（W1-1） ----------

export async function fetchHeartbeat(config, session, onSession) {
  const rows = await rest(
    config,
    session,
    'goofish_heartbeat?select=payload,updated_at&limit=1',
    {},
    onSession,
  )
  return rows?.[0] || null
}

export async function fetchLatestCommand(config, session, onSession) {
  const rows = await rest(
    config,
    session,
    'goofish_commands?type=eq.capture&order=created_at.desc&limit=1&select=id,status,progress,error,created_at,expires_at',
    {},
    onSession,
  )
  return rows?.[0] || null
}

export async function fetchLatestSnapshot(config, session, onSession) {
  const rows = await rest(
    config,
    session,
    'goofish_snapshots?deleted_at=is.null&window_start=not.is.null&order=fetched_at.desc&limit=1&select=fetched_at,window_start,window_end,source_file,item_count',
    {},
    onSession,
  )
  return rows?.[0] || null
}

export async function fetchSnapshotSeries(config, session, onSession, limit = 200) {
  const rows = await rest(
    config,
    session,
    `goofish_snapshots?deleted_at=is.null&window_start=not.is.null&order=fetched_at.desc&limit=${limit}&select=fetched_at,window_start,window_end,payload`,
    {},
    onSession,
  )
  return normalizeSnapshotSeries(rows)
}

export async function fetchDailyMetrics(config, session, onSession, limit = 400) {
  const rows = await rest(
    config,
    session,
    `goofish_daily_metrics?order=day.desc&limit=${limit}&select=day,payload,updated_at`,
    {},
    onSession,
  )
  return Array.isArray(rows) ? rows : []
}

export async function fetchPromoStats(config, session, onSession, limit = 1000) {
  const rows = await rest(
    config,
    session,
    `goofish_promo_item_stats?order=date_start.desc,item_id.asc&limit=${limit}&select=item_id,date_start,date_end,spend,exposure,clicks,gmv,raw`,
    {},
    onSession,
  )
  return Array.isArray(rows) ? rows : []
}

export async function fetchPromotions(config, session, onSession, type) {
  const filter = type ? `type=eq.${encodeURIComponent(type)}&` : ''
  const rows = await rest(
    config,
    session,
    `goofish_promotions?${filter}status=eq.active&order=start_at.desc&select=*`,
    {},
    onSession,
  )
  return Array.isArray(rows) ? rows : []
}

export async function createPromotion(config, session, payload, onSession) {
  const ownerId = session?.user?.id
  if (!ownerId) throw new Error('未登录，无法新建促销')
  const rows = await rest(
    config,
    session,
    'goofish_promotions',
    { method: 'POST', body: JSON.stringify([{ owner_id: ownerId, ...payload }]) },
    onSession,
  )
  return rows?.[0] || null
}

export async function updatePromotion(config, session, id, patch, onSession) {
  return rest(
    config,
    session,
    `goofish_promotions?id=eq.${encodeURIComponent(String(id || ''))}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    onSession,
  )
}

export async function fetchPromoFees(config, session, onSession) {
  const rows = await rest(
    config,
    session,
    'goofish_promo_fees?order=order_id.desc&select=*&limit=500',
    {},
    onSession,
  )
  return Array.isArray(rows) ? rows : []
}

export async function fetchSnapshots(config, session, onSession, limit = 30) {
  const rows = await rest(
    config,
    session,
    `goofish_snapshots?order=fetched_at.desc&limit=${limit}&select=id,fetched_at,item_count,window_start,window_end,source_file,deleted_at`,
    {},
    onSession,
  )
  return Array.isArray(rows) ? rows : []
}

export async function fetchCaptures(config, session, onSession, limit = 20) {
  const rows = await rest(
    config,
    session,
    `goofish_captures?order=started_at.desc&limit=${limit}&select=id,trigger,started_at,finished_at,ok,reason,counts`,
    {},
    onSession,
  )
  return Array.isArray(rows) ? rows : []
}

export async function createCommand(config, session, type, params, onSession) {
  const ownerId = session?.user?.id
  if (!ownerId) throw new Error('未登录，无法发起指令')
  const rows = await rest(
    config,
    session,
    'goofish_commands',
    { method: 'POST', body: JSON.stringify([{ owner_id: ownerId, type, params }]) },
    onSession,
  )
  return rows?.[0] || null
}

export async function hasCaptureSucceededSince(config, session, sinceIso, onSession) {
  const rows = await rest(
    config,
    session,
    `goofish_captures?ok=eq.true&started_at=gte.${encodeURIComponent(sinceIso)}&select=id&limit=1`,
    {},
    onSession,
  )
  return Array.isArray(rows) && rows.length > 0
}

export async function expirePendingCaptures(config, session, onSession) {
  const now = new Date().toISOString()
  await rest(
    config,
    session,
    `goofish_commands?status=eq.pending&expires_at=lt.${encodeURIComponent(now)}`,
    { method: 'PATCH', body: JSON.stringify({ status: 'expired' }) },
    onSession,
  )
}

export async function createCaptureCommand(config, session, onSession) {
  const ownerId = session?.user?.id
  if (!ownerId) throw new Error('未登录，无法请求抓取')
  await expirePendingCaptures(config, session, onSession)
  try {
    const rows = await rest(
      config,
      session,
      'goofish_commands',
      {
        method: 'POST',
        body: JSON.stringify([{ owner_id: ownerId, type: 'capture', params: {} }]),
      },
      onSession,
    )
    return { queued: true, row: rows?.[0] || null }
  } catch (error) {
    const message = String(error?.message || '')
    // 唯一索引冲突（已有一条待执行抓取）视为已排队
    if (message.includes('23505') || message.includes('duplicate') || message.includes('conflict')) {
      return { queued: true, row: null }
    }
    throw error
  }
}
