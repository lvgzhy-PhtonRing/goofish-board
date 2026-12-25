# 商品详情重发关联与判定为下架 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把「重发关联」入口搬到商品活力商品详情（下架商品 → 已经重发 → 选在售商品 → 改写新商品的「上新」事件为「重发」），并新增售出商品详情里的「判定为下架」（撤销售出事件）。

**Architecture:** 云端 `goofish_events` 是唯一事实来源：关联时把新商品那条 active 的 `discovered` 事件**就地改写**为 `repost`（不改 `dedupe_key`），判定下架时把该商品所有 active 的 `sold` 置 `revoked`；重发看板的池状态（`goofish_board_state`）由抽屉复用既有 `republishStore.reclassifyAsRepost` 同步，且**先看板后事件**，保证任一失败都能重试。

**Tech Stack:** Vue 3 `<script setup>` + Vite + Vitest + Supabase REST（`automationApi.js` 的 `rest()` 通道）。

**Spec:** `docs/superpowers/specs/2026-12-25-drawer-repost-link-design.md`

## Global Constraints

- 界面文字一律中文，沿用既有 `.btn .btn-primary/.btn-danger/.btn-outline .btn-sm`、`apple-input`、`rounded-lg border` 写法。
- 不改云端表结构；不改本地 goofish 采集程序；不改重发轮次规则、排队规则、诊断阈值。
- 只提交到功能分支（建议 `feat/drawer-repost-link` 的 worktree），不 push `main`。
- 单文件验证：`npx vitest run <文件>`；全量：`npm test`（24 文件）；构建：`npm run build`。
- 仓库无 Vue 组件测试环境（无 `@vue/test-utils`/`jsdom`），组件行为只由 `npm run build` 覆盖，评审时按代码核对。

## Review Focus

| # | 输入 / 条件 | 合理预期 | 由哪个任务钉住 |
|---|---|---|---|
| 1 | 新商品从未被抓到「上新」事件（没有 active `discovered`） | 补写一条 `repost` 事件，不能静默什么都不做 | Task 2 |
| 2 | 商品没有任何 active 售出事件时点「判定为下架」 | 不写数据、不报错 | Task 3 |
| 3 | 重发事件同时带 `data.createTime` 与 `occurred_at` | 日期按 `occurred_at`（今天），趋势不能把它算回商品原来上架那天 | Task 1 |
| 4 | 候选列表里出现与当前商品相同的 ID | 必须被排除，不能自己关联自己 | UI 侧排除由 Task 5 代码核对（`republishStore` 自反守卫已有既有测试） |
| 5 | 看板同步成功但事件改写失败 | 商品仍留在「下架」、按钮仍在，可重试；不能出现「既不在下架也没重发」的半态 | Task 5（顺序由代码核对） |

---

### Task 1: `eventDay` 重发按记录日

**Files:**
- Modify: `src/services/events.js:89-95`
- Test: `src/services/events.test.js:87-103`

**Interfaces:**
- Produces: `eventDay(event) -> string|null`（保持既有签名；语义变化：`repost` 不再读 `data.createTime`）

- [ ] **Step 1: 改测试**

把 `describe('eventDay', ...)` 中第一个用例（现名 `prefers createTime for discovered/repost`）替换为下面两条：

```js
it('still prefers createTime for discovered', () => {
  expect(
    eventDay({
      type: 'discovered',
      occurred_at: '2026-11-30T10:00:00+08:00',
      data: { createTime: '2026-11-23 14:40:17' },
    }),
  ).toBe('2026-11-23')
})

it('uses occurred_at for repost even when createTime exists', () => {
  expect(
    eventDay({
      type: 'repost',
      occurred_at: '2026-12-25T10:00:00+08:00',
      data: { createTime: '2026-11-23 14:40:17' },
    }),
  ).toBe('2026-12-25')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/services/events.test.js`
Expected: FAIL —— `uses occurred_at for repost...` 得到 `2026-11-23`，期望 `2026-12-25`

