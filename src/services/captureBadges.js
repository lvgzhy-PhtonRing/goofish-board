// CDP 抓取分项的统一编号 + 颜色胶囊（网页看板）。
// 编号由本地后端 capture_status.py 下发（CDP01–CDP05），这里只负责「样式」：
//   胶囊色 = 固定代表分项本身（识别用）
//   状态圆点 = 成功/部分成功/失败/跳过（成败用）
// ⚠️ 本文件须与本地 web-ui/src/lib/captureBadges.ts 保持内容一致。

export const STEP_PILL = {
  CDP01: 'bg-indigo-50 text-indigo-700 border-indigo-200', // 订单
  CDP02: 'bg-sky-50 text-sky-700 border-sky-200', // 在售清单
  CDP03: 'bg-violet-50 text-violet-700 border-violet-200', // 事件
  CDP04: 'bg-teal-50 text-teal-700 border-teal-200', // 每日趋势
  CDP05: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200', // 全店快照
  CDP06: 'bg-slate-100 text-slate-600 border-slate-200', // 商品活力（独立）
  IMP01: 'bg-white text-slate-600 border-dashed border-slate-300', // 活力 Excel
  IMP02: 'bg-white text-slate-600 border-dashed border-slate-300', // 促销 Excel
  SYNC: 'bg-white text-slate-600 border-dashed border-slate-300', // 同步到云
}

// 旧数据无编号时，按分项 key 兜底映射
export const KEY_CODE_FALLBACK = {
  orders: 'CDP01',
  status: 'CDP02',
  events: 'CDP03',
  metrics: 'CDP04',
  shopMetrics: 'CDP05',
  vitality: 'CDP06',
}

export function stepCode(code, key) {
  if (code) return code
  if (key && KEY_CODE_FALLBACK[key]) return KEY_CODE_FALLBACK[key]
  return ''
}

export function pillClass(code) {
  return STEP_PILL[code] || 'bg-slate-100 text-slate-600 border-slate-200'
}

export const STATUS_DOT = {
  success: 'bg-emerald-500',
  partial: 'bg-amber-500',
  failed: 'bg-rose-500',
  skip: 'bg-slate-300',
  none: 'bg-slate-300',
}

export function statusDot(status) {
  return STATUS_DOT[status] || STATUS_DOT.none
}

export function stepStatus({ ok, skipped, has } = {}) {
  if (skipped) return 'skip'
  if (ok) return 'success'
  if (has) return 'failed'
  return 'none'
}

export function overallTone(overall) {
  if (overall === 'success') return { text: 'text-emerald-600', dot: STATUS_DOT.success }
  if (overall === 'partial') return { text: 'text-amber-600', dot: STATUS_DOT.partial }
  if (overall === 'failed') return { text: 'text-rose-600', dot: STATUS_DOT.failed }
  return { text: 'text-slate-400', dot: STATUS_DOT.none }
}