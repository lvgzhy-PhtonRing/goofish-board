# 商品活力详情：重发关联（已经重发）与判定为下架

日期：2026-12-25
状态：待确认

## 目标

把「重发关联」从重发看板搬到**商品活力 → 商品详情**，并补齐售出侧的对称入口：

| # | 入口 | 动作 |
|---|---|---|
| 1 | 商品活力 → 下架 → 详情 → 「判定为售出」 | 已有，不动 |
| 2 | 商品活力 → 售出 → 详情 → 「判定为下架」 | 新增：撤销该商品的售出事件，商品回到「下架」 |
| 3 | 商品活力 → 下架 → 详情 → 「已经重发」 | 新增：选一件在售商品完成重发关联，并把那件商品的「上新」事件改写成「重发」 |

重发看板里的「改判为重发」入口**删除**（只保留商品详情这一个入口）。

非目标：不改云端表结构；不改本地 goofish 采集程序；不改重发轮次规则与排队规则；不做撤销「判定为下架」的专用按钮（再用「判定为售出」即可改回）。

## 现状（代码事实）

- `ProductDrawer.vue` 已加载：活力行、CDP 在售快照（`shopStatus.payload.items`）、快照序列、active 事件；已实现「判定为售出」（写 `sold` 事件）。
- 商品状态由 `buildVitalityStatus` 计算，优先级：在售 > 手动售出 > 售出 > 已重发 > 下架 > CDP 已无。
- 下架页签 = `offline` + `missing`；售出页签 = `sold`。`canMarkSold` 在 `offline` / `missing` 时为真。
- 事件读取只取 `status=eq.active`，`revokeEvent` 把行置 `revoked` 后即消失。
- `eventDay()`：`discovered`/`repost` 若带 `data.createTime`，按该日期归属；否则按 `occurred_at`。
- 重发看板的池状态在云端 `goofish_board_state`，由 `republishStore` 维护；`reclassifyAsRepost(newId, oldId, extra)` 复用 `recordRepost(..., { confirmMerge: true })`，负责：旧商品 → `REPOSTED`、新商品 → `PROTECTED`（`WAITING_NEW_LISTING_DATA`）、`NEW_LISTING` 日志标注「已改为重发」、同一对幂等。

## 方案取舍

### 事件怎么改（已由大王陛下确定）

| 方案 | 动作 | 取舍 | 结论 |
|---|---|---|---|
| A. 就地改写原「上新」事件 | 把那条 `discovered` 改成 `repost`：`occurred_at`=当天、`data` 补 `oldItemId/matched` | 只留一条记录；趋势当天「上新」-1、「重发」+1；行 ID 不变 | **采用** |
| B. 撤销上新 + 新写重发 | 上一版实现 | 两条记录并存，时间线略乱 | 不采用 |

### 「判定为下架」怎么压过售出（已由大王陛下确定）

| 方案 | 动作 | 取舍 | 结论 |
|---|---|---|---|
| A. 写一条手动下架事件 | 与「判定为售出」对称 | 平台售出记录仍留痕 | 不采用 |
| B. 撤销售出事件 | 把该商品所有 active 的 `sold` 置 `revoked` | 直接消失，商品回到「下架」；平台数据本身不动 | **采用** |

### 看板入口（已由大王陛下确定）

删除重发看板「保护 / 健康 / 数据不足」卡片上的「改判为重发」按钮与选择面板。

## 设计

### 1. 入口与可见条件（ProductDrawer）

| 按钮 | 可见条件 | 文案 / 确认 |
|---|---|---|
| 判定为售出 | 已有：`offline` / `missing` | 不变 |
| 判定为下架 | 当前状态 `sold` | `确认将「标题」判定为下架？将撤销该商品的售出记录，商品回到「下架」。` |
| 已经重发 | `offline` / `missing`（与「判定为售出」同条件） | 打开面板，不做 confirm |

三个按钮都在抽屉头部、`关闭` 左侧；提交中禁用并显示 `提交中…`。

### 2. 「已经重发」面板