- [ ] **Step 3: 实现**

`src/services/events.js` 的 `eventDay` 改为：

```js
export function eventDay(event) {
  const data = event?.data || {}
  // 重发按记录日（occurred_at）归属；上新按商品实际上架日归属
  if (event?.type === 'discovered' && data.createTime) {
    return toDay(data.createTime)
  }
  return toDay(event?.occurred_at)
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/services/events.test.js`
Expected: PASS（全部用例）

- [ ] **Step 5: 提交**

```bash
git add src/services/events.js src/services/events.test.js
git commit -m "fix(events): 重发事件按记录日归属"
```

---

### Task 2: 事件就地改写（`updateEvent` + `reclassifyRepost` 重写）

**Files:**
- Modify: `src/services/automationApi.js`（在 `revokeEvent` 之后新增 `updateEvent`）
- Rewrite: `src/services/reclassifyRepost.js`
- Rewrite: `src/services/reclassifyRepost.test.js`

**Interfaces:**
- Produces: `updateEvent(config, session, id, patch, onSession) -> Promise<array|null>`
  —— `PATCH goofish_events?id=eq.<id>`，body 为 `{ ...patch, updated_at: new Date().toISOString() }`
- Produces: `reclassifyRepost({ config, session, onSession, newItemId, oldItemId, meta = {}, now = new Date(), deps = {} })`
  -> `Promise<{ updatedId: string|null, repostEvent: object }>`
  —— `deps` 支持注入 `{ fetchEvents, updateEvent, insertEvent }`（默认用 `automationApi` 的同名函数）
- Consumes: `fetchEvents`（返回 active 事件数组，行含 `id`）

**行为（实现者按此写）：**
- `newItemId`/`oldItemId` 任一为空 → `throw new Error('缺少新商品或旧商品 ID')`。
- 找该新商品 active 的 `discovered`（`event.type === 'discovered' && String(event.item_id) === newId && event.status !== 'revoked'`）。
- 找到 → `updatedId = String(discovered.id)`，调用 `updateEvent(config, session, discovered.id, patch, onSession)`，`patch` 为：
  - `type: 'repost'`
  - `occurred_at: now.toISOString()`
  - `data: { ...(discovered.data || {}), oldItemId: oldId, matched: oldId, source: 'user' }`，其中 `title/price/createTime/picUrl` 若原 data 里为空则用 `meta` 的同名字段补齐（`meta` 值统一 `String(... || '')`）
  - **不改 `dedupe_key`**
  - 不调用 `insertEvent`
- 没找到 → `updatedId = null`，`insertEvent(config, session, repostEvent, onSession)` 写一条 `repost`，`repostEvent` 为：
  `{ item_id: newId, type: 'repost', occurred_at: at.toISOString(), data: { title, price, picUrl, createTime, source: 'user', matched: oldId, oldItemId: oldId } }`
- 两种情况都返回 `repostEvent`（改写时是 `{ ...patch, item_id: newId }`），供测试断言。

- [ ] **Step 1: 重写测试**

`src/services/reclassifyRepost.test.js` 全量替换为：

