# 新品上架改判为重发 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让重发看板能把「已确认成新品上架、其实是重发」的记录改判为重发，并让商品活力不再把它显示成新品。

**Architecture:** 底层能力 `recordRepost(..., { confirmMerge: true })` 已存在，只需补一个 store 方法、一个云端事件纠错函数、一个看板入口，以及商品活力的显示口径。

**Tech Stack:** Vue 3 `<script setup>`、Vitest、Supabase REST（`goofish_events`）。

**Spec:** `docs/superpowers/specs/2026-12-25-reclassify-new-listing-as-repost-design.md`

## Global Constraints

- 界面文字一律中文，沿用 `.btn .btn-primary .btn-sm .btn-outline`。
- 不改云端表结构、不改本地 goofish 采集程序、不改重发规则与排队逻辑。
- 改判后商品**仍算在售**，只是不再显示「新品」字样。
- 撤销原 `discovered` 事件是已确认的决定（趋势/归档当天「上新」计数会减 1）。
- 提交只进分支 `feat/reclassify-repost`，不推 `main`。

## Review Focus

- 旧商品已重发到别的 ID：`recordRepost` 抛 `ALREADY_REPOSTED`，界面必须显示提示而不是静默失败。
- 同一对（新、旧）重复提交：必须幂等，不新增日志或事件。
- 云端没有 `discovered` 事件（已被删或从未写入）：仍要能改判成功，只写 `repost` 事件。
- 云端写事件失败但本地已改判：必须提示错误，且刷新后本地状态不回退。
- 商品活力里「重发上架」的商品：不能从「在售」页签消失，指标与排序不受影响。

---

### Task 1: store 改判方法 + 看板暴露新品确认标记

**Files:**
- Modify: `src/engine/republishStore.js`
- Test: `src/engine/republishStore.test.js`

**Interfaces:**
- Produces: `store.reclassifyAsRepost(newItemId: string, oldItemId: string, extra?: object, now?: Date) -> Promise<row>`
- Produces: `getDashboard()` 返回值新增 `new_listing_ids: string[]`（`logs` 中 `action === 'NEW_LISTING'` 且 `data.changedToRepost` 不为真的 `itemId`）

- [ ] **Step 1: 写失败测试**

在 `src/engine/republishStore.test.js` 末尾新增：

```js
describe('reclassifyAsRepost', () => {
  it('turns a confirmed new listing into a repost and drops it from new_listing_ids', async () => {
    const { store, backend } = setup(NOW, [])
    await store.confirmNewListing('new-1', { title: '新', price: '100' }, NOW)

    const before = await store.getDashboard(NOW)
    expect(before.new_listing_ids).toContain('new-1')

    await store.reclassifyAsRepost('new-1', 'old-1', {}, NOW)

    const after = await store.getDashboard(NOW)
    expect(after.new_listing_ids).not.toContain('new-1')
    expect(pool(backend)['new-1'].status).toBe('PROTECTED')
    expect(pool(backend)['new-1'].lineageId).toBe('old-1')
    expect(pool(backend)['old-1'].status).toBe('REPOSTED')

    const log = logs(backend).find((entry) => entry.action === 'NEW_LISTING' && entry.itemId === 'new-1')
    expect(log.data.changedToRepost).toBe(true)
    expect(log.remark).toContain('已改为重发')
  })

  it('is idempotent for the same pair', async () => {
    const { store, backend } = setup(NOW, [])
    await store.confirmNewListing('new-1', {}, NOW)
    await store.reclassifyAsRepost('new-1', 'old-1', {}, NOW)
    await store.reclassifyAsRepost('new-1', 'old-1', {}, NOW)
    expect(logs(backend).filter((entry) => entry.action === 'REPOST')).toHaveLength(1)
  })
})
```

> 实现者注意：测试用文件内既有的 `setup(NOW, items)`、`pool(backend)`、`logs(backend)` 辅助函数，不要新增测试专用导出。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/engine/republishStore.test.js`
Expected: FAIL，`store.reclassifyAsRepost is not a function`

- [ ] **Step 3: 实现 store 方法与 dashboard 字段**

`src/engine/republishStore.js`，在 `confirmNewListing` 之后新增：

```js
  /** 把已确认成新品上架的记录改判为重发（复用 recordRepost 的合并语义）。 */
  async function reclassifyAsRepost(newItemId, oldItemId, extra = {}, now = new Date()) {
    return recordRepost(oldItemId, newItemId, { extra, confirmMerge: true }, now)
  }
```

在 `buildDashboard` 的返回对象里新增：

```js
      new_listing_ids: [
        ...new Set(
          state.logs
            .filter((entry) => entry.action === 'NEW_LISTING' && !entry.data?.changedToRepost)
            .map((entry) => String(entry.itemId)),
        ),
      ],
