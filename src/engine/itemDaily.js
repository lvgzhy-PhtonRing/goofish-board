// 商品级单日序列与早期信号（纯函数，无网络）。
// 数据来自 goofish_vitality.payload.daily: { days: { 'YYYY-MM-DD': { items: [...] } } }

const SERIES_KEYS = [
  'exposure',
  'exposurePeople',
  'viewCount',
  'viewPeople',
  'inquiry',
  'payCount',
  'payOrder',
  'payAmount',
  'conversion',
]

// 可安全加总的指标；人数类不做早期信号，避免口径争议
const EARLY_KEYS = ['exposure', 'viewCount', 'payOrder']

function num(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function addDays(day, delta) {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + delta)
  return date.toISOString().slice(0, 10)
}

export function itemDailySeries(daily, itemId) {
  const days = daily?.days || {}
  const target = String(itemId ?? '')
  const rows = []
  for (const [day, entry] of Object.entries(days)) {
    const item = (entry?.items || []).find((row) => String(row?.itemId ?? '') === target)
    if (!item) continue
    const point = { day }
    for (const key of SERIES_KEYS) point[key] = num(item[key])
    rows.push(point)
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day))
}

function average(rows) {
  const result = {}
  for (const key of EARLY_KEYS) {
    const values = rows.map((row) => row[key]).filter((value) => value !== null)
    result[key] = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  }
  return result
}

/**
 * 动作后 3 天早期信号：基线取动作日前 7 天（至少 4 天），效果取动作日后 3 天（至少 2 天）。
 * @returns {{status:'ready'|'waiting'|'missing', reason:string|null, effectDays:number,
 *   baseline:Object|null, effect:Object|null, lift:Object|null}}
 */
export function earlySignal(
  daily,
  { itemId, actionDay, effectWindow = 3, baselineWindow = 7, minBaseline = 4, minEffect = 2 } = {},
) {
  const empty = { status: 'missing', reason: 'INVALID_ACTION', effectDays: 0, baseline: null, effect: null, lift: null }
  if (!actionDay) return empty

  const byDay = new Map(itemDailySeries(daily, itemId).map((row) => [row.day, row]))
  const baselineRows = []
  for (let i = 1; i <= baselineWindow; i += 1) {
    const row = byDay.get(addDays(actionDay, -i))
    if (row) baselineRows.push(row)
  }
  const effectRows = []
  for (let i = 1; i <= effectWindow; i += 1) {
    const row = byDay.get(addDays(actionDay, i))
    if (row && EARLY_KEYS.some((key) => row[key] !== null)) effectRows.push(row)
  }

  if (baselineRows.length < minBaseline) {
    return { status: 'missing', reason: 'BASELINE', effectDays: effectRows.length, baseline: null, effect: null, lift: null }
  }

  const baseline = average(baselineRows)
  const effect = effectRows.length ? average(effectRows) : null
  if (effectRows.length < minEffect) {
    return { status: 'waiting', reason: 'EFFECT', effectDays: effectRows.length, baseline, effect, lift: null }
  }

  const lift = {}
  for (const key of EARLY_KEYS) {
    const base = baseline[key]
    const value = effect[key]
    lift[key] = base && base > 0 && value !== null ? (value - base) / base : null
  }
  return { status: 'ready', reason: null, effectDays: effectRows.length, baseline, effect, lift }
}
