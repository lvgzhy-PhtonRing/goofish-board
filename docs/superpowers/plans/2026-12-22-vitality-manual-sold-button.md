# 商品活力详情手动判定售出 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 商品活力 → 商品详情中，为下架商品增加「判定为售出」按钮，写入手动 `sold` 事件并即时把状态/计数切到售出。

**Architecture:** 复用现有 `goofish_events` 事件模型：写入 `type=sold`、`data.source=user` 事件，由 `buildVitalityStatus` 的 sold > offline 规则驱动状态切换；原 `offline` 事件保留。纯逻辑抽成 `buildManualSoldEvent`、`canMarkSold` 并单测。

**Tech Stack:** Vue 3 + Vite + Vitest；Supabase REST（经 `automationApi.insertEvent`）。

**Spec:** `docs/superpowers/specs/2026-12-22-vitality-manual-sold-button-design.md`

## Global Constraints

- 不改云端表结构；不改本地 goofish 程序；不改重发看板。
- 按钮仅对 `offline` / `missing` 状态显示；快照不可用时不显示。
- 不撤销/不删除原 `offline` 事件。
- 界面文字用中文；沿用 `.btn .btn-primary .btn-sm` 样式。
- 计算逻辑放 `src/services` 并写单测；`npm test` 与 `npm run build` 必须通过。
- 分支 `feat/vitality-manual-sold`（worktree `.worktrees/vitality-manual-sold`），不 push `main`。

## Review Focus

- 快照缺失/不完整时误显示按钮：状态为 `unknown` 或 `canMarkSold(null)` 必须为 false（Task 1 单测）。
- 从未进 Excel 的下架合成行手动售出后消失：`source=user` 的 sold 合成行必须进入 `soldExtras`，非手动且无平台状态的仍隐藏（Task 1 单测）。
- 同一天重复提交：`buildEventKey` 对无 orderId 的 sold 生成 `sold:{itemId}:{北京日}`，配合 `insertEvent` 去重（Task 1 单测 + Task 2 busy 锁）。
- 商品无元数据：`title/price/picUrl/createTime` 回落为空字符串而非 `undefined`（Task 1 单测）。
- 列表未刷新导致商品滞留「下架」页签：`changed` → App 递增 `refreshKey` → VitalityModule 重新加载（Task 2 接线 + build 验证）。

---

### Task 1: 手动售出事件构造与状态口径

**Files:**
- Modify: `src/services/events.js`
- Modify: `src/services/vitalityStatus.js`
- Test: `src/services/events.test.js`
- Test: `src/services/vitalityStatus.test.js`

**Interfaces:**
- Produces: `buildManualSoldEvent({ itemId, item = null, events = [], now = new Date() }) -> { item_id, type: 'sold', occurred_at: ISOString, data: { title, price, picUrl, createTime, source: 'user' } }`
- Produces: `canMarkSold(status) -> boolean`（`status?.key` 为 `offline` 或 `missing` 时为 true）

- [ ] **Step 1: 写事件构造失败测试**

`src/services/events.test.js` 导入 `buildManualSoldEvent`，新增：

```js
describe('buildManualSoldEvent', () => {
  it('builds a manual sold event from item fields at click time', () => {
    const event = buildManualSoldEvent({
      itemId: 'i1',
      item: { title: 'T', price: '88', picUrl: 'p', createTime: '2026-12-01 10:00:00' },
      events: [],
      now: new Date('2026-12-22T02:00:00Z'),
    })
    expect(event).toEqual({
      item_id: 'i1',
      type: 'sold',
      occurred_at: '2026-12-22T02:00:00.000Z',
      data: { title: 'T', price: '88', picUrl: 'p', createTime: '2026-12-01 10:00:00', source: 'user' },
    })
    expect(buildEventKey(event)).toBe('sold:i1:2026-12-22')
  })

  it('falls back to existing event meta and empty strings', () => {
    const fromMeta = buildManualSoldEvent({
      itemId: 'i2',
      item: null,
      events: [{ item_id: 'i2', type: 'offline', data: { title: 'X', price: '10', picUrl: 'http://p' } }],
      now: new Date('2026-12-22T02:00:00Z'),
    })
    expect(fromMeta.data).toEqual({ title: 'X', price: '10', picUrl: 'http://p', createTime: '', source: 'user' })

    const bare = buildManualSoldEvent({ itemId: 'i3', now: new Date('2026-12-22T02:00:00Z') })
    expect(bare.data).toEqual({ title: '', price: '', picUrl: '', createTime: '', source: 'user' })
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/services/events.test.js`
Expected: FAIL（`buildManualSoldEvent` 未导出）

- [ ] **Step 3: 实现 `buildManualSoldEvent`**

在 `src/services/events.js` 增加 `buildManualSoldEvent`：按 `events` 中出现顺序取首个非空 `title/price/picUrl/createTime` 作为兜底，`item` 字段优先；`occurred_at = (now instanceof Date ? now : new Date(now)).toISOString()`；`data.source` 固定 `'user'`，所有字段为字符串。

- [ ] **Step 4: 运行事件测试确认通过**

Run: `npx vitest run src/services/events.test.js`
Expected: PASS

- [ ] **Step 5: 写状态口径失败测试**

`src/services/vitalityStatus.test.js` 导入 `canMarkSold`，新增：

