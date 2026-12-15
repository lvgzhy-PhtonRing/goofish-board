# 商品活力按生命周期重组 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把商品活力页按「全部 / 在售 / 下架 / 售出」重组为各自有意义的生命周期与表现数据，并替换无意义的在售诊断。

**Architecture:** 所有日期差、生命周期时长、事件前快照选择与诊断规则都放在 `src/engine/vitality.js` 纯函数中并配单测；`VitalityModule.vue` 只负责加载快照/事件、合并全量行、按页签切换列与筛选、展示与排序。

**Tech Stack:** Vue 3 + Vite + Tailwind + Vitest；无新增依赖。

**Spec:** `docs/superpowers/specs/2026-12-16-vitality-lifecycle-redesign.md`

**Repo / branch:** `D:\Projects\goofish-board`，分支 `feat/vitality-redesign`

## Global Constraints

- UI 必须遵守 `docs/UI准则.md`：沿用 `.apple-card` / `.apple-table` / `.apple-input` / `.btn`，不新增视觉体系或依赖。
- 界面文字用中文，只做电脑端；所有时间按北京时间（Asia/Shanghai）。
- 不改本地 `goofish` 程序、不改重发看板 `republish`、不改 `ProductDrawer.vue`。
- 下架/售出页签不展示询单、支付人数、转化率，也不展示诊断列。
- 计算逻辑放 `src/engine/` 并写单测；规则变化同步改测试断言。
- 不直接 push `main`；提交用 Conventional Commits；一个任务一个提交。

## Review Focus

- UTC `Z` 时间跨北京时间零点时：`daysSince` / `lifecycleInfo` / `preTerminalMetrics` 必须按北京时间日期归日，不能按原始字符串前缀截断。
- 事件前快照选择：只取 `window_end <= 事件北京时间日期` 且包含该商品的快照，取最新一条；事件后的快照绝不能用于“下架前/售出前数据”。
- 快照缺值：快照存在但曝光为空时显示 `—`，不能显示成 `0`；也不能回退使用当前 `vitality` 指标（那是下架/售出后的口径）。
- 估算与精确混用：下架行的“已下架天数”是精确值、在架天数可能是 `≥N 天*`；“全部”页签里只有售出行才把在架天数标为估算，下架行的关键天数不得带 `≥`。
- 全量合并与页签切换：同一 `itemId` 不能重复出现；“全部”包含在售+下架+售出全部行（当前 123）；切到下架/售出要隐藏并清空诊断筛选；排序缺值始终排末尾。

---

### Task 1: 新的在售诊断规则

**Files:**
- Modify: `src/engine/vitality.js`
- Test: `src/engine/vitality.test.js`

**Interfaces:**
- Consumes: `daysSince(createTime, today)`（已存在）、私有 `num(value)`。
- Produces: `diagnoseItem(item, { ctr, ctrLow, today }) -> { key, label } | null`，key 为 `selling | new | no_traffic | inquiry | low_ctr | low_exposure | normal`。

- [ ] **Step 1: Rewrite the `diagnoseItem` tests to the new rules**

In `src/engine/vitality.test.js`, replace the whole `describe('diagnoseItem', ...)` block with tests asserting:
- `{ metricsMissing: true, createTime: '2026-11-01 10:00:00' }` → `{ key: 'no_traffic', label: '7天无曝光' }`
- `{ metricsMissing: true, createTime: '2026-12-04 10:00:00' }`（today 12-06，<7天）→ `{ key: 'new', label: '新品观察' }`
- `{ payCount: '2', createTime: '2026-12-05 10:00:00' }` → `selling / 成交中`
- `{ payCount: '0', inquiry: '1', exposure: '500', createTime: '2026-11-20 10:00:00' }` → `inquiry / 有询单未成交`
- `{ payCount: '0', inquiry: '0', exposure: '500', createTime: '2026-11-20 10:00:00' }`：
  - `{ ctr: 1, ctrLow: 2 }` → `low_ctr / 点击率偏低`
  - `{ ctr: 1, ctrLow: null }` → `normal / 平稳`
  - `{ ctr: 3, ctrLow: 2 }` → `normal / 平稳`