```

在 `return { ... }` 中导出 `reclassifyAsRepost`。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/engine/republishStore.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/engine/republishStore.js src/engine/republishStore.test.js
git commit -m "feat(republish): 新品上架可改判为重发"
```

---

### Task 2: 云端事件纠错函数 + 看板入口

**Files:**
- Create: `src/services/reclassifyRepost.js`
- Create: `src/services/reclassifyRepost.test.js`
- Modify: `src/modules/republish/RepublishModule.vue`

**Interfaces:**
- Consumes: `store.reclassifyAsRepost`、`dashboard.new_listing_ids`（Task 1）
- Produces: `reclassifyRepost({ config, session, onSession, newItemId, oldItemId, meta, now, deps }) -> Promise<{ revokedId: string | null, repostEvent: object }>`

- [ ] **Step 1: 写失败测试**

`src/services/reclassifyRepost.test.js`：

```js
import { describe, expect, it, vi } from 'vitest'
import { reclassifyRepost } from './reclassifyRepost.js'

function deps(events = []) {
  return {
    fetchEvents: vi.fn(async () => events),
    revokeEvent: vi.fn(async () => null),
    insertEvent: vi.fn(async () => null),
  }
}

describe('reclassifyRepost', () => {
  it('revokes the active discovered event and writes a repost event', async () => {
    const d = deps([{ id: 'e1', type: 'discovered', item_id: 'new1', status: 'active' }])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new1', oldItemId: 'old1',
      meta: { title: 'T', price: '88', createTime: '2026-12-01 10:00:00' },
      now: new Date('2026-12-25T02:00:00Z'), deps: d,
    })
    expect(d.revokeEvent).toHaveBeenCalledWith({}, {}, 'e1', undefined)
    expect(out.revokedId).toBe('e1')
    expect(d.insertEvent).toHaveBeenCalledTimes(1)
    const event = d.insertEvent.mock.calls[0][2]
    expect(event).toMatchObject({
      item_id: 'new1',
      type: 'repost',
      occurred_at: '2026-12-25T02:00:00.000Z',
      data: { oldItemId: 'old1', matched: 'old1', source: 'user', title: 'T', price: '88' },
    })
  })

  it('skips revocation when no discovered event exists', async () => {
    const d = deps([])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new2', oldItemId: 'old2', meta: {},
      now: new Date('2026-12-25T02:00:00Z'), deps: d,
    })
    expect(d.revokeEvent).not.toHaveBeenCalled()
    expect(out.revokedId).toBeNull()
    expect(d.insertEvent).toHaveBeenCalledTimes(1)
  })

  it('does not revoke an already revoked event', async () => {
    const d = deps([{ id: 'e9', type: 'discovered', item_id: 'new3', status: 'revoked' }])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new3', oldItemId: 'old3', meta: {},
      now: new Date('2026-12-25T02:00:00Z'), deps: d,
    })
    expect(out.revokedId).toBeNull()
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/services/reclassifyRepost.test.js`
Expected: FAIL，无法解析模块 `./reclassifyRepost.js`

- [ ] **Step 3: 实现 `src/services/reclassifyRepost.js`**

```js
import { fetchEvents, insertEvent, revokeEvent } from './automationApi.js'

/**
 * 把「误判为新品上架」的记录改成重发：撤销原 discovered 事件，写入 repost 事件。
 * 没有 discovered 事件时只写 repost，不报错。
 */
export async function reclassifyRepost({
  config, session, onSession, newItemId, oldItemId, meta = {}, now = new Date(), deps = {},
} = {}) {
  const api = {
    fetchEvents: deps.fetchEvents || fetchEvents,
    revokeEvent: deps.revokeEvent || revokeEvent,
    insertEvent: deps.insertEvent || insertEvent,
  }
  const newId = String(newItemId || '')
  const oldId = String(oldItemId || '')
  if (!newId || !oldId) throw new Error('缺少新商品或旧商品 ID')

  const events = await api.fetchEvents(config, session, onSession)
  const discovered = (events || []).find(
    (event) =>
      event?.type === 'discovered' &&
      String(event.item_id || '') === newId &&
      event.status !== 'revoked',
  )
  let revokedId = null
  if (discovered?.id) {
    await api.revokeEvent(config, session, discovered.id, onSession)
    revokedId = String(discovered.id)
  }

  const at = now instanceof Date ? now : new Date(now)
  const repostEvent = {
    item_id: newId,
    type: 'repost',
    occurred_at: at.toISOString(),
    data: {
      title: String(meta.title || ''),
      price: String(meta.price || ''),
      source: 'user',
      matched: oldId,
      oldItemId: oldId,
      score: 1,
      createTime: String(meta.createTime || ''),
      picUrl: String(meta.picUrl || ''),
      confirmedBy: 'user',
    },
  }
  await api.insertEvent(config, session, repostEvent, onSession)
  return { revokedId, repostEvent }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/services/reclassifyRepost.test.js`