```js
import { describe, expect, it, vi } from 'vitest'
import { reclassifyRepost } from './reclassifyRepost.js'

function deps(events = []) {
  return {
    fetchEvents: vi.fn(async () => events),
    updateEvent: vi.fn(async () => null),
    insertEvent: vi.fn(async () => null),
  }
}

const NOW = new Date('2026-12-25T02:00:00Z')

describe('reclassifyRepost', () => {
  it('rewrites the active discovered event in place', async () => {
    const d = deps([
      {
        id: 'e1',
        type: 'discovered',
        item_id: 'new1',
        status: 'active',
        data: { title: '新品标题', price: '199', createTime: '2026-12-20 10:00:00', picUrl: 'n.png' },
      },
    ])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new1', oldItemId: 'old1',
      meta: { title: '别的标题' }, now: NOW, deps: d,
    })
    expect(out.updatedId).toBe('e1')
    expect(d.insertEvent).not.toHaveBeenCalled()
    expect(d.updateEvent).toHaveBeenCalledTimes(1)
    const [config, session, id, patch, onSession] = d.updateEvent.mock.calls[0]
    expect([config, session, id, onSession]).toEqual([{}, {}, 'e1', undefined])
    expect(patch.type).toBe('repost')
    expect(patch.occurred_at).toBe('2026-12-25T02:00:00.000Z')
    expect(patch.data).toEqual({
      title: '新品标题',
      price: '199',
      createTime: '2026-12-20 10:00:00',
      picUrl: 'n.png',
      oldItemId: 'old1',
      matched: 'old1',
      source: 'user',
    })
    expect(patch.dedupe_key).toBeUndefined()
  })

  it('fills missing event fields from meta', async () => {
    const d = deps([{ id: 'e2', type: 'discovered', item_id: 'new2', status: 'active', data: {} }])
    await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new2', oldItemId: 'old2',
      meta: { title: 'T', price: '88', picUrl: 'p.png', createTime: '2026-12-21 09:00:00' },
      now: NOW, deps: d,
    })
    expect(d.updateEvent.mock.calls[0][3].data).toMatchObject({
      title: 'T', price: '88', picUrl: 'p.png', createTime: '2026-12-21 09:00:00',
    })
  })

  it('inserts a repost event when no discovered event exists', async () => {
    const d = deps([])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new3', oldItemId: 'old3',
      meta: { title: 'T', price: '88' }, now: NOW, deps: d,
    })
    expect(out.updatedId).toBeNull()
    expect(d.updateEvent).not.toHaveBeenCalled()
    expect(d.insertEvent).toHaveBeenCalledTimes(1)
    expect(d.insertEvent.mock.calls[0][2]).toMatchObject({
      item_id: 'new3',
      type: 'repost',
      occurred_at: '2026-12-25T02:00:00.000Z',
      data: { oldItemId: 'old3', matched: 'old3', source: 'user', title: 'T', price: '88' },
    })
  })

  it('ignores a revoked discovered event', async () => {
    const d = deps([{ id: 'e9', type: 'discovered', item_id: 'new4', status: 'revoked' }])
    const out = await reclassifyRepost({
      config: {}, session: {}, newItemId: 'new4', oldItemId: 'old4', now: NOW, deps: d,
    })
    expect(out.updatedId).toBeNull()
    expect(d.insertEvent).toHaveBeenCalledTimes(1)
  })

  it('rejects empty ids', async () => {
    await expect(reclassifyRepost({ newItemId: '', oldItemId: 'old', deps: deps() })).rejects.toThrow(
      '缺少新商品或旧商品 ID',
    )
    await expect(reclassifyRepost({ newItemId: 'new', oldItemId: '', deps: deps() })).rejects.toThrow(
      '缺少新商品或旧商品 ID',
    )
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/services/reclassifyRepost.test.js`
Expected: FAIL —— 现实现调用的是 `revokeEvent`，`out.updatedId` 为 `undefined`

- [ ] **Step 3: 加 `updateEvent`**

`src/services/automationApi.js` 在 `revokeEvent` 之后新增：

