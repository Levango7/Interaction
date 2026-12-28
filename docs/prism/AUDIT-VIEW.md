# 安全审计事件查看面板（CORE-1，2026-12-29）

> 基线：main `02865011`（PR #145 后）。分支 `feat/prism-audit-view`，worktree `F:\wt\prism-audit-view`。
> 选定缺口：`docs/demand-ledger.md` DL-O28 剩余项之一——**`__audit__` 审计事件目前无查询页（只有 API）**。

## 问题与范围

内核已经在做敏感操作审计（`audit()` 把事件落到 `__audit__` 命名空间），并有只读 `GET /api/audit?limit=N`（服务端上限 500）；但普通用户/管理员只能在 API 里看 JSON，前端设置页没有任何入口。

本轮只做「只读查看」：

- 不改鉴权策略、不新增写接口、不新增审计事件类型；
- 不实现默认鉴权 token（DL-O28 的另一个子项，涉及 web/CLI/测试的配对流程，单独批处理）；
- 不新增后端路由；复用既有 `/api/audit`。

## 改动

- `agent/web/src/lib/api.ts`：新增 `getAuditEvents(limit = 100)`，只发 GET `/api/audit?limit=N`，前端把 limit 夹在 1..500。
- `agent/web/src/ui/AuditLogPanel.tsx`（新）：
  - 挂载即加载、按 `seq` 倒序显示（最新在前）；显示 `共 total 条，显示最近 N 条`；
  - 已知内置事件的人类可读标签 + 摘要：导出备份、删除记忆、删除笔记、项目/工作区使用工作区外路径、本次运行覆盖审批策略、继续运行；未知类型保留原类型并截断 JSON 摘要（178 字符内）；
  - 每条可展开「原始数据 · #seq」`<details>`，`<pre>` 原样展示 payload；所有内容用 React 文本渲染，无 `dangerouslySetInnerHTML`；
  - 加载中、空态（说明什么操作会出现在这里）、错误态 + 重试、刷新按钮（重新 GET）；失败文案走统一 `errorMessage`（PR #144 映射后网络错误为中文）；
  - `h1` 自动聚焦（tabIndex=-1），移动端 640px 以下换行适配。
- `agent/web/src/components/SettingsView.tsx`：数据分组新增「安全审计」项（`status: 在本页查看`，主项列表，不跳主导航）；点击进入虚拟面板（与用量/版本同样的面板形态）并提供「数据与关于」返回按钮；`categoryFor` 忽略虚拟 id `audit`。
- `agent/web/src/ui/ui.css`：新增 `.pr-audit-*` 样式，只用现有 `--p-*` 语义 token，深/浅主题复用；登记一个 `@media (max-width: 640px)`。
- 测试：
  - `agent/web/tests/audit-log.test.tsx`（新）4 条：加载/倒序/摘要/原始数据展开、空态+刷新、错误+重试中文、未知类型截断；
  - `agent/web/tests/audit-api.test.ts`（新）1 条：GET 路径与 limit 1..500 夹取；
  - `agent/web/tests/settings-view.test.tsx`：mock `getAuditEvents`，新增「从数据分组进入安全审计只读面板」测试。

## 验证

- web：`tsc --noEmit`、`tsc -p tsconfig.test.json` 通过；**40 files / 268 tests pass**（含合并后的 ERR-1 映射）；`vite build` 通过。
- `npm run lint`（agent）：0 errors / 6 既有 warnings；`lint:agent-breakpoints`：64 文件 / 29 处全部登记。
- 官方 mock E2E：**PASS**。
- 真浏览器验收（本机 Chrome headless + 真内核 + 空 DB）：
  1. 通过公开 `/api/export` 触发 2 条真实 `export.created` 审计事件（`GET /api/audit` 验证 `total=2`）；
  2. 首页 → 设置 → 数据 → 安全审计 → 面板加载 2 条事件，按 seq 倒序；展开「原始数据 · #2」看到 `{"type":"export.created",...}`；
  3. 深色 1440×900、浅色 1440×900、浅色移动 390×844 全部 `overflow=0`，无 console.error；
  4. 截图在 `_tmp/prism-audit-view/shots/`（`audit-dark-1440-open.png`、`audit-light-1440.png`、`audit-light-mobile-390.png`），日志 `_tmp/prism-audit-view/audit-e2e.log`。

## 边界

- 只显示最近 200 条（前端默认；服务端 hard cap 500）；没有筛选、搜索、分页或导出按钮。
- 摘要只对当前已知的 7 类审计事件做中文命名；新的审计事件类型自动回落为原始类型 + JSON 摘要（仍可展开完整原始数据），不丢信息但不会自动翻译。
- 与原来一样，未设 `AGENT_AUTH_TOKEN` 的 loopback 独立内核 `/api/audit` 无额外鉴权；本轮不改变此策略（仅桌面放在主进程随机 token 后面）。默认鉴权配对留待单独批。
