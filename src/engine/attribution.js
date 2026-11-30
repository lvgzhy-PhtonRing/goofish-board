// 归因计算（纯函数）：基线/效果窗口、对照校正、状态判定。
// 快照输入统一为 { windowStart, windowEnd, rows[], deletedAt? }。

export const METRICS = ['exposure', 'exposurePeople', 'viewCount', 'viewPeople', 'inquiry']
const DAY_MS = 86_400_000
const WINDOW_LIMIT_DAYS = 7
const MIN_CONTROLS = 5
const MAX_WAIT_DAYS = 14

function toDate(value) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function dayDiff(a, b) {
  return Math.abs(a.getTime() - b.getTime()) / DAY_MS
}

function rowOf(snapshot, itemId) {
  return (snapshot?.rows || []).find((row) => String(row.itemId) === String(itemId)) || null
}

function metricOf(row, key) {
  const value = Number(row?.[key])
  return Number.isFinite(value) ? value : 0
}

function overlaps(start, end, from, to) {
  return Boolean(start && end && from && to && start <= to && end >= from)
}

export function compare({
  action,
  snapshots = [],
  allActions = [],
  promotions = [],
  items = [],
  today = new Date(),
}) {
  const actionDay = toDate(action?.occurredAt)
  const itemId = String(action?.itemId || '')
  if (!actionDay || !itemId) {
    return { status: 'missing', lowControl: false, reason: 'INVALID_ACTION', metrics: {} }
  }

  const valid = snapshots
    .filter((snapshot) => !snapshot.deletedAt)
    .map((snapshot) => ({
      ...snapshot,
      start: toDate(snapshot.windowStart),
      end: toDate(snapshot.windowEnd),
    }))
    .filter((snapshot) => snapshot.start && snapshot.end)
    .sort((a, b) => a.end - b.end)

  const baseline = [...valid]
    .reverse()
    .find((snapshot) => snapshot.end < actionDay && dayDiff(actionDay, snapshot.end) <= WINDOW_LIMIT_DAYS)
  if (!baseline) {
    return { status: 'missing', lowControl: false, reason: 'NO_BASELINE', metrics: {} }
  }

  const effect = valid.find(
    (snapshot) => snapshot.start > actionDay && dayDiff(snapshot.start, actionDay) <= WINDOW_LIMIT_DAYS,
  )
  if (!effect) {
    const possible = dayDiff(toDate(today) || actionDay, actionDay) <= MAX_WAIT_DAYS
    return {
      status: possible ? 'waiting' : 'missing',
      lowControl: false,
      reason: possible ? 'WAITING_EFFECT' : 'NO_EFFECT',
      baseline: { start: baseline.start.toISOString(), end: baseline.end.toISOString() },
      metrics: {},
    }
  }

  const rangeStart = baseline.start
  const rangeEnd = effect.end

  const mixedByAction = allActions.some((other) => {
    if (!other || other === action) return false
    if (other.revoked) return false
    if (String(other.itemId) !== itemId) return false
    const at = toDate(other.occurredAt)
    return Boolean(at && at >= rangeStart && at <= rangeEnd)
  })
  const mixedByPromo = promotions.some((promo) => {
    if (!(promo.item_ids || []).map(String).includes(itemId)) return false
    const start = toDate(promo.start_at)
    const end = promo.end_at ? toDate(promo.end_at) : toDate(today)
    return overlaps(start, end, rangeStart, rangeEnd)
  })

  const baseIds = new Set((baseline.rows || []).map((row) => String(row.itemId)))
  const effectIds = new Set((effect.rows || []).map((row) => String(row.itemId)))
  const itemById = new Map((allActions || []).map((entry) => [String(entry.itemId), entry]))

  const controlIds = [...baseIds]
    .filter((id) => effectIds.has(id) && id !== itemId)
    .filter((id) => {
      const actions = allActions.filter(
        (entry) => String(entry.itemId) === id && !entry.revoked,
      )
      if (!actions.length) return true
      return !actions.some((entry) => {
        const at = toDate(entry.occurredAt)
        return Boolean(at && at >= rangeStart && at <= rangeEnd)
      })
    })
    .filter((id) => {
      return !promotions.some((promo) => {
        if (!(promo.item_ids || []).map(String).includes(id)) return false
        const start = toDate(promo.start_at)
        const end = promo.end_at ? toDate(promo.end_at) : toDate(today)
        return overlaps(start, end, rangeStart, rangeEnd)
      })
    })
    .filter((id) => {
      const meta = itemById.get(id)
      void meta
      const item = (items || []).find((entry) => String(entry.itemId) === id)
      if (!item?.createTime) return true
      const created = toDate(item.createTime)
      return !created || created < baseline.start
    })

  const baseRow = rowOf(baseline, itemId)
  const effectRow = rowOf(effect, itemId)
  if (!baseRow || !effectRow) {
    return { status: 'missing', lowControl: false, reason: 'ITEM_NOT_IN_SNAPSHOT', metrics: {} }
  }

  const lowControl = controlIds.length < MIN_CONTROLS
  const metrics = {}
  for (const key of METRICS) {
    const base = metricOf(baseRow, key)
    const effectValue = metricOf(effectRow, key)
    let sumBase = 0
    let sumEffect = 0
    for (const id of controlIds) {
      sumBase += metricOf(rowOf(baseline, id), key)
      sumEffect += metricOf(rowOf(effect, id), key)
    }
    const ratioValue = sumBase > 0 ? sumEffect / sumBase : null
    const expected = ratioValue === null ? null : base * ratioValue
    const delta = expected === null ? null : effectValue - expected
    const lift = expected && expected !== 0 ? delta / expected : null
    metrics[key] =
      lowControl || ratioValue === null
        ? { base, effect: effectValue, expected: null, delta: null, lift: null }
        : { base, effect: effectValue, expected, delta, lift }
  }

  return {
    status: mixedByAction || mixedByPromo ? 'mixed' : 'comparable',
    lowControl,
    reason: mixedByAction || mixedByPromo ? 'MIXED' : lowControl ? 'LOW_CONTROL' : null,
    baseline: { start: baseline.start.toISOString(), end: baseline.end.toISOString() },
    effect: { start: effect.start.toISOString(), end: effect.end.toISOString() },
    controlIds,
    metrics,
  }
}