```js
export async function updateEvent(config, session, id, patch, onSession) {
  return rest(
    config,
    session,
    `goofish_events?id=eq.${encodeURIComponent(String(id || ''))}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
    },
    onSession,
  )
}
```

- [ ] **Step 4: 重写 `src/services/reclassifyRepost.js`**

按上面的「行为」实现，导出 `reclassifyRepost`；文件头注释写明：就地改写 `discovered → repost`、不改 `dedupe_key`、无 `discovered` 时补写。

- [ ] **Step 5: 跑测试确认通过**

Run: `npx vitest run src/services/reclassifyRepost.test.js`
Expected: PASS

- [ ] **Step 6: 全量回归**

Run: `npm test`
Expected: 24 文件全部通过（看板此时仍在调用新签名的 `reclassifyRepost`，返回值形态变化不影响它）

- [ ] **Step 7: 提交**

```bash
git add src/services/automationApi.js src/services/reclassifyRepost.js src/services/reclassifyRepost.test.js
git commit -m "feat(events): 就地改写上新事件为重发"
```

---

### Task 3: `markOffline` 撤销售出事件

**Files:**
- Create: `src/services/markOffline.js`
- Test: `src/services/markOffline.test.js`

**Interfaces:**
- Produces: `revokeSoldEvents({ config, session, onSession, itemId, deps = {} }) -> Promise<{ revokedIds: string[] }>`
  —— `deps` 支持注入 `{ fetchEvents, revokeEvent }`
- Consumes: `fetchEvents`（active 事件数组）、`revokeEvent(config, session, id, onSession)`

**行为：**
- `itemId` 为空 → `throw new Error('缺少商品 ID')`
- 取该商品所有 `type === 'sold'` 且 `status !== 'revoked'` 的事件，逐个 `revokeEvent(config, session, event.id, onSession)`
- 返回 `{ revokedIds: string[] }`（按输入顺序）；无售出事件时返回 `{ revokedIds: [] }`，不报错

- [ ] **Step 1: 写失败测试**

`src/services/markOffline.test.js`：

```js
import { describe, expect, it, vi } from 'vitest'
import { revokeSoldEvents } from './markOffline.js'

function deps(events = []) {
  return {
    fetchEvents: vi.fn(async () => events),
    revokeEvent: vi.fn(async () => null),
  }
}

