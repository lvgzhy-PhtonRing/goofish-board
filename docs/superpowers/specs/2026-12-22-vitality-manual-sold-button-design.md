# 商品活力详情：下架商品手动判定为售出

日期：2026-12-22
状态：已确认

## 目标

在「商品活力」商品详情抽屉中，为当前状态为「下架」的商品提供「判定为售出」按钮，一键把状态与计数从「下架」改为「售出」。

非目标：不支持撤销已判定的售出；不改云端表结构；不改本地 goofish 程序；不改重发看板。

## 现状约束

- 商品状态由 `buildVitalityStatus` 计算：`sold` 优先级高于 `offline`；存在售出事件时即显示「售出」。
- 详情抽屉 `ProductDrawer.vue` 只读展示，不写事件；网页端已有 `insertEvent` 可写 `goofish_events`（带 `dedupe_key`）。
- 下架页签包含 `offline` 与 `missing`（CDP 已无）两种状态；从未进过 Excel 的下架合成行也属于 `offline`。
- 售出合成行默认只展示平台订单状态为待发货/已发货/待收货的售出事件；手动售出无平台状态，需单独视为可见。

## 方案取舍

| 方案 | 说明 | 取舍 | 结论 |
|---|---|---|---|
| A. 直接写入 `sold` 事件 | 新增 `type=sold`、`data.source=user` 的事件，复用 sold > offline 状态规则 | 即时生效、不改表结构、保留原下架事件 | **采用** |
| B. 改写原 `offline` 事件为 `sold` | 直接改旧事件 | 破坏历史，与既有事件模型不一致 | 不采用 |
| C. 写待确认项等本地处理 | 依赖本地 pending 消费 | 不即时，且本地消费未接入 | 不采用 |

## 设计

### 按钮与可见条件

- 位置：详情抽屉头部，`关闭` 按钮左侧；使用 `.btn .btn-primary .btn-sm`。
- 仅当商品当前状态为 `offline`（下架）或 `missing`（CDP 已无）时显示；在售、售出、已重发、状态不可用（快照缺失/不完整）时不显示。
- 按钮文案：`判定为售出`；提交中禁用并显示 `提交中…`。

### 写入事件

点击后弹出确认框，确认后写入 `goofish_events`：

```js
{
  item_id: itemId,
  type: 'sold',
  occurred_at: new Date().toISOString(),
  data: { title, price, picUrl, createTime, source: 'user' },
}
```

- `title/price/picUrl/createTime` 优先取活力行，缺失时从该商品已有事件（如 offline）的 `data` 兜底。
- 不设置 `data.status`，列表状态文案回落为「售出」。
- 不删除、不撤销原 `offline` 事件。

### 状态与刷新

- `vitalityStatus.js`：合成行售出可见条件增加「`data.source === 'user'` 的手动售出事件视为可见」，保证从未进 Excel 的合成下架行改判后仍留在「售出」页签。
- 详情抽屉写入成功后重新加载事件（按钮因状态变为 `sold` 自动隐藏，动作记录追加「售出」），并通知上层刷新商品活力列表：该商品从「下架」页签移到「售出」页签，售出时间=点击时刻。

## 实现边界

- `src/components/ProductDrawer.vue`：读取在售快照并计算当前状态、按钮、确认、写事件、重新加载、`changed` 事件。
- `src/modules/vitality/VitalityModule.vue`：接收刷新信号并重新加载。
- `src/App.vue`：ProductDrawer `changed` → 递增刷新信号传给 VitalityModule。
- `src/services/vitalityStatus.js`：手动售出合成行可见性。
- `src/services/vitalityStatus.test.js`：新增单测覆盖手动售出覆盖下架、合成行手动售出可见。

## 验收

1. 商品活力 → 下架商品 → 商品详情，头部显示「判定为售出」；在售/售出/已重发商品不显示。
2. 点击 → 确认 → 写入 `sold` 事件（`source=user`，`occurred_at` 为当前时间）；详情动作记录出现「售出」，按钮消失。
3. 列表自动刷新：该商品从「下架」移到「售出」，计数同步，售出时间正确；合成下架行不消失。
4. `npm test` 全部通过；`npm run build` 通过。
