# 数据时点可解释性（P0）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让经营趋势与分析中心的每个「空值 / 等待」都显示原因和预计更新日期，默认选中最近有数据的日期。

**Architecture:** 在 `trend.js` 增加纯函数承载日期推导，组件只负责展示；`AnalysisModule` 用已加载的快照区间生成覆盖说明。不改数据源与归因算法。

**Tech Stack:** Vue 3 `<script setup>`、Vitest、Vite。

**Spec:** `docs/superpowers/specs/2026-12-06-analytics-timeline-p0-design.md`

## Global Constraints

- 统计口径保持完整 7 天窗口，不放宽。
- 所有新增日期展示为 `YYYY-MM-DD` 或 `MM-DD`，北京时间。
- 不新增网络请求；不修改 Supabase 表结构。
- 文案使用中文，不引入 emoji。

## Review Focus

- 跨年 / 跨月日期加法正确（`2026-12-30 → 2027-01-07`）。
- `latestDataDay` 为 null 时不能白屏，回退到事件日。
- 选中日早于数据覆盖期时显示「数据不足」，不能误标「次日更新」。
- 分析中心快照为空数组时不抛错，覆盖说明不渲染。
- 事件卡片缺少 `occurred_at` 时预计日期留空，不显示 `NaN`。

---

### Task 1: `trend.js` 日期推导纯函数

**Files:**
- Modify: `src/engine/trend.js`
- Test: `src/engine/trend.test.js`

**Interfaces:**
- Produces:
  - `afterWindow(day: string): { start: string, end: string, expected: string } | null`
  - `pickDefaultDay(eventDays: string[], latestDataDay: string | null): string`
  - `dayContext(...)` 返回值新增 `afterWindow: { start, end, expected } | null`

- [ ] **Step 1: Write the failing tests**

在 `trend.test.js` 增加：

```js
import { afterWindow, pickDefaultDay } from './trend.js'

describe('afterWindow', () => {
  it('returns the 7-day window after the action day and the expected capture day', () => {
    expect(afterWindow('2026-11-30')).toEqual({
      start: '2026-12-01',
      end: '2026-12-07',
      expected: '2026-12-08',
    })
  })
  it('crosses month and year boundaries', () => {
    expect(afterWindow('2026-12-30')).toEqual({
      start: '2026-12-31',
      end: '2027-01-06',
      expected: '2027-01-07',
    })
  })
  it('returns null for an invalid day', () => {
    expect(afterWindow('')).toBeNull()
    expect(afterWindow('abc')).toBeNull()
  })
})

describe('pickDefaultDay', () => {
  it('prefers the latest day with metrics', () => {
    expect(pickDefaultDay(['2026-12-06'], '2026-12-05')).toBe('2026-12-05')
  })
  it('falls back to the latest event day when no metrics exist', () => {
    expect(pickDefaultDay(['2026-12-05', '2026-12-06'], null)).toBe('2026-12-06')
  })
  it('returns an empty string when both are empty', () => {
    expect(pickDefaultDay([], null)).toBe('')
  })
})
```

在 `dayContext` 用例中补充：

```js
it('exposes the after window for display', () => {
  const series = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'].map(
    (day) => point(day),
  )
  const context = dayContext(series, '2026-11-21', '2026-11-30')
  expect(context.afterWindow).toEqual({
    start: '2026-11-22',
    end: '2026-11-28',
    expected: '2026-11-29',
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- trend.test.js`
Expected: FAIL，提示 `afterWindow is not a function` 或导入失败。

- [ ] **Step 3: Implement**

`afterWindow` 用现有 `addDays`，先校验 `day` 形如 `YYYY-MM-DD` 且可解析；无效返回 `null`。
`pickDefaultDay` 返回 `latestDataDay || eventDays.at(-1) || ''`（`eventDays` 已排序）。
`dayContext` 返回值加 `afterWindow: afterWindow(day)`。

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- trend.test.js`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add src/engine/trend.js src/engine/trend.test.js
git commit -m "feat(trend): 增加效果窗口与默认日推导纯函数"
```

---

### Task 2: 经营趋势页时点文案

**Files:**
- Modify: `src/modules/trend/TrendModule.vue`

**Interfaces:**
- Consumes: `afterWindow`、`pickDefaultDay`、`dayContext(...).afterWindow`

- [ ] **Step 1: 默认日与文案**

- 引入 `afterWindow, pickDefaultDay`；`defaultDay` 改为 `pickDefaultDay(eventDays.value, latestDataDay.value)`。
- header 副标题追加：「指标按完整自然日结算，今日数据次日更新」。
- `selectedBeyondData = computed(() => Boolean(selected.value && latestDataDay.value && selected.value > latestDataDay.value))`。

- [ ] **Step 2: 大盘表**

「当天」列：
```
<span v-if="context?.metrics[m.key].current !== null">{{ ... }}</span>
<span v-else-if="selectedBeyondData">次日更新</span>
<span v-else>—</span>
```
「后 7 天均值」等待态：
```
等待（{{ context.afterWindow?.expected?.slice(5) }} 更新）
```
表格下方加脚注：「当天与后 7 天按完整自然日结算；今日指标次日更新。」

- [ ] **Step 3: 事件卡片状态**

`statusText(result, occurredAt)`：
- `waiting` → `等待效果窗（预计 ${afterWindow(occurredAt)?.expected ?? ''}）`
- `NO_BASELINE` → 若 `occurredAt` 早于首个快照结束日则「快照未覆盖」，否则「缺动作前 7 天快照」
- 模板调用改为 `statusText(card.result, card.event.occurred_at)`。

- [ ] **Step 4: 构建验证**

Run: `npm run build`
Expected: 构建成功，无 Vue 编译错误。

- [ ] **Step 5: Commit**

```bash
git add src/modules/trend/TrendModule.vue
git commit -m "feat(trend): 明示次日更新与效果窗口预计日期"
```

---

### Task 3: 分析中心覆盖说明与预计日期

**Files:**
- Modify: `src/modules/analysis/AnalysisModule.vue`

**Interfaces:**
- Consumes: `afterWindow`

- [ ] **Step 1: 覆盖说明**

从 `snapshotRows` 计算 `coverage = { start, end }`（`windowStart` 最小、`windowEnd` 最大）。在 header 下增加一行小字：
`快照覆盖 {{ coverage.start }} ~ {{ coverage.end }}；动作后第 8 天出正式结果。`
快照为空时不渲染。

- [ ] **Step 2: 行内状态文案**

`statusText(row)`：
- `waiting` → `等待数据（约 ${afterWindow(row.action.occurredAt)?.expected} 更新）`
- `reason === 'NO_BASELINE'` 且 `actionDay <= coverage.end` → `快照未覆盖`
- 其余沿用现有文案。

- [ ] **Step 3: 构建验证**

Run: `npm run build`
Expected: 构建成功。

- [ ] **Step 4: Commit**

```bash
git add src/modules/analysis/AnalysisModule.vue
git commit -m "feat(analysis): 增加快照覆盖说明与预计出数日期"
```

---

### Task 4: 全量验证与发布

- [ ] **Step 1:** `npm test` 全绿。
- [ ] **Step 2:** `npm run build` 通过。
- [ ] **Step 3:** `git push` 触发 GitHub Pages。
- [ ] **Step 4:** 人工核对 12-06 页面：默认 12-05；12-06 当天列「次日更新」；RLC 11-30 显示预计 12-08。
