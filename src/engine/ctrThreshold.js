// 点击率阈值：按本店在售商品的分布计算偏低线与很低线。
// 样本：在售、曝光 ≥100、曝光与浏览可解析；少于 20 件不判断。

export const MIN_SAMPLE = 20
export const MIN_EXPOSURE = 100
export const LOW_QUANTILE = 0.25
export const VERY_LOW_QUANTILE = 0.1

function percentile(sorted, p) {
  const n = sorted.length
  if (!n) return null
  const h = (n - 1) * p
  const lo = Math.floor(h)
  const hi = Math.ceil(h)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo])
}

export function ctrPercent(item) {
  const exposure = Number(item?.exposure)
  const views = Number(item?.viewCount)
  if (!Number.isFinite(exposure) || !Number.isFinite(views) || exposure <= 0) return null
  return (views / exposure) * 100
}

/**
 * @param {Array} items 活力条目
 * @param {Set<string>|null} onSaleIds 在售清单；null 表示清单不可用
 * @returns {{available:boolean, reason:string|null, sampleSize:number, low:number|null, veryLow:number|null}}
 */
export function computeCtrLines(items, onSaleIds) {
  if (!onSaleIds) {
    return {
      available: false,
      reason: 'STATUS_UNAVAILABLE',
      sampleSize: 0,
      low: null,
      veryLow: null,
    }
  }
  if (onSaleIds.size === 0) {
    return { available: false, reason: 'EMPTY_SNAPSHOT', sampleSize: 0, low: null, veryLow: null }
  }

  const values = []
  for (const item of items || []) {
    const itemId = String(item?.itemId ?? '').trim()
    if (!itemId || !onSaleIds.has(itemId)) continue
    const exposure = Number(item?.exposure)
    if (!Number.isFinite(exposure) || exposure < MIN_EXPOSURE) continue
    const ctr = ctrPercent(item)
    if (ctr === null) continue
    values.push(ctr)
  }
  values.sort((a, b) => a - b)

  const sampleSize = values.length
  if (sampleSize < MIN_SAMPLE) {
    return { available: false, reason: 'SAMPLE_TOO_SMALL', sampleSize, low: null, veryLow: null }
  }
  return {
    available: true,
    reason: null,
    sampleSize,
    low: percentile(values, LOW_QUANTILE),
    veryLow: percentile(values, VERY_LOW_QUANTILE),
  }
}

export function lineReasonText(reason) {
  if (reason === 'STATUS_UNAVAILABLE') return '在售清单不可用，暂不判断点击率高低'
  if (reason === 'EMPTY_SNAPSHOT') return '最近一次在售清单为空，未用于判断状态'
  if (reason === 'SAMPLE_TOO_SMALL') return '在售样本少于 20 件，暂不判断点击率高低'
  return ''
}
