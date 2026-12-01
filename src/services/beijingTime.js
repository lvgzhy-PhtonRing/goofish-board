// 北京时间显示工具：所有「抓取时间」等时间戳统一按 Asia/Shanghai 渲染，
// 与本地端 src/services/beijing_time.py 呼应，不跟随浏览者电脑时区。
//
// 背景：此前各模块用 new Date(value) + getHours() 渲染，跟随浏览器本地时区——
// 看的人电脑是北京时区时碰巧正确，换成 UTC 环境就偏 8 小时。这里用 Intl 固定时区。

const TZ = 'Asia/Shanghai'

// 闲鱼/后端返回的时间多为北京时间，且可能是 `YYYY-MM-DD HH:MM:SS`（空格分隔、无时区）。
// 空格分隔的裸时间按北京时间解释，避免被当成 UTC。
function parse(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (!value) return null
  const text = String(value).trim()
  if (!text) return null
  const normalized = text.includes('T') ? text : text.replace(' ', 'T')
  // 无时区后缀的按北京时间（+08:00）解释
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}+08:00`
  const date = new Date(withZone)
  return Number.isNaN(date.getTime()) ? null : date
}

// 用 Intl 把时刻投影到北京时区，再取各字段
function bjParts(date) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const parts = {}
  for (const { type, value } of fmt.formatToParts(date)) parts[type] = value
  return parts
}

const pad = (n) => String(n).padStart(2, '0')

/**
 * 完整北京时间：`2026-11-29 17:57:28`。
 * fallback 为空则原样返回输入（便于调试异常值）。
 */
export function formatDateTime(value, fallback = '') {
  const date = parse(value)
  if (!date) return fallback || String(value ?? '')
  const p = bjParts(date)
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}

/** 到分钟：`11-29 17:57`（用于状态栏等紧凑场景）。 */
export function formatShort(value, fallback = '—') {
  const date = parse(value)
  if (!date) return fallback || String(value ?? '')
  const p = bjParts(date)
  return `${p.month}-${p.day} ${p.hour}:${p.minute}`
}

/** 仅日期：`2026-11-29`。 */
export function formatDate(value, fallback = '') {
  const date = parse(value)
  if (!date) return fallback || String(value ?? '')
  const p = bjParts(date)
  return `${p.year}-${p.month}-${p.day}`
}

/** 仅时间：`17:57`（用于归档等只显示时刻的场景）。 */
export function formatTime(value, fallback = '') {
  const date = parse(value)
  if (!date) return fallback || String(value ?? '')
  const p = bjParts(date)
  return `${p.hour}:${p.minute}`
}