describe('revokeSoldEvents', () => {
  it('revokes every active sold event of the item', async () => {
    const d = deps([
      { id: 's1', type: 'sold', item_id: 'i1', status: 'active' },
      { id: 's2', type: 'sold', item_id: 'i1', status: 'active' },
      { id: 'o1', type: 'offline', item_id: 'i1', status: 'active' },
      { id: 's3', type: 'sold', item_id: 'i2', status: 'active' },
    ])
    const out = await revokeSoldEvents({ config: {}, session: {}, itemId: 'i1', deps: d })
    expect(out.revokedIds).toEqual(['s1', 's2'])
    expect(d.revokeEvent.mock.calls.map((call) => call[2])).toEqual(['s1', 's2'])
    expect(d.revokeEvent.mock.calls[0][3]).toBeUndefined()
  })

  it('does nothing when the item has no sold event', async () => {
    const d = deps([{ id: 'o1', type: 'offline', item_id: 'i1', status: 'active' }])
    const out = await revokeSoldEvents({ config: {}, session: {}, itemId: 'i1', deps: d })
    expect(out.revokedIds).toEqual([])
    expect(d.revokeEvent).not.toHaveBeenCalled()
  })

  it('rejects an empty item id', async () => {
    await expect(revokeSoldEvents({ itemId: '', deps: deps() })).rejects.toThrow('缺少商品 ID')
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run src/services/markOffline.test.js`
Expected: FAIL —— 模块不存在

- [ ] **Step 3: 实现 `src/services/markOffline.js`**

导出 `revokeSoldEvents`，按上面的「行为」实现；`deps` 默认取 `automationApi` 的 `fetchEvents`/`revokeEvent`。文件头注释：判定为下架 = 撤销该商品全部 active 售出事件。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run src/services/markOffline.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/services/markOffline.js src/services/markOffline.test.js
git commit -m "feat(events): 判定为下架撤销售出事件"
```

---

### Task 4: 抽屉「判定为下架」

**Files:**
- Modify: `src/components/ProductDrawer.vue`

**Interfaces:**
- Consumes: `revokeSoldEvents({ config, session, onSession, itemId })`（Task 3）
- Produces: 无（组件内部）

- [ ] **Step 1: 加逻辑**

`<script setup>` 里：
- `import { revokeSoldEvents } from '../services/markOffline.js'`
- 新增 `const offlineMarkable = computed(() => itemStatus.value?.key === 'sold')`
- 新增 `async function markOffline()`，与既有 `markSold()` 同构：

```js
async function markOffline() {
  if (busy.value) return
  const label = item.value?.title || props.itemId
  if (!window.confirm(`确认将「${label}」判定为下架？将撤销该商品的售出记录，商品回到「下架」。`)) return
  busy.value = true
  error.value = ''
  try {
    await revokeSoldEvents({
      config: props.config,
      session: props.session,
      onSession: props.onSession || undefined,
      itemId: props.itemId,
    })
    await load()
    emit('changed')
  } catch (err) {
    error.value = err?.message || '判定下架失败'
  } finally {
    busy.value = false
  }
}
```

- [ ] **Step 2: 加按钮**

模板头部按钮组，在「判定为售出」按钮之后插入：

```vue
<button
  v-if="offlineMarkable"
  class="btn btn-danger btn-sm"
  :disabled="busy"
  @click="markOffline"
>
  {{ busy ? '提交中…' : '判定为下架' }}
</button>
```

- [ ] **Step 3: 构建验证**

Run: `npm run build`
Expected: 构建成功（`✓ built in ...`），无 Vue 编译错误

- [ ] **Step 4: 全量回归**

Run: `npm test`
Expected: 24 文件全部通过

- [ ] **Step 5: 提交**

```bash
git add src/components/ProductDrawer.vue
git commit -m "feat(vitality): 售出商品详情支持判定为下架"
```

---

### Task 5: 抽屉「已经重发」

**Files:**
- Modify: `src/components/ProductDrawer.vue`

**Interfaces:**
- Consumes: `createCloudStore({ config, getSession, onSession })`、`createRepublishStore(cloud)` 的 `reclassifyAsRepost(newItemId, oldItemId, extra, now)`（既有，Task 6 之后仍保留）
- Consumes: `reclassifyRepost({ config, session, onSession, newItemId, oldItemId, meta, now })`（Task 2）
- Produces: 无（组件内部）

- [ ] **Step 1: 加 store 与面板状态**

```js
import { createCloudStore } from '../services/cloudState.js'
import { createRepublishStore } from '../engine/republishStore.js'
import { reclassifyRepost } from '../services/reclassifyRepost.js'

const cloud = createCloudStore({
  config: props.config,
  getSession: () => props.session,
  onSession: props.onSession || undefined,
})
const store = createRepublishStore(cloud)

const repostOpen = ref(false)
const repostKeyword = ref('')
const repostNewId = ref('')
```

同时修正既有 `repostLink` 的切换日（Task 1 改了 `eventDay`，重发事件的 `eventDay` 现在是记录日；血缘曲线仍应按新商品真实上架日切换）：

```js
// 原：return { oldId, switchDay: eventDay(event) }
return { oldId, switchDay: toDay(event.data?.createTime) || eventDay(event) }
```
（`toDay`、`eventDay` 已在该文件导入）

- [ ] **Step 2: 候选与开关**

```js
// 候选 = 当前在售快照里的其它商品，按上架时间倒序
const repostCandidates = computed(() => {
  const currentId = String(props.itemId || '')
  const rows = Array.isArray(shopStatus.value?.payload?.items) ? shopStatus.value.payload.items : []
  const list = rows
    .map((entry) => ({
      itemId: String(entry?.itemId || ''),
      title: String(entry?.title || ''),
      price: String(entry?.price ?? ''),
      createTime: String(entry?.createTime || ''),
      picUrl: String(entry?.picUrl || ''),
    }))
    .filter((entry) => entry.itemId && entry.itemId !== currentId)
    .sort((a, b) => b.createTime.localeCompare(a.createTime))
  const keyword = String(repostKeyword.value || '').trim().toLowerCase()
  const matched = keyword
    ? list.filter(
        (entry) => entry.title.toLowerCase().includes(keyword) || entry.itemId.includes(keyword),
      )
    : list
  return matched.slice(0, 100)
})

const repostSelected = computed(
  () => repostCandidates.value.find((entry) => entry.itemId === repostNewId.value) || null,
)

function toggleRepost() {
  repostOpen.value = !repostOpen.value
  repostKeyword.value = ''
  repostNewId.value = ''
}

async function submitRepostLink() {
  const oldId = String(props.itemId || '')
  const selected = repostSelected.value
  if (!oldId || !selected || busy.value) return
  const oldLabel = item.value?.title || oldId
  if (!window.confirm(`确认「${oldLabel}」已重发为「${selected.title || selected.itemId}」？将把该商品的上新记录改为重发。`)) return
  busy.value = true
  error.value = ''
  try {
    // 先同步重发看板池状态，再改写云端事件：事件一改商品就离开「下架」，必须先保留可重试路径
    await store.reclassifyAsRepost(
      selected.itemId,
      oldId,
      {
        title: selected.title,
        price: selected.price,
        createTime: selected.createTime,
        picUrl: selected.picUrl,
        matchedTitle: item.value?.title || '',
        matchedPrice: item.value?.price || '',
        matchedCreateTime: item.value?.createTime || null,
      },
      new Date(),
    )
    await reclassifyRepost({
      config: props.config,
      session: props.session,
      onSession: props.onSession || undefined,
      newItemId: selected.itemId,
      oldItemId: oldId,
      meta: {
        title: selected.title,
        price: selected.price,
        createTime: selected.createTime,
        picUrl: selected.picUrl,
      },
    })
    await load()
    emit('changed')
    repostOpen.value = false
    repostNewId.value = ''
  } catch (err) {
    error.value = err?.message || '重发关联失败'
  } finally {
    busy.value = false
  }
}
```

- [ ] **Step 3: 加模板**

头部按钮组，在「判定为售出」之后、关闭之前插入：

```vue
<button v-if="markable" class="btn btn-outline btn-sm" :disabled="busy" @click="toggleRepost">
  {{ repostOpen ? '收起' : '已经重发' }}
</button>
```

`<template v-else>` 内容之后（「重发血缘」小节之前）插入面板：

```vue
<section v-if="repostOpen" class="mt-5 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
  <p class="text-sm font-bold text-gray-800">这件商品是否已重发为新商品？</p>
  <p v-if="!repostCandidates.length" class="mt-2 text-xs text-gray-500">
    在售快照不可用或没有可选的商品。
  </p>
  <template v-else>
    <input v-model="repostKeyword" class="apple-input mt-2 text-xs" placeholder="搜索标题或 ID…" />
    <select v-model="repostNewId" class="apple-input mt-2 text-xs">
      <option value="">选择重发后上架的商品</option>
      <option v-for="candidate in repostCandidates" :key="candidate.itemId" :value="candidate.itemId">
        {{ candidate.itemId }} {{ candidate.title || '（无标题）' }}{{ candidate.price ? ` · ¥${candidate.price}` : '' }}{{ candidate.createTime ? ` · 上架 ${formatDateBj(candidate.createTime)}` : '' }}
      </option>
    </select>
    <button
      class="btn btn-primary btn-sm mt-2"
      :disabled="!repostSelected || busy"
      @click="submitRepostLink"
    >
      <i class="fa-solid fa-right-left mr-1" />{{ busy ? '提交中…' : '确认关联' }}
    </button>
  </template>
</section>
```

- [ ] **Step 4: 构建验证**

Run: `npm run build`
Expected: 构建成功

- [ ] **Step 5: 全量回归**

Run: `npm test`
Expected: 24 文件全部通过

- [ ] **Step 6: 提交**

```bash
git add src/components/ProductDrawer.vue
git commit -m "feat(vitality): 下架商品详情支持关联重发"
```

---

### Task 6: 删除重发看板入口与 `new_listing_ids`

**Files:**
- Modify: `src/modules/republish/RepublishModule.vue`（删除改判入口）
- Modify: `src/engine/republishStore.js:495-502`（删除 `new_listing_ids` 字段）
- Test: `src/engine/republishStore.test.js:1011-1095`（删除 `new_listing_ids` 断言）

**Interfaces:**
- Consumes: 无
- Produces: `getDashboard()` 不再返回 `new_listing_ids`；`reclassifyAsRepost` 保留（Task 5 使用）

- [ ] **Step 1: 改 store 测试**

`describe('reclassifyAsRepost')` 中：
- 首个用例改名为 `turns a confirmed new listing into a repost`，删掉 `before/after.new_listing_ids` 两行断言，保留池与日志断言：

```js
it('turns a confirmed new listing into a repost', async () => {
  const { store, backend } = setup(NOW, [])
  await store.confirmNewListing('new-1', { title: '新', price: '100' }, NOW)
  await store.reclassifyAsRepost('new-1', 'old-1', {}, NOW)

  expect(pool(backend)['new-1'].status).toBe('PROTECTED')
  expect(pool(backend)['new-1'].lineageId).toBe('old-1')
  expect(pool(backend)['old-1'].status).toBe('REPOSTED')

  const log = logs(backend).find((entry) => entry.action === 'NEW_LISTING' && entry.itemId === 'new-1')
  expect(log.data.changedToRepost).toBe(true)
  expect(log.remark).toContain('已改为重发')
})
```

- 删除整个用例 `ignores NEW_LISTING logs without an item id`（它只断言 `new_listing_ids`）。

- [ ] **Step 2: 跑测试确认当前全绿**

Run: `npx vitest run src/engine/republishStore.test.js`
Expected: PASS（测试已不再断言该字段）

- [ ] **Step 3: 删字段**

`src/engine/republishStore.js` 删除 `buildDashboard` 返回对象里的 `new_listing_ids: [...]` 整块（`pool_rounds` 之后、`top_action_queue` 之前）。

- [ ] **Step 4: 删看板入口**

`src/modules/republish/RepublishModule.vue` 删除：
- `import { reclassifyRepost } from '../../services/reclassifyRepost.js'`
- refs：`reclassifyTarget`、`reclassifyOldId`、`reclassifyKeyword`、`reclassifyCandidates`
- computed/函数：`newListingIds`、`canReclassify`、`reclassifyOptions`、`reclassifyRoundWarning`、`loadReclassifyCandidates`、`openReclassify`、`closeReclassify`、`confirmReclassify`
- 模板：卡片里的「改判为重发」按钮（`v-if="canReclassify(item)"`）与 `<div v-if="reclassifyTarget">` 整个面板
- 若 `mergeCandidateOptions` 在该文件不再被引用，一并删除其 import

- [ ] **Step 5: 确认无残留引用**

Run: `rg -n "reclassify|new_listing_ids|newListingIds|canReclassify" src/modules/republish/RepublishModule.vue src/engine/republishStore.js`
Expected: 只剩 `republishStore.js` 里的 `reclassifyAsRepost` 定义与导出

- [ ] **Step 6: 全量回归 + 构建**

Run: `npm test`
Expected: 24 文件全部通过
Run: `npm run build`
Expected: 构建成功

- [ ] **Step 7: 提交**

```bash
git add src/engine/republishStore.js src/engine/republishStore.test.js src/modules/republish/RepublishModule.vue
git commit -m "refactor(republish): 移除看板改判入口，改由商品详情关联重发"
```

---

## 收尾（由执行者完成，不单独提交）

1. 全量 `npm test` + `npm run build`。
2. 人工核对 Review Focus 的 4 与 5：候选列表已排除当前商品 ID；`submitRepostLink` 内先 `store.reclassifyAsRepost` 后 `reclassifyRepost`。
3. 合并方式与推送由大王陛下确认。