Expected: PASS（3 项）

- [ ] **Step 5: 看板加入口**

`src/modules/republish/RepublishModule.vue`：

1. 导入补充：`import { reclassifyRepost } from '../../services/reclassifyRepost.js'`、`import { fetchEvents } from '../../services/automationApi.js'`、`import { mergeCandidateOptions } from '../../services/pendingCandidates.js'`。
2. 新增状态：`const reclassifyTarget = ref(null)`、`const reclassifyOldId = ref('')`、`const reclassifyKeyword = ref('')`、`const reclassifyCandidates = ref([])`。
3. 新增 `newListingIds` computed：`new Set(dashboard.value?.new_listing_ids || [])`。
4. 新增 `openReclassify(item)`：设置 target，清空选择，并调用 `loadReclassifyCandidates()`（逻辑同 `PendingPanel.vue:45-79`：从 offline/sold 事件与活力列表收集候选，存进 `reclassifyCandidates`）。
5. 新增 `confirmReclassify()`：校验已选旧商品 → `runAction(\`reclassify:${id}\`, async () => store.reclassifyAsRepost(id, oldId, {}, new Date()), '已改判为重发')` → 成功后 `await reclassifyRepost({ config, session, onSession, newItemId: id, oldItemId: oldId, meta: { title, price, createTime, picUrl } })` → `loadDashboard()`。
6. 模板：在「保护 / 健康 / 数据不足」页签的行内，当 `newListingIds.has(String(item.itemId))` 时显示：

```vue
<button class="btn btn-outline btn-sm" :disabled="!!actionKey" @click="openReclassify(item)">
  <i class="fa-solid fa-right-left" />改判为重发
</button>
```

7. 展开区（`v-if="reclassifyTarget"`）：搜索输入 + 下拉（`mergeCandidateOptions({ item_id: reclassifyTarget.itemId }, reclassifyCandidates)`）+「确认改判」「取消」。

- [ ] **Step 6: 构建验证**

Run: `npm run build`
Expected: 构建成功

- [ ] **Step 7: 提交**

```bash
git add src/services/reclassifyRepost.js src/services/reclassifyRepost.test.js src/modules/republish/RepublishModule.vue
git commit -m "feat(republish): 看板支持把新品上架改判为重发"
```

---

### Task 3: 商品活力不再把重发的新 ID 当新品

**Files:**
- Modify: `src/services/vitalityStatus.js`
- Modify: `src/engine/vitalityRows.js`
- Modify: `src/modules/vitality/VitalityModule.vue`
- Test: `src/services/vitalityStatus.test.js`
- Test: `src/engine/vitalityRows.test.js`

**Interfaces:**
- Produces: `buildVitalityStatus()` 返回值新增 `repostNewIds: Map<string, { oldItemId: string, occurredAt: string }>`
- Produces: `newCdpItems` 每行新增 `repost: { oldItemId, at } | null`；`statusById` 中 `onsale` 项同样带 `repost`
- Produces: `buildVitalityRow()` 在 `item.repost` 存在时输出 `diagnostic = { key: 'repost', label: '重发观察' }`

- [ ] **Step 1: 写失败测试（vitalityStatus）**

`src/services/vitalityStatus.test.js` 末尾新增：

```js
describe('重发新 ID', () => {
  it('marks a reposted new CDP item instead of treating it as a new capture', () => {
    const result = buildVitalityStatus([item('a')], shopStatus(['new1', 'a']), [
      { item_id: 'new1', type: 'repost', occurred_at: '2026-12-24T10:00:00+08:00', data: { oldItemId: 'old1', matched: 'old1' } },
    ])
    const row = result.newCdpItems.find((entry) => entry.itemId === 'new1')
    expect(row.repost).toEqual({ oldItemId: 'old1', at: '2026-12-24T10:00:00+08:00' })
    expect(result.repostNewIds.get('new1')).toEqual({ oldItemId: 'old1', occurredAt: '2026-12-24T10:00:00+08:00' })
  })

  it('marks an already exported reposted item on the onsale status', () => {
    const result = buildVitalityStatus([item('new1')], shopStatus(['new1']), [
      { item_id: 'new1', type: 'repost', occurred_at: '2026-12-24T10:00:00+08:00', data: { oldItemId: 'old1' } },
    ])
    expect(result.statusById.get('new1').repost).toEqual({ oldItemId: 'old1', at: '2026-12-24T10:00:00+08:00' })
  })

  it('leaves ordinary new CDP items with repost = null', () => {
    const result = buildVitalityStatus([item('a')], shopStatus(['new2', 'a']), [])
    expect(result.newCdpItems.find((entry) => entry.itemId === 'new2').repost).toBeNull()
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/services/vitalityStatus.test.js`
Expected: FAIL，`repost` 为 `undefined`