```js
describe('手动判定售出', () => {
  it('keeps manually sold synthetic rows visible in sold extras', () => {
    const result = buildVitalityStatus([item('a')], shopStatus(['a']), [
      { item_id: 'x', type: 'offline', occurred_at: '2026-12-21T10:00:00+08:00', data: { title: 'X' } },
      { item_id: 'x', type: 'sold', occurred_at: '2026-12-22T10:00:00+08:00', data: { title: 'X', source: 'user' } },
    ])
    expect(result.soldExtras.map((entry) => entry.itemId)).toEqual(['x'])
    expect(result.offlineExtras).toEqual([])
    expect(result.soldCount).toBe(1)
    expect(result.offlineCount).toBe(0)
  })

  it('still hides non-manual sold extras without a visible platform status', () => {
    const result = buildVitalityStatus([item('a')], shopStatus(['a']), [
      { item_id: 'y', type: 'sold', occurred_at: '2026-12-22T10:00:00+08:00', data: { source: 'cdp' } },
    ])
    expect(result.soldExtras).toEqual([])
    expect(result.soldCount).toBe(0)
  })

  it('allows marking only offline and missing items as sold', () => {
    expect(canMarkSold({ key: 'offline' })).toBe(true)
    expect(canMarkSold({ key: 'missing' })).toBe(true)
    for (const key of ['onsale', 'sold', 'reposted', 'unknown']) {
      expect(canMarkSold({ key })).toBe(false)
    }
    expect(canMarkSold(null)).toBe(false)
  })
})
```

- [ ] **Step 6: 运行测试确认失败**

Run: `npx vitest run src/services/vitalityStatus.test.js`
Expected: FAIL（`canMarkSold` 未导出；合成行未进入 `soldExtras`）

- [ ] **Step 7: 实现状态口径**

`src/services/vitalityStatus.js`：
- 导出 `canMarkSold(status)`：`status?.key === 'offline' || status?.key === 'missing'`。
- 合成行过滤售出事件时：`data.source === 'user'` 的手动 `sold` 视为可见（跳过 `SOLD_VISIBLE_STATUS` 限制）；其他 `sold` 保持原过滤。

- [ ] **Step 8: 运行全部测试**

Run: `npm test`
Expected: PASS（262 + 新增 5 条全部通过）

- [ ] **Step 9: 提交 Task 1**

```bash
git add src/services/events.js src/services/events.test.js src/services/vitalityStatus.js src/services/vitalityStatus.test.js
git commit -m "feat(vitality): 手动售出事件与合成行可见规则"
```

---

### Task 2: 详情抽屉按钮与列表刷新

**Files:**
- Modify: `src/components/ProductDrawer.vue`
- Modify: `src/modules/vitality/VitalityModule.vue`
- Modify: `src/App.vue`

**Interfaces:**
- Consumes: `buildManualSoldEvent`（Task 1）、`canMarkSold` / `buildVitalityStatus`（Task 1 与既有）
- Produces: ProductDrawer `emit('changed')`；VitalityModule prop `refreshKey: Number`（默认 0），变化时调用 `load()`

- [ ] **Step 1: 修改 ProductDrawer 计算状态并展示按钮**

- 导入补充：`fetchEvents, fetchShopStatus, fetchSnapshotSeries, insertEvent` from `../services/automationApi.js`；`buildManualSoldEvent` from `../services/events.js`；`buildVitalityStatus, canMarkSold` from `../services/vitalityStatus.js`。
- `defineEmits(['close', 'changed'])`；新增 `const shopStatus = ref(null)`、`const busy = ref(false)`。
- `load()` 并行增加 `fetchShopStatus(...).catch(() => null)`，赋值 `shopStatus.value = status`。
- 新增计算属性：
  - `itemStatus`：用 `buildVitalityStatus([item.value || { itemId: props.itemId }], shopStatus.value, events.value)`，仅当 `cdpAvailable` 为真时返回 `statusById.get(itemId) || null`，否则 `null`。
  - `markable`：`canMarkSold(itemStatus.value)`。
- 新增 `markSold()`：`busy` 防重入；调用 `buildManualSoldEvent({ itemId: props.itemId, item: item.value, events: events.value, now: new Date() })`；`window.confirm(\`确认将「${event.data.title || props.itemId}」判定为售出？将写入一条手动售出记录。\`)` 为否则返回；`await insertEvent(props.config, props.session, event, props.onSession || undefined)`；成功后 `await load()` 并 `emit('changed')`；失败把 `error.value` 设为 `err?.message || '判定售出失败'`；`finally` 复位 `busy`。
- 模板头部右侧改为按钮组：`v-if="markable"` 的 `button.btn.btn-primary.btn-sm`（`:disabled="busy"`，文案 `busy ? '提交中…' : '判定为售出'`，`@click="markSold"`）在 `关闭` 按钮左侧。

- [ ] **Step 2: 接通列表刷新**

- `src/modules/vitality/VitalityModule.vue`：`import { computed, inject, onMounted, ref, watch } from 'vue'`；props 增加 `refreshKey: { type: Number, default: 0 }`；增加 `watch(() => props.refreshKey, () => { void load() })`。
- `src/App.vue`：新增 `const dataRefreshKey = ref(0)` 与 `function handleProductChanged() { dataRefreshKey.value += 1 }`；`ProductDrawer` 绑定 `@changed="handleProductChanged"`；`VitalityModule` 绑定 `:refresh-key="dataRefreshKey"`。

- [ ] **Step 3: 运行测试与构建**

Run: `npm test`
Expected: PASS

Run: `npm run build`
Expected: build 成功，无报错

- [ ] **Step 4: 提交 Task 2**

```bash
git add src/components/ProductDrawer.vue src/modules/vitality/VitalityModule.vue src/App.vue
git commit -m "feat(vitality): 商品详情支持下架商品判定为售出"
```
