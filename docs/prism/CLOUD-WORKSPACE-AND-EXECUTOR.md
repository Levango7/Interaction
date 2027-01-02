# 云端工作区与执行器：设计与口径

> 2026-12-07 · 状态：**设计定稿（口径已定）；P0 三步 + P1「显式确认提交并推送 + diff 面板 + 分支切换 + 删除云端工作区」已实现（CLOUD-GIT-1..5）；执行器设置开关/桌面端打包开关待后续**
>
> 触发：用户「那就现在设计，口径现在定一下，本产品对标的是 minimax code、codex、qoder、zcode」。
> 关联：`docs/prism/ROADMAP.md`、`docs/prism/CONTRACT.md`、`POSITIONING-toC.md`、`docs/demand-ledger.md` DL-O53。
>
> **实现进度（2027-01-02）**：P0 第 1 步已落地——实际执行器是 `desktop/lib/shell-executor.js`（随 `desktop/lib/**` 打包），git 能力在同源 loopback 服务的 `/git/*` 路由（`desktop/lib/git-service.js`）：`POST /git/clone|fetch|pull`、`GET /git/status|branches|diff`；与 `/run` 共用 Bearer token / root 约束 / Origin 拒绝。`clone`/`fetch`/`pull` 请求体可带 `authHeader`（内核构造、仅存内存），执行器只经 `GIT_CONFIG_COUNT/KEY_0/VALUE_0` 注入 `http.extraHeader`，不进 argv。测试 `desktop/scripts/test-git-service.mjs` 用本地 bare repo 覆盖 clone→status/diff/branches→快进 pull→分叉 409、hooks 禁用、目录/符号链接逃逸、并发锁与 token 不回显。P0 第 2 步内核侧已落地（CLOUD-GIT-2）：`Workspace.source`（store `source_json` 迁移）、`GitWorkspaceService`（`clone/pull/status`，目录固定 `cloud/<provider>/<owner>/<repo>`，provider token 仅在内核内存、经 `authHeader` 传给执行器）、新路由 `POST /api/projects/:id/workspaces/cloud`、`GET /api/workspaces/:id/cloud/status`、`POST /api/workspaces/:id/cloud/pull`（非快进/脏树 409 附 `details.status`，审计 `workspace.cloud_*`），测试 `agent/server/tests/cloud-workspace.test.ts` 用本地 bare repo + 真执行器覆盖 clone→status→快进 pull→分叉 409。P0 第 3 步 Web 侧已落地（CLOUD-GIT-3）：`ProjectsView` 增「从云端仓库克隆工作区」卡片（provider→仓库→默认分支→克隆进度/错误）与云端工作区状态面板（来源/分支/最近拉取/clean·ahead·behind/改动列表/拉取 fast-forward 按钮/分叉或脏树冲突提示），workspace 行显示「云端 · provider · branch」；`useAgent` 接线 clone/status/pull 并在成功后刷新 projects；`Composer` 云端提示指向项目页克隆。CLOUD-GIT-4 补 P1 的显式提交并推送与差异面板：执行器 `/git/commit|push`（固定 argv、hooks/credential 禁用、`git push` 5 分钟超时、`git_push_rejected` 409）；内核 `GET /api/workspaces/:id/cloud/diff` 与 `POST /api/workspaces/:id/cloud/push`（硬性 `confirm:true`、message ≤2000；无改动跳过 commit 并 `committed:false`；push 拒绝回 `details.status` 并审计 `workspace.cloud_push_rejected`）；`ProjectsView` 面板显示 `git diff --stat`、提供提交说明输入 + 二次确认框（明示 `git add -A`/`git commit`/`git push` 不可自动撤销）与结果提示。CLOUD-GIT-5 补分支切换与删除：执行器 `/git/checkout`（干净工作树校验、分支名校验、脏树 409、不存在 404）；内核 `workspaceBranches` / `checkoutWorkspace`（更新 `source.branch` + 审计 `workspace.cloud_branch_switched`）/ `deleteWorkspace`（硬性 `confirm:true`、默认工作区/运行中会话拒绝、clone 目录严格 expected-root 校验后删除 + `store.deleteWorkspace` + 审计 `workspace.cloud_deleted`）；路由 `GET /api/workspaces/:id/cloud/branches`、`POST /api/workspaces/:id/cloud/checkout`、`DELETE /api/workspaces/:id?confirm=true`；`ProjectsView` 面板增分支下拉/切换与「删除云端工作区…」二次确认。执行器设置开关/桌面端默认关闭开关与真实 provider 端到端实测仍属后续阶段。

