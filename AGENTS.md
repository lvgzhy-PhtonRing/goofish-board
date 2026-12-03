# Repository Guidelines

## 项目定位
本仓库是「店铺数据分析系统」的**网页端（W）**：Vue 3 + Vite + Tailwind + FontAwesome，部署到 GitHub Pages，数据在 Supabase。本地程序与云端的关系见 `docs/项目关系.md`。

## 项目结构与模块组织
- `src/App.vue`：登录、会话、页签切换。
- `src/components/`：`AppSidebar`、`LoginPanel`、`ProductThumb` 等通用组件。
- `src/modules/{shop,vitality,republish,archive}/`：全店数据、商品活力、重发看板、店铺动态。
- `src/engine/`：纯函数规则（如 `republish.js`、`republishStore.js`）及其单测。
- `src/services/`：`supabaseClient`（REST + 版本锁）、`automationApi`、`cloudState`、`vitalityStatus`、`dataSources`。
- `docs/supabase/*.sql`：云端建表脚本（001~004）。

## 构建、测试与本地开发
- 安装：`npm install`
- 测试：`npm test`（Vitest，当前基线 **55 passed**）
- 构建：`npm run build`
- 开发：`npm run dev`

## 编码风格与命名约定
- 纯 JS + Vue 3 组合式 API，沿用现有 `.apple-card` / `.btn` 样式。
- **UI 必须遵守 `docs/UI准则.md`**（与 Ysp-app 同一套设计系统；颜色/字号/圆角/间距一律取自该文档 token，不得自造）。
- 不引入新框架或 SDK；新增依赖需说明理由。
- 计算逻辑放 `src/engine/` 并写单测；规则变化同步改测试，不得靠删除断言通过。
- 界面文字用中文，只做电脑端。

## 提交流程
- 不直接 push `main`（会触发 Pages 部署）：用分支，由用户合并。
- 一个任务一个提交；Commit 用 Conventional Commits（`feat(...)`、`fix(...)` 等）。

## 安全与配置
- 本仓库**公开**：不得提交任何密钥；前端只用 publishable key。
- 对闲鱼全程只读：不发布、不下单、不改价。

## 相关项目（三端）
- **本地程序（L）**：`../goofish/ai-goofish-monitor-master`（Python，抓取/导入/推送）
- **云端（D）**：Supabase 项目 `goofish-board`（本项目 `docs/supabase/` 为建表脚本）
- 文档：`../goofish/ai-goofish-monitor-master/docs/开发任务包/`（mtop 接口参考、看板数据规格）；`docs/superpowers/specs/`、`plans/`（设计与实现记录）
- 详细数据流与职责边界见 `docs/项目关系.md`。
