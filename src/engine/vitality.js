// 商品诊断纯函数：上架天数、曝光分位、诊断标签（无网络）。
// 标签互斥，按「成交中 → 新品观察 → 7天无曝光 → 有询单未成交 → 点击率偏低 → 曝光偏少 → 平稳」顺序取第一个命中。

function num(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** 今天 - createTime 的整天数；空值 / 非法 / 未来日期返回 null。 */
export function daysSince(createTime, today = new Date()) {
  const match = String(createTime || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return null
  const created = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  const now = new Date(today)
  const current = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.floor((current - created) / 86_400_000)
  return days >= 0 ? days : null
}

function percentile(sorted, p) {
  const n = sorted.length
  if (!n) return null
  const h = (n - 1) * p
  const lo = Math.floor(h)
  const hi = Math.ceil(h)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo])
}

/** 有指标商品的曝光 P75；样本为空返回 null。 */
export function exposureP75(items) {
  const values = []
  for (const item of items || []) {
    if (item?.metricsMissing) continue
    const exposure = num(item?.exposure)
    if (exposure !== null && exposure > 0) values.push(exposure)
  }
  values.sort((a, b) => a - b)
  return percentile(values, 0.75)
}

/**
 * @param {object} item 活力条目
 * @param {{ctr:number|null, ctrLow:number|null, today?:Date}} options
 *   ctr 为百分数（0-100），与 ctrThreshold 口径一致
 * @returns {{key:string,label:string}|null}
 */
export function diagnoseItem(item, { ctr = null, ctrLow = null, today = new Date() } = {}) {
  if (!item) return null

  const pay = num(item.payCount)
  if (pay !== null && pay >= 1) return { key: 'selling', label: '成交中' }

  const days = daysSince(item.createTime, today)
  if (days !== null && days < 7) return { key: 'new', label: '新品观察' }

  if (item.metricsMissing) return { key: 'no_traffic', label: '7天无曝光' }

  const inquiry = num(item.inquiry)
  if (inquiry !== null && inquiry > 0) return { key: 'inquiry', label: '有询单未成交' }

  const exposure = num(item.exposure)
  if (
    exposure !== null &&
    exposure >= 100 &&
    ctr !== null &&
    ctrLow !== null &&
    ctr < ctrLow
  ) {
    return { key: 'low_ctr', label: '点击率偏低' }
  }

  if (exposure !== null && exposure < 100) {
    return { key: 'low_exposure', label: '曝光偏少' }
  }

  return { key: 'normal', label: '平稳' }
}