---

## 0. 一句话口径

**Prism 是本地优先的通用 agent（桌面 / Web 内核形态），不是云 IDE，也不是远程执行平台。**

云端仓库只做「**镜像到本机工作区**」：clone 由受控的执行器完成，读写仍走本机工作区工具与审批；
v1 不把远程机器当作执行环境，也不给模型 `git push` 能力。

---

## 1. 对标基线（2026-12 视角）

| 维度 | Codex | Qoder | MiniMax Code | ZCode | Prism 的取舍 |
|---|---|---|---|---|---|
| 主形态 | CLI + IDE 扩展 + 云端任务 | Agentic IDE | 桌面 agent | CLI/桌面 agent harness | **桌面 + Web 内核**，不做 IDE |
| 本地文件代理 | 有 | 有 | 有（公开细节有限） | 有 | 有，工作区工具 + 审批 |
| 云端任务/仓库 | 云端沙箱任务 + GitHub 集成 | 仓库上下文 / Quest 模式 | 任务式工作流（公开细节有限） | 本地为主 | **只做云端仓库镜像**，不做云端沙箱 |
| Shell 执行 | 沙箱 + 审批档位 | 集成终端 | 本机执行（公开细节有限） | 工具审批 | **独立执行器，默认关闭、每次审批** |
| 权限模型 | 审批 / 沙箱模式 | 平台权限 | 产品级权限 | 工具审批 + 只读模式 | 审批 + 只读模式；云端写仍必批 |
| 扩展 | MCP / 技能 | 插件 / 规则 | MCP / 插件（公开细节有限） | MCP / 技能 / 子代理 | MCP / 插件 / 技能（按现有路线） |
| 多工作区 | worktree / 云任务隔离 | 项目/仓库 | 任务隔离 | 会话/工作区 | 项目→工作区（本地/云端同构） |

> 公开材料有限的产品只按同类产品的共性对标，不把二手描述当官方事实。设计目标是**能力边界清晰**，不是逐项复制。

---

## 2. 口径决定（D1–D8，已定）

| # | 决定 | 理由 |
|---|---|---|
| **D1** | 云端仓库 = **本机 clone 的镜像**；v1 不做远程执行、不做云端沙箱 | 与「内核为真相源、本地优先」一致；远程执行需要一整套隔离/计费/审计，超出当前产品阶段 |
| **D2** | clone/fetch/pull 由**执行器的 git 服务**完成，不让模型拼接 `git` 命令 | 复用已有执行器边界；git 操作使用固定 argv + 受限 URL，避免命令注入与任意远端 |
| **D3** | agent 对 clone 的读写仍走 `workspace_*` 工具与审批；**v1 不给模型 `git push` / PR 工具** | push 是外向动作；v1 只允许用户在 UI 显式点击「推送」并二次确认 |
| **D4** | token 只存在内核内存 + 桌面 safeStorage；**模型永远看不到 token**；clone URL 由内核生成，模型不能传 URL | 凭据最小暴露；当前 `git-providers.ts` 已按此实现 |
| **D5** | 执行器**随桌面打包**（Electron `utilityProcess`），默认关闭；开启需用户在设置中显式确认；每次调用审批；per-install 随机 token | 解决「仓库外脚本如何分发」；默认关闭 + 审批是产品安全底线 |
| **D6** | 云端 clone 放在 `AGENT_WORKSPACE/cloud/<provider>/<owner>/<repo>`；删除工作区须无运行中会话并二次确认 | 路径可预测、可清理；与现有 workspace root 策略一致 |
| **D7** | pull 仅在干净工作树执行；冲突**暴露给用户**，不自动 merge；不自动 push | 不替用户做不可逆决定 |
| **D8** | 优先级：先把本地任务闭环做硬（工具/审批/上下文/评测），云端镜像第二；不追云 IDE | 对标产品的护城河在「本地闭环可靠性」，不是功能数量 |

---

## 3. 云端工作区设计

### 3.1 数据模型

`Workspace` 增加来源元数据（存 `store` 的 workspace 表；写路径沿用现有 store 事务）：

```ts
type WorkspaceSource =
  | { kind: "local" }
  | {
      kind: "cloud";
      provider: "github" | "gitlab" | "gitee";
      owner: string;
      repo: string;
      branch: string;
      url: string;        // 由内核根据 provider+owner+repo 生成，不接受模型输入
      clonedAt: number;
      lastPulledAt: number | null;
    };
```