```
这件商品是否已重发为新商品？
[ 搜索标题或 ID…                    ]
[ 选择在售商品 ▾ ]              ← CDP 在售快照，排除当前商品，按上架时间倒序
   1103392816…  MINIGT 76号 LB☆WORKS  ¥460 · 上架 12-20
[ 确认关联 ]
```

- 候选来源：`shopStatus.payload.items`（当前在售快照），字段取 `itemId/title/price/createTime/picUrl`；快照不可用时面板显示「在售快照不可用，无法选择商品」。
- 关键字过滤：标题（小写包含）或商品 ID 包含。
- 未选择时「确认关联」禁用。

### 3. 确认后的动作顺序（原子、可重试）

```
① 看板同步：store.reclassifyAsRepost(newId, oldId, extra)
② 云端事件：改写新商品的 discovered → repost
③ 抽屉重新加载 + 通知商品活力刷新
```

- **先看板、后事件**：事件改写成功即会让商品离开「下架」，按钮随之消失；反过来若先写事件再看板失败，用户就没有重试入口。按此顺序，任一失败都停在「商品仍在下架、按钮仍在」，重试安全（看板侧同对幂等，事件侧幂等改写）。
- `extra` 同时携带新旧两侧字段：
  - 新商品自身：`title / price / createTime / picUrl`（取自所选候选，避免回落到旧商品字段）；
  - 旧商品：`matchedTitle / matchedPrice / matchedCreateTime`（旧商品不在重发池时用于建行）。
- 看板同步失败（如新商品在重发池中已归档/已重发）→ 中止，抽屉显示错误，不改事件。提示沿用 store 的中文错误。

### 4. 事件改写（`reclassifyRepost` 重写）

```js
// 有 active discovered：就地改写
{
  type: 'repost',
  occurred_at: now.toISOString(),
  data: { ...原 data, oldItemId: oldId, matched: oldId, source: 'user' },
}
// 没有 discovered（从未抓到上新）：补写一条 repost 事件
```

- 保留 `data.title / price / picUrl / createTime`（描述的是新商品自身）。
- **不修改 `dedupe_key`**：仍保留 `discovered:<新ID>`，既避免同一商品日后再次被登记为「上新」，也让重复改写幂等。
- 约定：改写后的行 `type='repost'`，但 `dedupe_key` 仍是 `discovered:<新ID>`（刻意保留）。**不要按 `dedupe_key` 前缀判断事件类型**，一律看 `type`。
- 同时更新 `updated_at`（沿用 `revokeEvent` 的写法）。
- 缺少新旧 ID 时抛错。

### 5. 日期归属：重发按记录日

原规则下 `repost` 事件若带 `data.createTime` 会按商品上架日归属，与「改成当天是重发」冲突。改为：

```js
export function eventDay(event) {
  const data = event?.data || {}
  // 重发按记录日归属；上新按商品实际上架日归属
  if (event?.type === 'discovered' && data.createTime) return toDay(data.createTime)
  return toDay(event?.occurred_at)
}
```

- 影响：历史上带 `data.createTime` 的 `repost` 事件（看板确认重发时写入、或本次改写保留的字段）在趋势/归档里的归属日会从「商品上架日」变为「确认记录日」——这正是本次想要的效果，但属于对既有数据的分桶变化，已知并接受。抽屉的「重发血缘」切换日单独优先 `data.createTime`，因此曲线仍按新商品真实上架日显示。
- `ProductDrawer` 的重发血缘切换日改为优先 `data.createTime`（新商品真实上架日），缺失时退回 `eventDay(event)`，保持曲线归属准确。

### 6. 判定为下架（`markOffline` 新服务）

```js
// 撤销该商品所有 active 的 sold 事件
PATCH goofish_events?id=eq.<id>  { status: 'revoked', updated_at }
```

- 只处理 `type='sold'` 且 `item_id` 等于当前商品；其它商品、`offline`/`pay_increment` 不动。
- 无售出事件时不报错（返回空列表）。
- 结果：商品状态回到 `offline`（有下架事件）或 `missing`（CDP 已无），两者都在「下架」页签；「售出」计数减 1。
- 平台再次同步到新的售出事件（不同日期键）时仍会显示售出——属于平台事实，可再点一次「判定为下架」。