- `{ payCount: '0', inquiry: '0', exposure: '80', createTime: '2026-11-20 10:00:00' }` → `low_exposure / 曝光偏少`
- `{ payCount: '0', inquiry: '0', exposure: '150', createTime: '2026-11-20 10:00:00' }` + `{ ctr: 10, ctrLow: 2 }` → `normal / 平稳`
- `diagnoseItem(null)` → `null`

Keep existing `daysSince` and `exposureP75` tests untouched.

- [ ] **Step 2: Run the engine tests and confirm the new assertions fail**

Run: `npm test -- src/engine/vitality.test.js`
Expected: FAIL on new `diagnoseItem` keys (`no_traffic`/`new`/`normal` etc. not returned).

- [ ] **Step 3: Implement the new `diagnoseItem` priority order**

Update the JSDoc comment and function in `src/engine/vitality.js` to this exact order:
1. `!item` → `null`
2. `pay >= 1` → `selling` / `成交中`
3. `daysSince(item.createTime, today)` 非空且 `< 7` → `new` / `新品观察`
4. `item.metricsMissing` → `no_traffic` / `7天无曝光`
5. `inquiry > 0` → `inquiry` / `有询单未成交`
6. `exposure >= 100 && ctr !== null && ctrLow !== null && ctr < ctrLow` → `low_ctr` / `点击率偏低`
7. `exposure !== null && exposure < 100` → `low_exposure` / `曝光偏少`
8. 兜底 `normal` / `平稳`

移除 `exposureP75` 参数与旧 `nodata/zero/lowctr` 分支；`exposureP75` 函数本身保留不动。

- [ ] **Step 4: Run tests and confirm pass**

Run: `npm test -- src/engine/vitality.test.js`
Expected: PASS（全部用例通过）。

- [ ] **Step 5: Commit**

```bash
git add src/engine/vitality.js src/engine/vitality.test.js
git commit -m "feat(vitality): 重写在售诊断规则"
```

---

### Task 2: 北京时间日期、生命周期时长与事件前快照指标

**Files:**
- Modify: `src/engine/vitality.js`
- Test: `src/engine/vitality.test.js`

**Interfaces:**
- Produces:
  - `timeMs(value) -> number | null`：按北京时间解析时刻；用于 UI 排序。
  - `daysSince(createTime, today = new Date()) -> number | null`：改为按北京时间归日，签名不变。
  - `lifecycleInfo(item, { today = new Date(), snapshots = [] } = {}) -> { terminalTime, terminalDays, listingDays, listingEstimated, basisDay }`
  - `preTerminalMetrics(snapshots, itemId, terminalTime) -> { exposure, viewCount, ctr, windowStart, windowEnd } | null`
  - `snapshots` 元素结构：`{ window_start, window_end, payload: { rows: [{ itemId, exposure, viewCount, ... }] } }`（即 `fetchSnapshotSeries` 的规范化结果）。

- [ ] **Step 1: Write failing tests for time/date helpers**

Add to `src/engine/vitality.test.js`:
- `timeMs('2026-11-29 17:57:28')` equals `Date.parse('2026-11-29T17:57:28+08:00')`
- `timeMs('2026-11-29T16:00:00Z')` equals `Date.parse('2026-11-30T00:00:00+08:00')`
- `timeMs('')` / `timeMs('not-a-date')` → `null`
- `daysSince('2026-11-29', '2026-11-29T16:00:00Z')` → `1`（Z 时间是北京次日）

- [ ] **Step 2: Write failing tests for `lifecycleInfo`**

