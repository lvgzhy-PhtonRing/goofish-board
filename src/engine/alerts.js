// 经营预警纯函数：只用已有数据，不发起请求。
// 规则刻意保持少量、可解释：状态异常、曝光下滑、退款率偏高。

const BADGE_TITLES = new Set(['审核中', '审核不通过', '下架中', '违规下架', '禁售中'])
const MIN_WINDOW_DAYS = 4
const EXPOSURE_DROP_THRESHOLD = -0.3
const REFUND_RATE_THRESHOLD = 0.1
const MIN_PAY_ORDERS = 5

function num(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function sortedRows(dailyRows) {
  return (dailyRows || [])
    .filter((row) => row && row.day && row.payload)
    .sort((a, b) => String(a.day).localeCompare(String(b.day)))
}

function windowAverage(rows, key) {
  const values = rows.map((row) => num(row.payload?.[key])).filter((value) => value !== null)
  if (values.length < MIN_WINDOW_DAYS) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function windowSum(rows, key) {
  return rows.reduce((sum, row) => sum + (num(row.payload?.[key]) ?? 0), 0)
}

/**
 * @param {{dailyRows?: Array, latestShopItems?: Array, today?: Date}} input
 * @returns {Array<{key:string, level:'warning'|'danger', title:string, detail:string}>}
 */
export function buildAlerts({ dailyRows = [], latestShopItems = [], today = new Date() } = {}) {
  void today
  const alerts = []
  const rows = sortedRows(dailyRows)

  const badges = (latestShopItems || []).filter((item) =>
    BADGE_TITLES.has(String(item?.title || '').trim()),
  )
  if (badges.length) {
    const labels = badges.slice(0, 3).map((item) => String(item.title).trim())
    alerts.push({
      key: 'audit',
      level: 'warning',
      title: '商品状态异常',
      detail: `${badges.length} 件商品处于审核/异常状态（${labels.join('、')}${badges.length > 3 ? '…' : ''}）`,
    })
  }

  if (rows.length >= 8) {
    const recentAvg = windowAverage(rows.slice(-7), 'showPv')
    const previousAvg = windowAverage(rows.slice(-14, -7), 'showPv')
    if (recentAvg !== null && previousAvg !== null && previousAvg > 0) {
      const change = (recentAvg - previousAvg) / previousAvg
      if (change <= EXPOSURE_DROP_THRESHOLD) {
        alerts.push({
          key: 'exposure_drop',
          level: 'danger',
          title: '曝光明显下滑',
          detail: `近 7 天日均曝光 ${Math.round(recentAvg)}，较前 7 天 ${Math.round(previousAvg)} 下降 ${Math.abs(change * 100).toFixed(0)}%`,
        })
      }
    }
  }

  const last7 = rows.slice(-7)
  const payOrders = windowSum(last7, 'payOrdCnt')
  const refundOrders = windowSum(last7, 'rfdOrdCnt')
  if (payOrders >= MIN_PAY_ORDERS && refundOrders / payOrders > REFUND_RATE_THRESHOLD) {
    alerts.push({
      key: 'refund_rate',
      level: 'warning',
      title: '退款率偏高',
      detail: `近 7 天退款 ${refundOrders} 单 / 支付 ${payOrders} 单（${((refundOrders / payOrders) * 100).toFixed(0)}%）`,
    })
  }

  return alerts
}
