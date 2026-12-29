# 浏览器端 AGENT_AUTH_TOKEN 配对（AUTH-1，2026-12-29）

> 基线：origin/main `c61dfa69`。分支 `feat/prism-auth-pairing`，worktree `F:\wt\prism-auth`。

## 问题与范围

内核支持 `AGENT_AUTH_TOKEN`：设置后除 `/api/health` 外的 `/api/*` 都要求 Bearer；非 loopback 绑定时强制要求。但浏览器端此前只有桌面宿主自动注入 token 的路径，普通浏览器（以及远程访问者）一旦遇到 401 只会卡在「没能打开 Prism / 登录状态已失效」，没有任何输入令牌的入口。

本轮只补 **浏览器端配对流程**，让 `AGENT_AUTH_TOKEN` 在 Web 上真正可用：

- 不改变默认 loopback 无 token 的行为（`AGENT_AUTH_TOKEN` 未设时仍不鉴权）；
- 不实现「默认自动生成并持久化 token」——这会改变所有现有启动脚本/测试/本地开发流程，需要单独一批处理；
- 桌面宿主自动 token 流程不变。

## 改动

- `agent/web/src/lib/useAgent.ts`：
  - 新增 `authRequired` 状态与 `submitAuthToken(raw)`；
  - bootstrap 遇到 `ApiError` 401 时进入配对态（首次无错误；输错后提示「令牌不正确或已失效，请重新输入。」），不再显示普通「没能打开 Prism」；
  - `submitAuthToken` 只调用 `setAuthToken(token)`（API 客户端内存变量）并递增 `bootEpoch`，让完整 bootstrap 带 Bearer 重试；成功后清除配对态；
  - 浏览器配对尝试用 ref 区分首次 401 与错误令牌重试，不写入任何持久存储。
- `agent/web/src/ui/AuthPairing.tsx`（新）：配对页 —— 品牌、说明、密码输入（`aria-label="访问令牌"`）、错误 `role="alert"`、连接按钮（空输入禁用）、内存-only 说明。
- `agent/web/src/ui/PrismApp.tsx`：`authRequired` 优先于普通错误屏渲染 `AuthPairing`。
- `agent/web/src/ui/ui.css`：配对页样式，沿用现有 `--p-*` token 与安全区 padding。
- `agent/server/src/index.ts`：启用 bearer auth 时启动日志打印提示（不打印 token 值）。
- `agent/web/tests/auth-pairing.test.tsx`（新）：mock fetch 网关要求 `Bearer pair-secret`；验证 401→配对页、错误令牌中文报错、正确令牌加载首页、认证请求带 Bearer、token 不进 localStorage/sessionStorage/URL。
- `agent/README.md`：新增「Bearer token in the browser」说明。

## 验证

- web 单测：`auth-pairing.test.tsx` 1 条通过；全量 **43 files / 271 tests pass**（含原 42/270）。
- 真 Chrome + 真内核（`AGENT_AUTH_TOKEN=pair-secret`）+ 本地 mock SSE（`_tmp/prism-auth/auth-e2e.mjs`，仅本地证据）：
  - Node 直接探测：`/api/sessions` 无 token **401**、带 Bearer **200**；启动日志包含「bearer auth enabled」提示；
  - 1440×900 深色：首次打开显示「需要配对令牌」，无 `.pr-app`，空输入时连接按钮禁用；截图 `auth-pairing-dark-1440.png`；
  - 输错令牌：显示「令牌不正确或已失效，请重新输入。」，仍停留在配对页；截图 `auth-pairing-wrong-dark-1440.png`；
  - 输入正确令牌：加载首页「今天，想完成什么？」，随后通过带 Bearer 的 API + SSE 发送消息并收到 mock 回复；截图 `auth-paired-home-dark-1440.png`、`auth-paired-chat-dark-1440.png`；
  - 存储检查：`localStorage` / `sessionStorage` / URL 均不含 token，内存 token 不显示配对页；
  - 刷新页面：重新回到配对页（证明令牌仅内存）；截图 `auth-after-reload-dark-1440.png`；
  - 390×844 浅色：配对页与配对后首页均无横向溢出、无 console.error / 未捕获异常；截图 `auth-pairing-light-390.png`、`auth-paired-home-light-390.png`。
- 全量回归：web **43 files / 271 tests pass**；server **454 tests（453 pass / 1 skip）**；`npm run typecheck` 四腿通过；web/server build 通过；官方浏览器 mock E2E PASS；`npm run lint` 0 errors / 6 既有 warnings；breakpoints 66 文件 / 32 处全部登记。

## 边界

- 令牌只保存在**当前页面内存**：刷新/重新打开需要重新输入；这是有意取舍（不写 localStorage/sessionStorage/URL、不记日志）。
- 仅覆盖浏览器首次 bootstrap 的 401 配对；已配对会话中途 token 失效仍走原有错误提示与重连逻辑，不会自动弹配对页。
- 未实现 `AGENT_AUTH_TOKEN` 缺省时自动生成/持久化（默认鉴权）；未设置该环境变量的 loopback 仍不鉴权。非 loopback 仍强制要求 token（既有行为）。
- 桌面端仍由宿主 `bootstrap()` 注入一次性 token，不经过这个页面。