Cases (snapshots fixture rows can be minimal `{ itemId, exposure, viewCount }`):
- 精确：`item = { createTime: '2026-12-01 08:24:42', cdpStatus: { event: { occurred_at: '2026-12-05 05:31:51' } } }`，`today: '2026-12-16'` → `terminalTime === '2026-12-05 05:31:51'`、`terminalDays === 11`、`listingDays === 4`、`listingEstimated === false`、`basisDay === null`。
- 估算（含北京时间零点边界）：`item = { cdpStatus: { event: { occurred_at: '2026-12-14T16:30:00Z' } } }`（北京 12-15），snapshots 中含该商品的最早 `window_end: '2026-11-28'`，更晚还有 `window_end: '2026-12-14'`，另有一条事件后 `window_end: '2026-12-16'` 且含商品 → `listingDays === 17`、`listingEstimated === true`、`basisDay === '2026-11-28'`。
- 缺失：无 `createTime`、无快照 → `listingDays === null`、`listingEstimated === false`、`basisDay === null`、`terminalDays` 仍计算。
- 在售：无 event、`createTime: '2026-12-10 10:00:00'`、`today: '2026-12-16'` → `terminalTime === null`、`terminalDays === null`、`listingDays === 6`、`listingEstimated === false`。

- [ ] **Step 3: Write failing tests for `preTerminalMetrics`**

Cases:
- 快照 A `window_end: '2026-12-07'` 含商品曝光 `'100'`、浏览 `'10'`；快照 B `window_end: '2026-12-14'` 含商品曝光 `'200'`、浏览 `'50'`；快照 C `window_end: '2026-12-15'` 含商品；`terminalTime: '2026-12-14 23:00:00'` → 选 B：`{ exposure: 200, viewCount: 50, ctr: 25, windowStart: ..., windowEnd: '2026-12-14' }`，忽略 C。
- 快照存在但曝光为空串 → 返回对象 `exposure === null`、`ctr === null`。
- 无任何事件前包含该商品的快照 → `null`。
- 北京零点边界：`terminalTime: '2026-12-14T16:30:00Z'`（北京 12-15）时，`window_end: '2026-12-15'` 的快照应被选中。

- [ ] **Step 4: Run tests and confirm fail**

Run: `npm test -- src/engine/vitality.test.js`
Expected: FAIL（`timeMs` / `lifecycleInfo` / `preTerminalMetrics` 未导出或行为不符）。

- [ ] **Step 5: Implement Beijing day helpers and update `daysSince`**

In `src/engine/vitality.js`:
- 增加内部 `bjDay(value)`：支持 `Date`、`YYYY-MM-DD`、无时区时间（按 +08 取日期部分）、带 `Z`/偏移的 ISO（用 `Intl.DateTimeFormat(..., { timeZone: 'Asia/Shanghai', year, month, day })` 转北京日期），非法返回 `null`。
- `timeMs(value)`：无时区时间补 `+08:00` 后 `Date.parse`（`YYYY-MM-DD` 按北京时间 00:00），带时区直接解析，返回毫秒或 `null`。
- `daysSince(createTime, today)` 用 `bjDay` 取两个日期并计算 UTC 整天差，负值/非法返回 `null`；现有测试保持通过。

- [ ] **Step 6: Implement `lifecycleInfo` and `preTerminalMetrics`**

按前述接口与测试实现：
- `lifecycleInfo` 的 `eventTime = item?.cdpStatus?.event?.occurred_at || null`；有 `eventTime` 时先尝试 `daysSince(item.createTime, eventTime)` 精确值，否则找满足 `bjDay(snap.window_end) <= bjDay(eventTime)` 且 `payload.rows` 含同 `itemId` 的最早 `window_end`，用 `daysSince(earliestEnd, eventTime)` 估算；没有 event 时按在售处理。
- `preTerminalMetrics` 在满足 `bjDay(window_end) <= bjDay(terminalTime)` 的快照中取 `window_end` 最新一条含该商品的行，`num()` 解析曝光/浏览并算 `ctr = viewCount/exposure*100`。

- [ ] **Step 7: Run tests and confirm pass**

Run: `npm test -- src/engine/vitality.test.js`
Expected: PASS。

- [ ] **Step 8: Commit**

```bash
git add src/engine/vitality.js src/engine/vitality.test.js
git commit -m "feat(vitality): 生命周期时长与事件前快照指标"
```

---

### Task 3: 商品活力页按页签重组列表

**Files:**
- Modify: `src/modules/vitality/VitalityModule.vue`

