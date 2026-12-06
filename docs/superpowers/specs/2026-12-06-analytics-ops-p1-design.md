# 日常运营分析（P1）设计：商品诊断 + 大盘转化率

日期：2026-12-06
状态：已批准（A 为主、C 为辅分期中的 P1）

## 背景与意图

P0 解决了「为什么没数据」。P1 回答运营每天的两个问题：**哪些商品需要处理**、**店铺转化链路哪一环掉了**。现有数据已足够，不新增抓取。

现状核实：

- 商品活力已有曝光/浏览/CTR/询单/支付/转化率/排序/状态分组，缺「上架天数」和可执行的诊断标签。
- 全店快照已有来源/时段/地域分布，无需新增。
- 经营趋势只有 7 个基础指标，缺派生转化率。

## 目标 / 非目标

- 目标：
  1. 商品活力新增「上架天数」「诊断」列与诊断筛选，直接回答“今天处理哪些”。
  2. 经营趋势大盘新增转化指标组：点击率、询单率、支付转化率、客单价、退款率。
- 非目标：不改抓取、不改 Supabase 表结构、不做 P2 的双轨归因。

## 口径定义（本次定案）

| 指标 | 公式 | 数据来源 |
|---|---|---|
| 点击率 ctr | 浏览量 ipv / 曝光次数 showPv | daily payload |
| 询单率 chatRate | 询单人数 chatUv / 访问人数 vstUv | daily payload |
| 支付转化率 payConv | 支付人数 payByrCnt / 访问人数 vstUv | daily payload |
| 客单价 aov | 支付金额 payAmt / 支付笔数 payOrdCnt | daily payload |
| 退款率 refundRate | 退款笔数 rfdOrdCnt / 支付笔数 payOrdCnt | daily payload |

商品诊断标签（互斥，按顺序取第一个命中）：

| 标签 | 条件 |
|---|---|
| 缺数据 | `metricsMissing = true` |
| 成交中 | `payCount >= 1` |
| 零动销 | 上架 ≥ 7 天 且 `exposure >= 100` 且 `payCount = 0` |
| 高曝光低点击 | `exposure >= P75` 且 `ctr <` 现有 CTR 低阈值（`ctrThreshold.js`） |
| 无标签 | 其余 |

上架天数：`今天 - createTime`，按北京日期取整；`createTime` 缺失显示 `—`。

## 改动点

1. `src/engine/trend.js`：新增 `DERIVED_KEYS = ['ctr','chatRate','payConv','aov','refundRate']`；`buildDailySeries` 计算派生值；`dayContext` 同时对比派生指标。
2. `src/engine/vitality.js`（新建）：`daysSince`、`exposureP75`、`diagnoseItem` 纯函数。
3. `src/modules/trend/TrendModule.vue`：大盘表增加「转化」分组（百分比/金额格式化）。
4. `src/modules/vitality/VitalityModule.vue`：新增两列、诊断筛选下拉。

## 验证

- vitest：派生指标计算、跨月天数、P75、诊断优先级。
- `npm run build` 通过；线上核对商品活力与大盘。
