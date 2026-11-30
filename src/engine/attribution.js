// 归因计算（纯函数）：基线/效果窗口、对照校正、状态判定。
// 快照输入统一为 { windowStart, windowEnd, rows[], deletedAt? }。
// F3：全部按北京日期字符串比较。
// F4：缺失值按 null，按指标统计对照件数。
// F5：重发用旧品基线 + 新品效果。
import { toDay } from '../services/events.js'

export const METRICS = ['exposure', 'exposurePeople', 'viewCount', 'viewPeople', 'inquiry']
const DAY_MS = 86_400_000
const WINDOW_LIMIT_DAYS = 7
const MIN_CONTROLS = 5
const MAX_WAIT_DAYS = 14

function dayNumber(day) {
  if (!day) return null
  const time = Date.parse(`${day}T00:00:00Z`)
  return Number.isFinite(time) ? time / DAY_MS : null
}

function dayDiff(a, b) {
  const da = dayNumber(a)
  const db = dayNumber(b)
  return da === null || db === null ? null : Math.abs(da - db)
}

function withinDays(a, b, limit) {
  const diff = dayDiff(a, b)
  return diff !== null && diff <= limit
}

function overlapsDay(start, end, from, to) {
  return Boolean(start && end && from && to && start <= to && end >= from)
}

function rowOf(snapshot, itemId) {
  return (snapshot?.rows || []).find((row) => String(row.itemId) === String(itemId)) || null
}