**Interfaces:**
- Consumes:
  - `fetchSnapshotSeries(config, session, onSession)` from `src/services/automationApi.js`（已存在，返回按 `window_end` 升序、按窗口去重的快照数组）。
  - `lifecycleInfo`, `preTerminalMetrics`, `timeMs`, `diagnoseItem` from `src/engine/vitality.js`（Task 1/2）。
  - `buildVitalityStatus`, `computeCtrLines`, `parseNumber`, `formatDateTime as formatDateTimeBj`（已存在）。
- Produces: 只在组件内部生效，无对外新接口。

- [ ] **Step 1: Load snapshots alongside existing data**

在 `<script setup>` 中增加 `const snapshots = ref([])`，`load()` 的 `Promise.all` 第 4 项加入 `fetchSnapshotSeries(props.config, props.session, props.onSession || undefined).catch(() => [])`，结果写入 `snapshots.value`。引入 `fetchSnapshotSeries` 与新的 engine 函数（不再从组件调用 `exposureP75`/旧 `diagnoseItem` 旧参数）。

- [ ] **Step 2: Merge all lifecycle rows and fix tab counts**

- 新增 `mergedRows` computed：把 `payload.vitality`、新 CDP 商品（`vitalityStatus.newCdpItems`）、`offlineExtras`、`soldExtras` 按 `itemId` 用 `Map` 去重合并（仅 `statusAvailable` 时加入额外行）。
- `groupTabs` 计数：全部 = `mergedRows.length`（当前 123）；在售 = `vitalityStatus.onSaleIds.size`（当前 84）；下架 = `vitalityStatus.offlineCount`（当前 22）；售出 = `vitalityStatus.soldCount`（当前 17）。
- 顶部“共 X 件”显示当前页签总数 `activeTotal`，搜索时追加匹配数；移除旧的 `totalCount`/`onSaleCount` 口径，避免模板残留旧计数。
- `items` 从 `mergedRows` 出发按 `activeGroup` 过滤：`all` 全量；`onsale` 在 `onSaleIds`；`offline` 不在在售且 key 为 `offline`/`missing`；`sold` 不在在售且 key 为 `sold`。合成行的 `cdpStatus` 已自带，基础行通过 `status.statusById` 取。

- [ ] **Step 3: Enrich rows with lifecycle, terminal metrics and on-sale diagnostics**

对每个过滤后的行计算并写回行对象：
- `lifecycle = lifecycleInfo({ ...item, cdpStatus }, { today: new Date(), snapshots: snapshots.value })`
- `event = cdpStatus?.event || null`；有 event（下架/售出）时 `pre = preTerminalMetrics(snapshots.value, itemId, event.occurred_at)`：
  - `exposure = pre?.exposure ?? ''`、`viewCount = pre?.viewCount ?? ''`、`ctr = pre?.ctr ?? null`、`metricsMissing = !pre || pre.exposure === null`、`metricWindow = pre ? `${pre.windowStart}~${pre.windowEnd}` : ''`
- 无 event 时沿用当前行 `exposure`/`viewCount` 及原 `metricsMissing`，并按原公式算 `ctr`（曝光>0 且浏览可解析）。
- `diagnostic` 只在 `cdpStatus.key === 'onsale'` 时算：`diagnoseItem({ ...item, metricsMissing, exposure, viewCount }, { ctr, ctrLow: ctrLines.value.available ? ctrLines.value.low : null, today })`；其他状态为 `null`。
- `statusLabel`：售出取 `cdpStatus.event?.data?.status || '售出'`，其余取 `cdpStatus?.label || '—'`。
- 写入 `terminalTime = lifecycle.terminalTime`、`terminalDays = lifecycle.terminalDays`、`listingDays = lifecycle.listingDays`、`listingEstimated = lifecycle.listingEstimated`、`basisDay = lifecycle.basisDay`。
- “全部”页签字段：`stageTime = key === 'onsale' ? (item.createTime || null) : lifecycle.terminalTime`；`stageDays = (key === 'offline' || key === 'missing') ? lifecycle.terminalDays : lifecycle.listingDays`；`stageDaysEstimated = key === 'sold' ? lifecycle.listingEstimated : false`。
- `diagnosticFilter` 仅当有值时过滤 `item.diagnostic?.key`。

- [ ] **Step 4: Define per-tab columns, filtering visibility and sorting**