- 只对 `kind: "cloud"` 的工作区启用 git 面板与「拉取/推送」按钮。
- 一个仓库默认对应一个工作区；同一仓库多分支 = 多个工作区（v1 不自动建 worktree）。

### 3.2 生命周期

```
连接账号（token） → 选仓库/分支 → clone（执行器 git 服务，UI 审批）
→ 建 Workspace(root=clone 路径, source=cloud) → 会话绑定该工作区
→ agent 用 workspace_* 读写（写仍审批）
→ 用户点「拉取」：干净树才 pull --ff-only；冲突则列出冲突文件
→ 用户点「推送」：v1 只做「提交 + 推送」显式动作（见 §3.5）
→ 删除工作区：拒绝运行中会话；确认后删 clone + workspace 记录
```

### 3.3 执行器 git 服务（窄接口）

执行器新增 `/git/*` 端点（与 `/run` 同一 Bearer token、同一 root 约束）：

| 端点 | 入参 | 行为 |
|---|---|---|
| `POST /git/clone` | `{url, dir, branch}` | `git clone --branch <branch> --single-branch <url> <dir>`；URL 必须 https 且 host 在白名单；目录必须位于 executor root 下 |
| `POST /git/fetch` | `{dir}` | `git fetch --prune` |
| `POST /git/pull` | `{dir}` | `git pull --ff-only`（非 ff 则返回冲突，不 merge） |
| `GET /git/status?dir=` | — | `git status --porcelain=v1 -b` |
| `GET /git/branches?dir=` | — | 本地/远程分支列表 |
| `GET /git/diff?dir=` | — | `git diff --stat` |

安全细节（必须实现）：

- **固定 argv，不经 shell**：`spawn(git, ["clone", ...], {shell:false})`；URL/dir 只作为 argv，不拼字符串。
- **token 不进 argv**：用 `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_0`/`GIT_CONFIG_VALUE_0` 环境变量注入 `http.extraHeader`；`GIT_TERMINAL_PROMPT=0`。
- **禁用 hooks 与 credential helper**：`-c core.hooksPath=<空目录>`、`-c credential.helper=`；不执行仓库内脚本。
- **URL 白名单**：仅 `https://github.com/`、`https://gitlab.com/`、`https://gitee.com/`；拒绝重定向到其他 host。
- **目录约束**：目标目录 realpath 必须在 executor root 内，且为空目录（clone 前检查）。
- **超时与体积**：clone 超时 10 分钟；仓库体积上限 1 GB（超出报错并清理半成品）。
- **串行锁**：同一工作区目录同时只允许一个 git 操作（执行器内 Map 锁）。

### 3.4 agent 能力边界（v1）

- 不新增 git 工具给模型；模型通过 `workspace_grep/read/edit/write/move/delete` 操作 clone 内文件。
- **push/PR 不属于模型工具**：UI 的「推送」按钮 → 内核发起（带审批事件）→ 执行器执行 `git add -A && git commit -m <message> && git push`？**不**：v1 只允许 `git push` 已存在的提交；提交由用户或明确 UI 动作完成，避免 agent 伪造提交历史。
- v1 的「推送」限定为：`git status` 展示 → 用户填写 commit message → `git add -A` + `git commit` + `git push`（一次性审批）；不自动生成 commit message。
- 分支创建/切换、PR 创建、worktree 隔离 = v2。

### 3.5 安全矩阵

| 风险 | 控制 |
|---|---|
| token 泄露给模型 | token 只在内核内存/桌面 safeStorage；工具参数与事件里不出现 |
| 恶意远端 URL（SSRF） | URL 由内核生成；执行器端 host 白名单 + https |
| 仓库 hooks 执行 | `core.hooksPath` 指向空目录；不运行仓库脚本 |
| 越界写 | clone 目录在 executor root 内；workspace 工具仍走 realpath/符号链接校验 |
| 自动 push / 覆盖远端 | 无自动 push；push 需 UI 二次确认；pull 仅 ff |
| 巨型仓库拖垮磁盘 | 体积上限 1 GB + clone 超时；失败清理半成品 |
| 并发 git 操作 | 每目录串行锁；操作期间工作区标记「同步中」 |

---

## 4. 执行器分发设计

### 4.1 形态

