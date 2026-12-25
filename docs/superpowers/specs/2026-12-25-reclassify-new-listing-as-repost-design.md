# 新品上架改判为重发 · 设计

日期：2026-12-25
状态：待批准

## 意图

重发看板里，CDP 新增商品由用户判定「真实上新」或「重发（关联旧商品）」。
判定为「真实上新」后写入本地 `NEW_LISTING` 日志与云端 `discovered` 事件，商品进入
「保护」页签（`protectionReason = NEW_LISTING / WAITING_NEW_LISTING_DATA`）。

现实中存在判错：某商品其实是从已下架的旧商品重发而来，当时选成了「真实上新」。
目前没有任何入口能改判，只能改数据库。本设计补上这个入口。

## 目标

1. 保护页签里，已确认为新品的记录可以一键改判为重发，并指定旧商品。
2. 改判后本地状态、云端事件、商品活力三处口径一致。
3. 商品活力不再把这类商品显示成「上新商品未抓取数据」和「新品观察」。

## 非目标

- 不改重发规则、排队、两轮止损等既有逻辑。
- 不做自动识别（仍由人指定旧商品 ID）。
- 不改商品活力其它页签与诊断规则。
- 不改本地 goofish 采集程序。

## 现有链路

| 环节 | 位置 | 行为 |
|---|---|---|
| 判定入口 | `PendingPanel.vue:138-200` | 选「真实上新」→ `store.confirmNewListing()` + 云端 `discovered` 事件 |
| 改判底层 | `republishStore.js:695-720` | `recordRepost` 遇独立上新会抛 `NEEDS_MERGE_CONFIRM`；`confirmMerge` 时把 `NEW_LISTING` 日志标注「已改为重发」 |
| 缺失 | — | 确认完成后无任何 UI 调用该能力 |
| 商品活力 | `vitalityStatus.js:64-70` | 只把 repost 事件的旧 ID 标「已重发」，新 ID 未处理 |

## 方案

### 1. 本地 store：新增 `reclassifyAsRepost`

`src/engine/republishStore.js`

```js
async function reclassifyAsRepost(newItemId, oldItemId, extra = {}, now = new Date()) {
  return recordRepost(oldItemId, newItemId, { extra, confirmMerge: true }, now)
}
```

并加入 `return {...}` 导出。

`recordRepost` 已经负责：旧商品转 `REPOSTED`、`NEW_LISTING` 日志标注「（已改为重发）」
与 `data.changedToRepost = true`、同一对重复提交幂等。无需新增状态机逻辑。

### 2. 云端事件：撤销 `discovered`，写入 `repost`

改判时在组件内完成，顺序：

1. `fetchEvents()` 找到该新 ID 的 active `discovered` 事件（`type === 'discovered'` 且 `item_id === newId`）。
2. `revokeEvent(config, session, id)` 将其置为 `revoked`。
3. 写 `repost` 事件，复用 `RepublishModule.vue` 已有的 `recordUserRepost(item, newItemId)`：
   `item_id = 新 ID`、`type = 'repost'`、`data.oldItemId = 旧 ID`、`data.matched = 旧 ID`、
   `source = 'user'`。

若找不到 `discovered` 事件（例如已被手动删），跳过撤销，仍写 `repost` 事件。

### 3. 重发看板 UI

`src/modules/republish/RepublishModule.vue`，「保护 / 健康 / 数据不足」页签的行：

- 仅当 `protectionReason` 为 `NEW_LISTING` 或 `WAITING_NEW_LISTING_DATA` 时，行尾显示
  `改判为重发` 按钮。
- 点击展开选择区（复用 `pendingCandidates.js` 的 `mergeCandidateOptions`，数据来源同
  `PendingPanel.vue:45-79`：offline/sold 事件 + 活力列表），支持按标题/ID 搜索。
- 未选旧商品时按钮禁用。
- 确认后：`store.reclassifyAsRepost()` → 撤销 `discovered` → 写 `repost` → 刷新看板 → toast「已改判为重发」。

