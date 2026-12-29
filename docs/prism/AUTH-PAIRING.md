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
