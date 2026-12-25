# test-hub — DooTask 测试用例与发版质检插件

TanStack Start（Vite + Nitro SSR）+ React 19 + Tailwind v4 + SQLite（`better-sqlite3` WAL）单进程全栈插件，协议 v2，挂载路径 `/apps/test-hub`。

## 常用命令（均在 `src/` 下执行）

- `npx tsc --noEmit` — 类型检查（`pnpm build` 不做类型检查，改完务必自查）
- `pnpm test` — Vitest 单元测试（覆盖业务逻辑、401/权限/安全边界与 `.xlsx` 导入导出）
- `pnpm build` — 构建客户端与 Nitro SSR 产物（核对 `.output/public/assets/styles-*.css` 与服务端引用哈希一致）
- `pnpm generate-routes` — 增删 `src/src/routes/` 路由文件后重新生成 `routeTree.gen.ts`
- 本地镜像：`docker build -t dootask/test-hub:0.1.0 -f src/Dockerfile src`

## 目录结构

- `config.yml`、`logo.svg`、`README*.md` — 顶层商店元数据
- `0.1.0/` — A 型真实版本目录（`config.yml`、`docker-compose.yml`、`nginx.conf`、`openapi.yaml`、`ai-kb/`、`CHANGELOG*.md`）
- `src/` — 全栈工程（业务代码在 `src/src/`，别名 `#/`）

## 关键约定与避坑

- **basePath 四处一致**：`vite.config.ts` 的 `base: '/apps/test-hub/'`、路由 `basepath: '/apps/test-hub'`、`nginx.conf`（`/apps/test-hub/assets/` 剥前缀在前，`/apps/test-hub/` 不剥在后，设 `client_max_body_size 32m`）、`0.1.0/config.yml` 的 `menu_items.url`。
- **鉴权与安全边界**：所有内部 `/api/*` 必须验证 `Authorization: Bearer <dta_...>`，无 Token 必返回 `HTTP 401`；公开报告接口走 `/api/public/reports/:token` 且仅返回最小脱敏统计字段；服务端 `DooTaskClient` 路径必须带 `/api/` 前缀（如 `/api/project/lists`、`/api/project/task/lists`），`0.1.0/config.yml` 的 `permissions` 不带 `api/` 前缀。
- **Excel 安全与导出**：导入接口仅允许 `.xlsx` / `.csv`（校验扩展名、MIME 与 ZIP 魔数 `PK`），严禁危险文件；导出全部用 `xlsx`（SheetJS）在服务端生成 `.xlsx`（自动计算中英文 `!cols` 列宽，保留 `?format=csv` 兼容），走 60 秒一次性短链 `/apps/test-hub/api/downloads/:token`。
- **SQLite 与构建**：连接挂在 `globalThis[Symbol.for('test-hub.db.singleton')]`；`styles.css` 首行保留 `@import 'tailwindcss' source('./');`；保留 `src/.gitignore` 与 `src/.dockerignore`；`Dockerfile` 含原生 `better-sqlite3`，保持 `FROM node:20 AS builder`。
- **UI 对齐宿主**：通透无边框顶栏，最多 3 个一级 Tab（`用例库`/`测试计划`/`质检报告`），零原生 `<select>`（统一使用 Radix `AppSelect`），严格跟随宿主主题与语言（无手动语言切换按钮），接入 `connectBackLayers` 与 `useAnimatedPresence`。