- [ ] **Step 3: 实现 `vitalityStatus.js`**

在 `repostedOldIds` 之后新增：

```js
  // 重发的新商品 ID：仍在售，但不应再显示成「新品」
  const repostNewIds = new Map()
  for (const event of events || []) {
    if (event?.type !== 'repost') continue
    const newId = String(event?.item_id || '')
    if (!newId) continue
    const oldItemId = String(event?.data?.oldItemId || event?.data?.matched || '')
    const prev = repostNewIds.get(newId)
    if (!prev || isNewer(event, { occurred_at: prev.occurredAt })) {
      repostNewIds.set(newId, { oldItemId, occurredAt: String(event.occurred_at || '') })
    }
  }
```

`statusById` 的 `onsale` 分支改为：

```js
    if (onSaleIds.has(itemId)) {
      const repost = repostNewIds.get(itemId)
      statusById.set(itemId, {
        key: 'onsale',
        label: '在售',
        repost: repost ? { oldItemId: repost.oldItemId, at: repost.occurredAt } : null,
      })
      continue
    }
```

`newCdpItems` 行新增字段：

```js
        repost: (() => {
          const repost = repostNewIds.get(itemId)
          return repost ? { oldItemId: repost.oldItemId, at: repost.occurredAt } : null
        })(),
```

返回值新增 `repostNewIds`。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/services/vitalityStatus.test.js`
Expected: PASS

- [ ] **Step 5: 写失败测试（vitalityRows）**

`src/engine/vitalityRows.test.js` 末尾新增：

```js
it('shows 重发观察 instead of 新品观察 for a reposted item', () => {
  const row = buildVitalityRow(
    { itemId: 'n1', createTime: '2026-12-24 10:00:00', repost: { oldItemId: 'o1', at: '2026-12-24T10:00:00+08:00' } },
    { statusById: new Map([['n1', { key: 'onsale', label: '在售', repost: { oldItemId: 'o1', at: '2026-12-24T10:00:00+08:00' } }]]), today: new Date('2026-12-25T00:00:00+08:00') },
  )
  expect(row.diagnostic).toEqual({ key: 'repost', label: '重发观察' })
})
```

- [ ] **Step 6: 运行测试确认失败**

Run: `npx vitest run src/engine/vitalityRows.test.js`
Expected: FAIL，`diagnostic.key` 为 `new`

- [ ] **Step 7: 实现 `vitalityRows.js`**

`buildVitalityRow` 中 `diagnostic` 计算改为：

```js
  const repost = item?.repost || cdpStatus?.repost || null
  const base =
    statusKey === 'onsale'
      ? diagnoseItem(
          { ...item, createTime, metricsMissing, exposure: exposureRaw, viewCount: viewRaw },
          { ctr, ctrLow, today },
        )
      : null
  // 「重发观察」只替代「新品观察」，其它诊断（成交中/点击率偏低…）保持原规则
  const diagnostic = base && repost && base.key === 'new' ? { key: 'repost', label: '重发观察' } : base
```

- [ ] **Step 8: 运行测试确认通过**

Run: `npx vitest run src/engine/vitalityRows.test.js`
Expected: PASS

- [ ] **Step 9: 界面文案**

`src/modules/vitality/VitalityModule.vue`：

- 标题小字改为：

```vue
<span v-if="item.repost" class="block text-[10px] text-indigo-600">
  重发上架 · 原 ID {{ item.repost.oldItemId || '未知' }}
</span>
<span v-else-if="item.newCapture" class="block text-[10px] text-sky-600">
  上新商品未抓取数据，Excel 导入后补齐（通常 1–2 天延迟）
</span>
```

- 诊断筛选下拉在「新品观察」后新增：`<option value="repost">重发观察</option>`。

- [ ] **Step 10: 全量验证**

Run: `npm test`
Expected: 全部通过（270 + 新增用例）

Run: `npm run build`
Expected: 构建成功

- [ ] **Step 11: 提交**

```bash
git add src/services/vitalityStatus.js src/services/vitalityStatus.test.js src/engine/vitalityRows.js src/engine/vitalityRows.test.js src/modules/vitality/VitalityModule.vue
git commit -m "feat(vitality): 重发上架不再显示为新品"
```