### 7. 看板入口删除

删除 `RepublishModule.vue` 中：`reclassifyTarget / reclassifyOldId / reclassifyKeyword / reclassifyCandidates / newListingIds / canReclassify / reclassifyOptions / reclassifyRoundWarning / loadReclassifyCandidates / openReclassify / closeReclassify / confirmReclassify`、对应模板与 `reclassifyRepost` 引用；`republishStore` 的 `reclassifyAsRepost` 保留（改由抽屉调用），`new_listing_ids` 随按钮一起删除（无其它使用方）。

## 影响面

| 位置 | 变化 |
|---|---|
| 商品活力 · 下架 | 关联后该商品变成「已重发」，不再计入下架（既有 2026-12-04 规则），只在「全部」可见 |
| 商品活力 · 售出 | 判定为下架后移到「下架」，售出计数 -1 |
| 商品活力 · 在售 | 新商品显示「重发上架 · 原 ID」，诊断仅把「新品观察」换成「重发观察」 |
| 趋势 | 原「上新」当天 -1、「重发」当天 +1（事件类型与日期都改） |
| 归档 | 同趋势，按事件日重新归类 |
| 重发看板 | 保护页签不再出现「改判为重发」按钮；被关联的新商品显示「等待新商品数据」 |

## 实现边界

| 文件 | 改动 |
|---|---|
| `src/components/ProductDrawer.vue` | 两个按钮、重发面板、两个动作、看板 store 接入 |
| `src/services/automationApi.js` | 新增 `updateEvent`（PATCH 事件行） |
| `src/services/reclassifyRepost.js` | 重写为「就地改写 discovered → repost，缺失则补写」 |
| `src/services/markOffline.js`（新） | 撤销售出事件 |
| `src/services/events.js` | `eventDay` 重发按记录日 |
| `src/engine/republishStore.js` | 删除 `new_listing_ids`（保留 `reclassifyAsRepost`） |
| `src/modules/republish/RepublishModule.vue` | 删除改判入口与相关逻辑 |
| 测试 | `reclassifyRepost.test.js` 重写、新增 `markOffline.test.js`、`events.test.js` 补日期用例、`republishStore.test.js` 去掉 `new_listing_ids` 断言 |

## 验收

1. 下架 / CDP 已无商品详情：头部出现「已经重发」；面板可搜索并选择在售商品；未选择时「确认关联」禁用。
2. 确认关联后：该商品的 active `discovered` 事件被就地改为 `repost`（`occurred_at`=当天，`data.oldItemId`=旧商品），没有新增重复行，`dedupe_key` 不变。
3. 关联后：旧商品在商品活力变为「已重发」、退出下架页签；新商品在售行显示「重发上架 · 原 ID xxx」且不再是「新品观察」。
4. 趋势：原上新日「上新」-1，当天「重发」+1。
5. 售出商品详情：头部出现「判定为下架」；确认后该商品所有 active 售出事件变为 `revoked`，商品回到「下架」，售出计数 -1。
6. 重发看板「保护 / 健康 / 数据不足」卡片上不再有「改判为重发」。
7. 任一写入失败时：抽屉显示错误，商品仍停留在原页签，可重试。
8. `npm test` 全绿、`npm run build` 通过。

## 风险与已知限制

| 风险 | 说明 |
|---|---|
| 撤销售出会丢平台订单痕迹 | 大王陛下已选 B；趋势/归档里那笔售出不再显示。平台后台数据不受影响 |
| 新商品在重发池中已归档/已重发 | 看板同步报错并中止，事件不改；提示改用重发看板人工流程 |
| 重发日归属改变 | 带 `data.createTime` 的 repost 事件（看板写入的、以及本次改写保留的）归属日变为「确认记录日」；属既有数据分桶变化，已知并接受 |
| 组件无自动化测试 | 仓库无 Vue 测试环境，抽屉交互只由 `npm run build` 覆盖 |