```
保护 / 健康 / 数据不足
┌────────────────────────────────────────────────┐
│ [图] 某商品标题          ID · 第 1 轮           │
│      上架不足 7 天，新品保护                     │
│      [ 改判为重发 ]                             │
└────────────────────────────────────────────────┘
     ↓ 点击后展开
   搜索旧商品标题或 ID  [____________]
   选择要关联的旧商品   [ 下拉：标题 · ¥价格      ]
   [ 确认改判 ]  [ 取消 ]
```

### 4. 商品活力口径

`src/services/vitalityStatus.js`

- 新增 `repostNewIds: Map<newId, { oldItemId, occurredAt }>`，来自所有 `repost` 事件。
- `newCdpItems` 行增加 `repost` 字段（`{ oldItemId, at }`，无则为 null）。
- `statusById` 中 `onsale` 项同样带 `repost`。

`src/engine/vitalityRows.js`

- `buildVitalityRow`：`item.repost` 存在时 `diagnostic = { key: 'repost', label: '重发观察' }`，
  覆盖原「新品观察」。**仅覆盖「新品观察」**：成交中 / 点击率偏低 / 无曝光 / 有询单未成交等
  既有诊断仍按原规则输出（2026-12-25 终审裁定）。

`src/modules/vitality/VitalityModule.vue`

- 标题小字：`item.repost` 存在时显示 `重发上架 · 原 ID xxxx`，否则保持原「上新商品未抓取数据…」。
- 诊断筛选下拉增加「重发观察」。

## 验收标准

| # | 场景 | 期望 |
|---|---|---|
| 1 | 保护页签含 `NEW_LISTING` 行 | 显示「改判为重发」；`HEALTHY` 等其它行不显示 |
| 2 | 未选旧商品 | 确认按钮禁用 |
| 3 | 改判成功 | 该行留在保护页签、原因变为 `WAITING_NEW_LISTING_DATA`（与普通重发新商品一致），但「改判为重发」按钮消失；`NEW_LISTING` 日志标注「已改为重发」；旧商品状态 `REPOSTED` |
| 4 | 云端 | 原 `discovered` 事件 `status = revoked`；新增一条 `repost` 事件，`data.oldItemId` 正确 |
| 5 | 商品活力 | 该商品不再显示「上新商品未抓取数据」与「新品观察」，改为「重发上架」与「重发观察」 |
| 6 | 未改判的商品 | 行为与改动前完全一致（重发观察仅替代「新品观察」，其它诊断不变） |
| 7 | 重复提交同一对 | 幂等，不新增记录 |
| 8 | 旧商品已重发到别的 ID | 提示「旧商品已重发到 xxxx，不能再关联其他新商品」 |
| 9 | 测试与构建 | `npm test` 全绿、`npm run build` 通过 |

## 风险与取舍

- 撤销 `discovered` 会让趋势/归档中当天的「上新」计数减 1。已确认接受：事实是重发，不是上新。
- 若旧商品从未进过重发看板，`recordRepost` 会为其补建一条 `REPOSTED` 池记录；这是既有行为。
- 商品活力侧只改显示口径，不改指标来源。

## 补充规则（2026-12-25 终审后确定）

1. **字段归属**：改判写入本地状态时，新商品自身的 `title/price/createTime/picUrl`
   由界面作为 `extra` 传入，避免新商品尚未进 Excel 时被旧商品字段覆盖。
2. **保护原因**：若池中该新商品的 `lineageId` 与自身 `itemId` 不同（即重发血缘），
   保护卡片优先采用池行原因（`WAITING_NEW_LISTING_DATA`），不再显示「新品保护」。
3. **轮次**：改判本质是一次重发，照常消费血缘轮次；若旧商品已完成 1 轮，
   新商品会进入归档（两轮上限）。确认前在面板显示橙色提示，由用户自行决定。
4. **云端事件顺序**：先写 `repost` 事件、再撤销 `discovered`，避免中途失败留下空档。
5. **诊断覆盖范围**：见上文「商品活力口径」，仅替代「新品观察」。