function metricOf(row, key) {
  const value = row?.[key]
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

// 重发截止日 = min(旧品最近一次下架日, 重发日)；无下架记录用重发日。
function repostCutoff(actionDay, oldItemId, allActions) {
  const offlineDays = (allActions || [])
    .filter(
      (entry) =>
        entry &&
        !entry.revoked &&
        String(entry.itemId) === oldItemId &&
        entry.type === 'offline',
    )
    .map((entry) => toDay(entry.occurredAt))
    .filter(Boolean)
    .sort()
  const last = offlineDays.at(-1)
  return last && last < actionDay ? last : actionDay
}

export function compare({
  action,
  snapshots = [],
  allActions = [],
  promotions = [],
  items = [],
  today = new Date(),
}) {
  const actionDay = toDay(action?.occurredAt)
  const itemId = String(action?.itemId || '')
  const oldItemId = String(action?.oldItemId || '')
  const isRepost = Boolean(oldItemId) && oldItemId !== itemId
  if (!actionDay || !itemId) {
    return { status: 'missing', lowControl: false, reason: 'INVALID_ACTION', metrics: {} }
  }

  const valid = snapshots
    .filter((snapshot) => !snapshot.deletedAt)
    .map((snapshot) => ({
      ...snapshot,
      startDay: toDay(snapshot.windowStart),
      endDay: toDay(snapshot.windowEnd),
    }))
    .filter((snapshot) => snapshot.startDay && snapshot.endDay)
    .sort((a, b) => a.endDay.localeCompare(b.endDay))

  const cutoffDay = isRepost ? repostCutoff(actionDay, oldItemId, allActions) : actionDay

  const baseline = [...valid].reverse().find((snapshot) => {
    if (isRepost) {
      return (
        snapshot.endDay < cutoffDay &&
        withinDays(cutoffDay, snapshot.endDay, WINDOW_LIMIT_DAYS) &&
        Boolean(rowOf(snapshot, oldItemId))
      )
    }
    return snapshot.endDay < actionDay && withinDays(actionDay, snapshot.endDay, WINDOW_LIMIT_DAYS)
  })
  if (!baseline) {
    return { status: 'missing', lowControl: false, reason: 'NO_BASELINE', metrics: {} }
  }

  const effect = valid.find(
    (snapshot) =>
      snapshot.startDay > actionDay && withinDays(snapshot.startDay, actionDay, WINDOW_LIMIT_DAYS),
  )
  if (!effect) {
    const todayDay = toDay(today) || actionDay
    const possible = withinDays(todayDay, actionDay, MAX_WAIT_DAYS)
    return {
      status: possible ? 'waiting' : 'missing',
      lowControl: false,
      reason: possible ? 'WAITING_EFFECT' : 'NO_EFFECT',
      baseline: { start: baseline.startDay, end: baseline.endDay },
      metrics: {},
    }
  }

  const rangeStartDay = baseline.startDay
  const rangeEndDay = effect.endDay
  const baselineItemId = isRepost ? oldItemId : itemId
  const baseRow = rowOf(baseline, baselineItemId)
  const effectRow = rowOf(effect, itemId)
  if (!baseRow || !effectRow) {
    return { status: 'missing', lowControl: false, reason: 'ITEM_NOT_IN_SNAPSHOT', metrics: {} }
  }

  const mixedByAction = allActions.some((other) => {
    if (!other || other === action) return false
    if (other.revoked) return false
    const day = toDay(other.occurredAt)
    if (!day) return false
    // 同一商品、同一天的多个动作视为一组，彼此不算混合
    if (day === actionDay) return false
    const otherItem = String(other.itemId || '')
    if (isRepost) {
      if (otherItem === oldItemId) {
        // 旧品本次下架事件不算混合
        if (other.type === 'offline' && day >= cutoffDay) return false
        return day >= rangeStartDay && day <= cutoffDay
      }
      if (otherItem === itemId) {
        return day >= actionDay && day <= rangeEndDay
      }
      return false
    }
    if (otherItem !== itemId) return false
    return day >= rangeStartDay && day <= rangeEndDay
  })

  const todayDay = toDay(today) || actionDay
  const mixedByPromo = promotions.some((promo) => {
    const ids = (promo.item_ids || []).map(String)
    const start = toDay(promo.startDay || promo.start_at)
    const end = toDay(promo.endDay || promo.end_at) || todayDay
    if (isRepost) {
      if (ids.includes(oldItemId) && overlapsDay(start, end, rangeStartDay, cutoffDay)) return true
      if (ids.includes(itemId) && overlapsDay(start, end, actionDay, rangeEndDay)) return true
      return false
    }
    if (!ids.includes(itemId)) return false
    return overlapsDay(start, end, rangeStartDay, rangeEndDay)
  })

  const excludeIds = new Set([itemId])
  if (isRepost) excludeIds.add(oldItemId)

  const baseIds = new Set((baseline.rows || []).map((row) => String(row.itemId)))
  const effectIds = new Set((effect.rows || []).map((row) => String(row.itemId)))

  const controlIds = [...baseIds]
    .filter((id) => effectIds.has(id) && !excludeIds.has(id))
    .filter((id) => {
      const actions = allActions.filter((entry) => String(entry.itemId) === id && !entry.revoked)
      if (!actions.length) return true
      return !actions.some((entry) => {
        const day = toDay(entry.occurredAt)
        return Boolean(day && day >= rangeStartDay && day <= rangeEndDay)
      })
    })
    .filter((id) => {
      return !promotions.some((promo) => {
        if (!(promo.item_ids || []).map(String).includes(id)) return false
        const start = toDay(promo.startDay || promo.start_at)
        const end = toDay(promo.endDay || promo.end_at) || todayDay
        return overlapsDay(start, end, rangeStartDay, rangeEndDay)
      })
    })
    .filter((id) => {
      const item = (items || []).find((entry) => String(entry.itemId) === id)
      if (!item?.createTime) return true
      const created = toDay(item.createTime)
      return !created || created < baseline.startDay
    })

  const lowControl = controlIds.length < MIN_CONTROLS
  const metrics = {}
  for (const key of METRICS) {
    const base = metricOf(baseRow, key)
    const effectValue = metricOf(effectRow, key)
    let sumBase = 0
    let sumEffect = 0
    let controlCount = 0
    for (const id of controlIds) {
      const controlBase = metricOf(rowOf(baseline, id), key)
      const controlEffect = metricOf(rowOf(effect, id), key)
      if (controlBase === null || controlEffect === null) continue
      sumBase += controlBase
      sumEffect += controlEffect
      controlCount += 1
    }
    const metricLowControl = controlCount < MIN_CONTROLS
    const ratioValue = sumBase > 0 ? sumEffect / sumBase : null
    const expected =
      metricLowControl || base === null || ratioValue === null ? null : base * ratioValue
    const delta = expected === null || effectValue === null ? null : effectValue - expected
    const lift = expected && expected !== 0 && delta !== null ? delta / expected : null
    metrics[key] = {
      base,
      effect: effectValue,
      expected,
      delta,
      lift,
      controlCount,
      lowControl: metricLowControl,
    }
  }

  return {
    status: mixedByAction || mixedByPromo ? 'mixed' : 'comparable',
    lowControl,
    reason: mixedByAction || mixedByPromo ? 'MIXED' : lowControl ? 'LOW_CONTROL' : null,
    baseline: { start: baseline.startDay, end: baseline.endDay },
    effect: { start: effect.startDay, end: effect.endDay },
    controlIds,
    metrics,
  }
}