用 computed `columns` 按 `activeGroup` 返回列定义（顺序与标签严格按设计）：
- `all`：商品 ID、标题、状态、诊断、价格、关键时间(`stageTime`)、关键天数(`stageDays`)、曝光、浏览、点击率
- `onsale`：商品 ID、标题、状态、价格、库存、上架时间(`createTime`)、上架天数(`listingDays`)、曝光、浏览、点击率、诊断
- `offline`：商品 ID、标题、状态、价格、下架时间(`terminalTime`)、已下架天数(`terminalDays`)、在架天数(`listingDays`)、下架前曝光、下架前浏览、下架前点击率
- `sold`：商品 ID、标题、状态、价格、售出时间(`terminalTime`)、在架天数(`listingDays`)、售出前曝光、售出前浏览、售出前点击率

行为要求：
- `visibleColumns` 继续对 `stock` 做全空隐藏（不再有销量列）。
- 诊断筛选下拉只在 `activeGroup === 'all' || activeGroup === 'onsale'` 显示；选项改为新 7 个诊断标签；切到 `offline`/`sold` 时清空 `diagnosticFilter`。
- 新增 `selectGroup(key)` 处理页签点击：设置 `activeGroup`、清理诊断筛选、若当前 `sortKey` 不在新页签列中则重置为 `exposure` + `desc`。
- 排序：时间列（`createTime`/`terminalTime`/`stageTime`）用 `timeMs()`，其余用 `parseNumber()`；数值比较；空值始终排末尾；非数值字符串按 `localeCompare`。
- 删除页面上询单/支付人数/转化率列与对应的 `inquiryTone`/`conversionTone`/`INT_METRIC_KEYS` 相关代码；`INT_METRIC_KEYS` 只保留 `exposure`、`viewCount`。

- [ ] **Step 5: Update table template, tooltips and footnote**

- 页头说明改为：`按在售 / 下架 / 售出查看生命周期与阶段指标。数据由本地 goofish 程序导入后同步。`
- 状态单元格用 `item.statusLabel`，保留原 `statusTone` 与事件时间 title。
- 时间列：`createTime`/`terminalTime`/`stageTime` 用 `formatDateTimeBj` 渲染 `YYYY-MM-DD HH:mm:ss`，`whitespace-nowrap`。
- 天数单元格（`listingDays` / `terminalDays` / `stageDays`）：空值 `—`；`listingDays` 且 `listingEstimated` 或 `stageDays` 且 `stageDaysEstimated` 显示 `≥N 天*`，否则纯数字。
- 单元格 `title` 提示：估算天数显示 `最早快照 ${basisDay} 已存在，真实上架时间缺失`；下架前/售出前指标有 `metricWindow` 时显示 `数据口径：${metricWindow} 7天快照`。
- 表格下方固定一行小字：`* 在架天数为按最早快照日期估算的下限；下架前/售出前指标取自事件前最近一份 7 天快照。`
- 移除旧 `createTime` 分支的 `days` 处理与旧 inquiry/conversion 分支；诊断标签配色改为新 key：成交中(emerald)、有询单(主色/天蓝)、点击率偏低/曝光偏少(amber)、7天无曝光(rose)、新品观察/平稳(gray)。

- [ ] **Step 6: Run tests and build**

Run:
```bash
npm test
npm run build
```
Expected: 全部测试 PASS；Vite 构建成功无报错。

- [ ] **Step 7: Commit**

```bash
git add src/modules/vitality/VitalityModule.vue
git commit -m "feat(vitality): 按生命周期重组商品活力列表"
```

- [ ] **Step 8: Whole-branch verification**

Run: `git status --short`（应无未提交改动）与 `git log --oneline -4`（应有设计文档 + 3 个实现提交）。
对照设计文档验收项：
- 当前云端数据页签计数应为 全部 123 / 在售 84 / 下架 22 / 售出 17；
- 在售诊断不再出现 零动销/缺数据；
- 下架在架天数 20 行 `≥N 天*`、2 行 `—`；售出 6 行精确、9 行估算、2 行 `—`；
- 如本地浏览器已登录，打开商品活力页逐页签核对列、提示与脚注。