## AUTH-2（2026-12-29 续）：默认 loopback 自动生成与持久化 token

> AUTH-1 之后补上 PR-004「默认鉴权」；浏览器配对入口已就绪，本轮让未显式配置 token 的 loopback 内核也真正受保护。

### 行为

- **loopback + 未设 `AGENT_AUTH_TOKEN`**：`index.ts` 启动时调用 `ensureLoopbackAuthToken`：
  - 首次生成 `randomBytes(32).toString("base64url")`（43 字符），写入与 `AGENT_DB` 同目录的 `.agent-token`（`mode: 0o600`，`wx` 防覆盖竞争）；
  - `AGENT_AUTH_TOKEN_FILE` 可覆盖文件路径（支持相对路径→绝对路径）；
  - 后续启动读取同一文件并复用；已存在但为空/格式非法（非 `[A-Za-z0-9_-]{32,}`）时**启动 fail-closed 报错**，不静默覆盖；
  - 启动日志：总是打印 token 文件路径；仅当本次新生成时打印一次配对 token（不打印后续启动的 token 值，避免日志长期留存）；
  - `.gitignore` 忽略 `.agent-token`，防止本地令牌误提交。
- **显式 `AGENT_AUTH_TOKEN`**：仍优先，不读/写 token 文件（桌面宿主、显式部署与 CI 使用这条路径）。
- **非 loopback**：`config.ts` 仍强制要求显式 `AGENT_AUTH_TOKEN`（不自动生成），TLS 规则不变。
- **`/api/health`** 仍公开；其余 `/api/*` 一律 Bearer。
- **浏览器**：沿用 AUTH-1 配对页，把启动日志/文件里的 token 粘贴进去，之后内存保存。
- **CLI**：`agent/cli/lib/client.mjs` 改为每次请求动态读取 `PRISM_AUTH_TOKEN`（不再模块加载时固化）；`agent/cli/smoke.mjs` 读取内核自动生成的 `.agent-token` 并给 phase1/phase2 设 token。
- **官方浏览器 E2E**：`scripts/agent-browser-e2e.mjs` 给内核显式 `AGENT_AUTH_TOKEN=e2e-token`，并在打开页面后通过 UI 配对页输入 token 再继续原有流程。
- **HTTP 测试**：`server/tests/permission-mode.test.ts` 的 HTTP 套件清除环境 token、依赖默认生成，并从 `.agent-token` 读取后自动带 Bearer；新增「无 Bearer 401 / 带 Bearer 200 / 文件持久化」断言。
- **评测 HTTP 黑盒 harness**：`agent/eval/lib/http-harness.mjs` 从内核临时目录的 `.agent-token` 读取自动 token，普通请求与 SSE 请求都带 Bearer；避免默认鉴权生效后 scripted eval 的 HTTP 题 401。
- 新增 `server/tests/auth-token.test.ts`：首次生成+0600（非 Windows 检查）、二次复用、`AGENT_AUTH_TOKEN_FILE` 覆盖、非法/空文件 fail-closed。

### 验证

- `server/tests/auth-token.test.ts`（3 条）通过。
- HTTP 权限模式套件在**无 `AGENT_AUTH_TOKEN` 环境**下通过，并验证未授权请求 401。
- CLI smoke：默认 token 生成 → CLI 读取 `.agent-token` → health/new/stream 全通过。
- 官方浏览器 mock E2E：UI 配对页输入 `e2e-token` → 原全部断言通过。
- 真 Chrome + 真内核：未设 `AGENT_AUTH_TOKEN` 启动，自动生成 `.agent-token`，首次日志含配对 token；浏览器配对后加载首页并发消息；重启复用同一 token 且不再生成新文件；显式 env 时不生成文件；非 loopback 无 env 启动报错。
- 全量回归：web **43 files / 271 tests pass**；server **458 tests（457 pass / 1 skip）**；四腿 typecheck、web/server build 通过；CLI smoke **SMOKE PASS**；更新后的官方浏览器 mock E2E **PASS**（含 UI 配对步骤）；lint 0 errors / 6 既有 warnings；breakpoints 66 文件 / 32 处全部登记。
- 评测：`node eval/run.mjs --repeat 1 --no-write` **81 / 81 pass**，出网 0。
- 本地证据：`_tmp/prism-default-auth/default-e2e.log`、`_tmp/prism-default-auth/shots/`（未提交）。

### 边界

- 自动生成仅针对 **loopback**；非 loopback 仍必须显式设置 `AGENT_AUTH_TOKEN`。
- loopback 的 token 值只在**首次生成**的启动日志里打印一次；后续启动只提示 token 文件路径，需要 `cat`/打开文件查看（或由宿主显式传 env）。
- token 文件与数据库同目录（默认 `agent/server/data/.agent-token`）；文件权限在 Windows 上不保证 0600 语义（依文件系统 ACL），Linux/macOS 以 `mode: 0o600` 创建。
- 仍不持久化浏览器端 token（内存-only）；CLI 需要用户/脚本自行传入 `PRISM_AUTH_TOKEN`（smoke 已示范从文件读取）。
