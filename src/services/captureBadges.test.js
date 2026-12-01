import { describe, expect, it } from 'vitest'
import {
  KEY_CODE_FALLBACK,
  overallTone,
  pillClass,
  statusDot,
  stepCode,
  stepStatus,
} from './captureBadges.js'

describe('captureBadges', () => {
  it('每个编号都有对应胶囊样式', () => {
    for (const code of ['CDP01', 'CDP02', 'CDP03', 'CDP04', 'CDP05', 'CDP06', 'IMP01', 'IMP02', 'SYNC']) {
      expect(pillClass(code)).toBeTruthy()
    }
  })

  it('未知编号回落到中性灰胶囊', () => {
    expect(pillClass('CDP99')).toBe('bg-slate-100 text-slate-600 border-slate-200')
    expect(pillClass('')).toBe('bg-slate-100 text-slate-600 border-slate-200')
  })

  it('stepCode 优先用后端下发的编号，缺失时按 key 兜底', () => {
    expect(stepCode('CDP02', 'orders')).toBe('CDP02')
    expect(stepCode(undefined, 'status')).toBe(KEY_CODE_FALLBACK.status)
    expect(stepCode(undefined, 'unknown')).toBe('')
  })

  it('状态圆点覆盖四种状态，未知回落灰色', () => {
    expect(statusDot('success')).toContain('emerald')
    expect(statusDot('partial')).toContain('amber')
    expect(statusDot('failed')).toContain('rose')
    expect(statusDot('skip')).toContain('slate')
    expect(statusDot('none')).toContain('slate')
    expect(statusDot('nope')).toBe(statusDot('none'))
  })

  it('跳过优先于成败：skipped=跳过，即使 ok=true', () => {
    expect(stepStatus({ ok: true, skipped: true, has: true })).toBe('skip')
    expect(stepStatus({ ok: true, has: true })).toBe('success')
    expect(stepStatus({ ok: false, has: true })).toBe('failed')
    expect(stepStatus({})).toBe('none')
  })

  it('总状态色板：成功绿、部分黄、失败红、未知灰', () => {
    expect(overallTone('success').text).toContain('emerald')
    expect(overallTone('partial').text).toContain('amber')
    expect(overallTone('failed').text).toContain('rose')
    expect(overallTone('weird').text).toContain('slate')
  })
})