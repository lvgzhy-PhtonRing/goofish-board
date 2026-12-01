import { describe, expect, it } from 'vitest'
import { formatDate, formatDateTime, formatShort, formatTime } from './beijingTime.js'

describe('beijingTime', () => {
  it('把带 +08:00 的 ISO 时间格式化为北京时间', () => {
    expect(formatDateTime('2026-11-29T17:57:28+08:00')).toBe('2026-11-29 17:57:28')
  })

  it('把 UTC 时间折算到北京时间（+8）', () => {
    // UTC 09:57:28 → 北京 17:57:28
    expect(formatDateTime('2026-11-29T09:57:28+00:00')).toBe('2026-11-29 17:57:28')
    expect(formatDateTime('2026-11-29T09:57:28Z')).toBe('2026-11-29 17:57:28')
  })

  it('空格分隔、无时区的裸时间按北京时间解释', () => {
    expect(formatDateTime('2026-11-29 17:57:28')).toBe('2026-11-29 17:57:28')
  })

  it('不跟随浏览器本地时区（固定 Asia/Shanghai）', () => {
    // 无论测试环境本地时区是什么，UTC 16:00 恒为北京次日 00:00
    expect(formatDateTime('2026-11-29T16:00:00Z')).toBe('2026-11-30 00:00:00')
  })

  it('formatShort / formatDate / formatTime 输出对应片段', () => {
    expect(formatShort('2026-11-29T17:57:28+08:00')).toBe('11-29 17:57')
    expect(formatDate('2026-11-29T17:57:28+08:00')).toBe('2026-11-29')
    expect(formatTime('2026-11-29T17:57:28+08:00')).toBe('17:57')
  })

  it('无法解析时回退', () => {
    expect(formatDateTime('', '—')).toBe('—')
    expect(formatDateTime('not-a-date', 'fallback')).toBe('fallback')
    expect(formatShort(null)).toBe('—')
  })
})