- **桌面端**：执行器代码作为 `resources/executor/` 随包发布；主进程用 `utilityProcess` 启动（复用 Electron 自带 Node，不额外打包 node.exe）。
- **开发/自托管**：保留独立 `node server.mjs` 形态（当前 `F:/Nexus/prism-executor`）。
- **内核无感**：内核仍是 HTTP 客户端（`AGENT_SHELL_EXECUTOR_URL/TOKEN`），不引入进程创建代码。

### 4.2 开关与凭据

- 设置页新增「本机执行器」开关，默认 **关**；开启时展示风险文案（可执行任意命令）并要求确认。
- 开关打开时桌面生成 **per-install 随机 token**（safeStorage 保存），启动执行器并注入内核环境；关闭时停止进程并清空内核配置（需重启内核或热更新配置——v1 用重启）。
- 执行器 `/health` 返回版本与 root；内核启动时校验版本，不匹配只告警不阻断。

### 4.3 命令策略

- 任意命令是**产品能力**（对标 Codex/ZCode 的本机终端），不是隐藏后门；因此：
  - 默认关闭；
  - 每次调用审批（现有 `requiresApproval: true`）；
  - cwd 限定 `PRISM_EXECUTOR_ROOT`；
  - 30s 超时杀进程树、输出截断、剔除 `AGENT_*` 环境；
  - 不提供网络隔离（v1 如实说明；沙箱/容器是 v2 议题）。
- **git 操作走独立 `/git/*` 固定 argv**，即使 shell 关闭也可启用 git 能力（git 服务单独开关）。

### 4.4 打包与卸载

- `desktop/scripts/prebuild.mjs` 拷贝 `executor/` 到 `resources/`；`extraResources` 已覆盖。
- 卸载随 userData/安装目录清理，不写系统服务、不写注册表自启（执行器只在应用运行时存在）。
- 版本：执行器 `package.json` 版本与桌面版本同源；`/health` 暴露版本供内核校验。

---

## 5. 分阶段与验收

### P0（本轮之后第一刀）

1. 执行器 git 服务（clone/fetch/pull/status/branches），固定 argv + 白名单 + 锁 + 超时。
2. 云端工作区数据模型 + clone UI（选仓库/分支 → 进度 → 完成建工作区）。
3. 工作区面板显示 cloud 来源、拉取按钮、冲突列表。
4. 测试：本地 fake git server 或临时 bare repo（不依赖外网）+ executor 单测；内核 workspace source 单测。

**验收**：用本地 bare repo 模拟远端，完成 clone → agent 读写 → pull（干净/冲突两态）→ 删除；无网环境下全绿。

### P1

- 提交/推送 UI（显式审批）；分支切换；diff 面板。
- 执行器随桌面打包 + 设置开关 + token 生成；桌面冒烟。

### P2

- agent `git_commit`/`git_push` 工具（仍审批）；PR 创建（provider API）；worktree 隔离。

### 非目标（明确不做）

- 远程执行/云沙箱、云端多租户、自动 merge、自动 push、把 token 交给模型、IDE 化。

---

## 6. 代码落点（实现时按此拆 PR）

| 层 | 文件 | 变更 |
|---|---|---|
| 内核 | `agent/server/src/git-workspace.ts`（新） | 云端工作区编排（clone/pull/status），调执行器 `/git/*` |
| 内核 | `agent/server/src/store.ts` | workspace 表加 `source` 元数据（迁移兼容旧库） |
| 内核 | `agent/server/src/index.ts` | clone/pull/push 端点 + 审批事件 |
| 执行器 | `executor/git-service.mjs`（新） | 固定 argv git 操作、白名单、锁、超时 |
| 桌面 | `desktop/lib/executor-config.js`（新） | 开关 + per-install token（safeStorage） |
| 桌面 | `desktop/main.js` | utilityProcess 启动/停止执行器、环境注入 |
| Web | `agent/web/src/components/ProjectsView.tsx`、`LibraryView.tsx` | clone 对话框、cloud 工作区标识、拉取/冲突 UI |
| 文档 | 本文件、`ROADMAP.md`、台账 | 口径与验收 |

> 本设计不改变现有「内核不持执行工具」边界：git 能力在执行器，编排在内核，UI 只发请求。

---

## 7. 口径总结（给实现者的硬约束）

1. 云端是镜像，不是远程执行。
2. clone/拉取/推送都由执行器固定 argv 完成，模型不拼 git 命令、不碰 token。
3. v1 无自动 push、无自动 merge、无云端沙箱。
4. 执行器默认关闭、每次审批、随桌面打包、token 走 safeStorage。
5. 先把本地闭环做硬；云端镜像按 P0 → P1 → P2 递进，不追云 IDE。
