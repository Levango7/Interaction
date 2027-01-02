# Prism 并行协作契约 与 接口冻结提案

> **性质**：本文件是**提案（PROPOSAL）**，不是实现。
> 它不描述「已经做了什么」，只描述「**接下来所有线都必须遵守什么**」，
> 目的是让 `agent/` 这条线在**不被任何一方独占**的前提下可以安全并行推进。
>
> **编制**：2026-12-02　**代码基线**：`18cb3cb` + `agent/` 未跟踪工作区
> **状态源**：需求状态仍以 [`docs/demand-ledger.md`](../demand-ledger.md) 为准；执行顺序见 [`ROADMAP.md`](ROADMAP.md)
> **配套**：`docs/prism/ROADMAP.md`（90 天顺序与判据）

---

## §0 为什么现在要写这份东西（触发原因，实测）

| 事实 | 证据 |
|---|---|
| `agent/` **不在版本控制里** | `git status` → `?? agent/` |
| `agent/` 里今天有 **8 个文件被并发改动**（10:08–13:29） | 文件 mtime 对比 |
| 仓库有 **19 个 worktree**，但**没有一个指向 `agent/`** | `git worktree list`——全部在旧产品分支上 |
| 即：并发改动**发生在主工作树**里 | `F:/Nexus/Interaction`（`feat/agent-kernel-v1`） |

**结论**：当前并发形态是「**两个执行体在同一个目录里改同一批未跟踪文件**」。
这**不是** git 冲突（git 看不见它），而是**比 git 冲突更糟的一种状态**：

- 两份成果**无法合并**、无法回退、无法 diff 评审、无法交接；
- 谁先 `git add` 谁就「拥有」了它，另一方在途的修改会被**静默折入或覆盖**；
- 出问题时**无法定位是哪一份**。

> **所以「现在写代码会不会和别的线冲突」的准确答案是**：
> 在 `agent/` 内继续写**不会**触发 git 冲突（它不在 git 里），
> 但会制造**隐形分叉**——这正是当前已经发生的事。
> **解法不是停手，是收口。**

---

## §1 所有权与协作契约（**本节即协作规则，可直接执行**）

### 1.1 单一 owner 原则

| 目录 | owner | 规则 |
|---|---|---|
| `agent/**` | **Prism 内核线（唯一）** | 其他线**不得直接改**。需要改动 → 提 PR 到 `feat/agent-kernel-v1`，由内核线合并 |
| `src/**`、`agent-workbench.html`、`electron/**` | **旧产品线（现有各 feature 分支）** | 内核线**不得直接改**。需要改动 → 提 PR |
| `server/**` | 旧产品线 | 但 PR-014（场景工具包）落地时**双方共同触碰**，见 §4.3 |
| `docs/prism/**` | 内核线 | 其他线可提 PR |
| `docs/agent-board.md` | **各线自取自用**（只追加板面） | 不进内核线的提交范围 |

> **推论**：旧产品线与内核线**不应同时直接编辑同一目录**。
> 若旧产品线要借内核能力，走 §4.3 的**场景工具包**，不要 fork 内核源码。

### 1.2 一次只允许一条线在**同一批文件**上写代码

> **这条规则在 2026-12-02 修订过一次**：初版写的是「`agent/` 一次只允许一条线写代码」，
> 那是**过严**的——`agent/` 有 12 个 server 文件 + 29 个 web 文件，两条线完全可以按目录分工。
> 真正的风险不是「同目录」，是「**同一文件**被两个人同时改」以及「改动看不见」。
> 后者已经由入版本控制解决（`git status` 现在能看见一切），前者由下面的规则管。

| 规则 | 内容 |
|---|---|
| **按文件分工** | `agent/server/**` 与 `agent/web/**` 可以由两条线同时推进；**同一文件**同一时刻只能有一方在改 |
| **文件级认领** | 动手前在 `docs/agent-board.md` 追加一条，列出**具体文件路径**（不是目录） |
| **换线交接** | 上一条路径行必须先翻 `RELEASED`（追加一条释放记录，**不改写他人条目**），再由下一条线认领 |
| **交叉改动** | 需要改他人已认领的文件 → 走 PR，不直改 |
| **新增文件** | 同名文件撞车概率低，但**仍需认领**（本仓已有 `src/core-i18n.js` 等高共写面先例） |

> **落地建议**：内核线认领 `agent/server/**` + `agent/web/src/lib/**`（数据契约层），
> UI 线认领 `agent/web/src/components/**` + `agent/web/src/styles.css`。
> 两侧只经 `web/src/lib/api.ts` 与 `web/src/lib/types.ts` 这两个文件交换契约——
> 这两个文件因此**必须**由内核线持有。

### 1.3 并发写的准入门槛（**先决条件，不可绕过**）

> **开工前必须完成的 3 件事**（预计 30 分钟，其中 10 分钟是别人做不了的——需要拍板）：

| # | 动作 | 为什么是前置 | 谁做 |
|---|---|---|---|
| **G1** | **D1/D2/D3 拍板**（主路线 / 旧产品处置 / 90 天验收目标） | 不知道写什么就写 = 第二次「蒙昧」 | **只有用户能做** |
| **G2** | **`agent/` 入 git 并打基线 commit** | 把隐形并发变成可见并发；此后冲突由 git 兜底 | 内核线 |
| **G3** | **本文件（契约）被认可** | 其他线才有对接依据 | 内核线提出，用户确认 |

**G1 未完成前**：可以继续**只读调研、文档、契约、评测集**，
**不写新的功能代码**（`agent/server/src`、`agent/web/src`）。

> **G1 状态（2026-12-06 拍板通过）**：用户原话「B 组按建议拍，把 §1.3 升为通过」，把 D1/D2/D3 一次拍定——
> **D1 = 甲（内核深挖）**、**D2 = 收编（非冻结）**、**D3 = 非技术用户 10 分钟内装好／改一次自己的文件／看见这次花多少钱**。
> 完整理由、依据与撤销条件见 [`DECISIONS-toC-G1.md`](DECISIONS-toC-G1.md) §四；登记 `DL-O46`。
> **本节上方「G1 未完成前」的禁令条文保留作历史追溯，但其触发条件自 2026-12-06 起不再成立**：
> `agent/server/src`／`agent/web/src` 的新功能代码按 §5「G1 通过后第一个动作」执行（仍需 §1.2 文件级认领与 R10 回执）。
> **核验结果（2026-12-06 05:57）**：用户「D1 准，就按甲来，D2 也按收编」⇒ D1/D2 理由核验通过，撤销口关闭，本状态为终态；后续改判须作为新产品决策重新拍板登记。

### 1.4 允许「零冲突并行」的工作（不需等 G1）

以下工作**只新增文件、不改现有文件**，与任何线都不冲突，可以在拍板前立即做：

- 评测集与基线跑分（`agent/eval/**`）
- 契约提案文档（`docs/prism/**`）
- 竞品/信创调研文档
- 旧产品线的任何改动（它在别的目录，git 有保护）

**2026-12-03 明文豁免（reviewer 建议，随 PR-001 收尾批）**：**方向无关的护栏性改动**可以在 G1 前落
`agent/server/src` / `agent/web/src`，条件是同时满足三条：① 不改任何对外行为（端点、返回字段、工具语义不变）；
② 不新增能力与依赖；③ 在 `docs/demand-ledger.md` 与 `docs/agent-board.md` 留有认领与回执。
已按此豁免的唯一改动：`agent/server/src/config.ts` 的版本来源单一化（读 `package.json`，含降级链与单测）
—— 它是发布溯源护栏，不消耗 D1/D2/D3 的任何方向前置。除此之外 §1.3 的禁令不变。

---

## §2 HTTP / SSE 接口冻结提案

> **本节照抄当前实现**（`agent/server/src/index.ts`、`agent/README.md`），**不是新设计**。
> 目的是让它成为**可被其他线对接的稳定契约**。

### 2.1 通用约定

- 传输：`http://127.0.0.1:18787`（loopback 默认）
- 统一信封：成功 `{ ok: true, data }`；失败 `{ ok: false, error: { code, message } }`
- 鉴权：`/api/health` 免鉴权，其余 `/api/*` 一律要求 Bearer。loopback 未显式设置 `AGENT_AUTH_TOKEN` 时**首次启动自动生成并持久化随机 token**（`.agent-token`，0600；`AGENT_AUTH_TOKEN_FILE` 可覆盖），显式 `AGENT_AUTH_TOKEN` 优先且不读写文件；非 loopback 仍强制要求显式 token
- 防护：Host allowlist（DNS rebinding）、非 GET/HEAD 的 Origin 校验、body 上限 1 MB

### 2.2 端点表（**冻结清单**）

| Method | Path | 用途 |
|---|---|---|
| GET | `/api/health` | 内核/模型/工作区状态（**不含任何密钥**） |
| GET | `/api/projects` | 项目 + 嵌套工作区 + 默认项 |
| POST | `/api/projects` | `{ name, workspaceRoot? }` 建项目与默认工作区 |
| POST | `/api/projects/:id/workspaces` | `{ name, root, isDefault? }` |
| POST | `/api/projects/:id/workspaces/cloud` | `{ provider, owner, repo, branch }` 通过执行器 `/git/clone` 镜像云端仓库并登记云端工作区（`workspace.source=cloud`，clone 目录 `cloud/<provider>/<owner>/<repo>`）；201 `{workspace}`；未连接 provider 409 `git_provider_not_connected`、执行器未配置 503 `git_executor_unavailable`、重复工作区 409 `cloud_workspace_exists`、非法参数 400 `invalid_git_provider`/`invalid_repo`/`invalid_branch`；落审计 `workspace.cloud_cloned` |
| GET | `/api/tasks?projectId=&workspaceId=` | 任务列表 |
| POST | `/api/tasks` | `{ projectId, workspaceId, title, scheduleAt?, sessionId? }`（`sessionId` 必须指向已存在会话，否则 400） |
| PATCH | `/api/tasks/:id` | 改 title / status / scheduleAt / sessionId（传 `null` 解除关联，不存在的 sessionId 返回 400） |
| DELETE | `/api/tasks/:id` | 删任务 |
| GET | `/api/workspaces/:id/files?path=.` | **只读**文件列表 |
| GET | `/api/workspaces/:id/file?path=` | **只读**单个工作区文件预览；路径非法或越出工作区 400 `bad_path` |
| GET | `/api/workspaces/:id/cloud/status` | 云端工作区 git 状态（`branch`/`upstream`/`ahead`/`behind`/`clean`/`entries`/`raw`）；非云端工作区 400 `workspace_not_cloud`、不存在 404 `workspace_not_found` |
| POST | `/api/workspaces/:id/cloud/pull` | 云端工作区 `git pull --ff-only`（经执行器）；成功更新 `source.lastPulledAt` 并返回 `{workspace, status}`，落审计 `workspace.cloud_pulled`；非快进 409 `git_pull_not_fast_forward`、脏工作树 409 `git_pull_dirty_worktree`（`error.details.status` 带分叉状态），落审计 `workspace.cloud_pull_conflict` |
| GET | `/api/workspaces/:id/cloud/diff` | 云端工作区未提交改动摘要（经执行器 `git diff --stat`）→ `{workspace, diff:{stat}}`；非云端工作区 400 `workspace_not_cloud`、不存在 404 `workspace_not_found` |
| POST | `/api/workspaces/:id/cloud/push` | 显式提交并推送：body `{message, confirm:true}`（`confirm` 非 true 400 `confirmation_required`；`message` 必填 ≤2000 否则 400 `invalid_commit_message`）；经执行器 `git add -A` + `git commit -m <message>`（无改动则跳过 commit，`committed:false`）+ `git push`；返回 `{workspace, status, committed}`；远端拒绝 409 `git_push_rejected`（`error.details.status` 带 ahead/behind）、其他 502 `git_push_failed`；落审计 `workspace.cloud_pushed` / `workspace.cloud_push_rejected`；非云端 400、不存在 404 |
| GET | `/api/workspaces/:id/cloud/branches` | 云端工作区分支列表（经执行器 `git for-each-ref`）→ `{workspace, branches:{local,remote}}`；非云端 400 `workspace_not_cloud`、不存在 404 `workspace_not_found` |
| POST | `/api/workspaces/:id/cloud/checkout` | 切换本地分支：body `{branch}`；分支名非法 400 `invalid_branch`；工作树脏 409 `git_checkout_dirty`（`error.details.status` 带状态）、分支不存在 404 `git_branch_not_found`；成功更新 `source.branch` 并返回 `{workspace, status}`，落审计 `workspace.cloud_branch_switched` |
| DELETE | `/api/workspaces/:id?confirm=true` | 删除云端工作区：`confirm=true` 必填否则 400 `confirmation_required`；仅云端工作区（本地 400 `workspace_not_cloud`）；默认工作区 409 `workspace_delete_default`；存在 running/waiting_approval 会话 409 `workspace_busy`；校验 clone 目录与 source 期望路径一致后删除本机 clone 目录 + workspace 记录（历史会话/任务记录保留）；返回 `{deleted:true, workspaceId}`；落审计 `workspace.cloud_deleted` |
| GET | `/api/sessions` | 会话列表 |
| POST | `/api/sessions` | `{ workspaceId? }` |
| GET | `/api/sessions/:id` | 消息 / 计划 / 审批 / lastSeq / activeRunId / activeRunPermissionMode / resumable（无活动 run 且存在未完成 checkpoint 时给出 `{ status, goal, lastError, mode, updatedAt }`，否则 null） |
| GET | `/api/sessions/:id/context?limit=` | 上下文装配快照（token 估算 / 预算 / 窗口内条数 / 最近一次模型 usage；有滚动摘要时带 `summary`） |
| GET | `/api/sessions/:id/changes?limit=` | 会话的工作区变更账本（写工具成功时记录，最新在前；含 `beforeText`/`afterText`、move 的 `fromPath`、delete 的 `trashedTo`、`revertedAt`）；limit 缺省 100 / 上限 500 |
| POST | `/api/sessions/:id/changes/:changeId/revert` | 撤销一条已记录的工作区变更：恢复原文本 / 移回原位 / 从回收站移回；冲突（文件已被再改、原位已存在）409 `conflict`，已撤销 409 `already_reverted`，不可撤销（`.trash` 内永久删除或非文本快照）409 `not_revertable`，运行中会话 409 `busy`；落审计 `workspace.change_reverted` |
| PATCH | `/api/sessions/:id` | `{ title?, permissionMode?, archived? }` 重命名 / 切换会话审批策略（`permissionMode` 为 `ask`·`read-only`·`plan`·`acceptEdits`）/ 归档或取消归档（`archived` 仅隐藏会话不删消息；运行中归档返回 409 `busy`） |
| DELETE | `/api/sessions/:id` | 删空闲会话（运行中返回 409） |
| POST | `/api/sessions/:id/messages` | 起一个 run：`{ content?, parts?, model?, reasoningEffort?, contextLimit?, permissionMode?, mode? }`；`parts` 为 `text` / `image_url`（`image_url.url` 可为 data URL、公网 URL 或工作区相对路径），有 `parts` 时 `content` 可为空 |
| POST | `/api/sessions/:id/resume` | 从最新 checkpoint 显式续跑（不追加用户消息）：`{ model?, reasoningEffort?, contextLimit?, permissionMode?, mode? }`，缺省沿用 checkpoint 记录的 mode/审批策略/推理档位；无 checkpoint 409 `not_resumable`，有活动 run 409 `busy`，熔断开路 503 `circuit_open` |
| GET | `/api/sessions/:id/events?after=N` | **SSE**，按 seq 回放 |
| POST | `/api/approvals/:id` | `{ decision: "approve"\|"reject", reason? }` |
| POST | `/api/runs/:id/cancel` | 中断 run |
| GET | `/api/tools` | 工具元数据（含 `requiresApproval` / `readOnly` / `source` 与四档模式派生事实） |
| GET | `/api/mcp/servers` | MCP 服务器列表：env `AGENT_MCP_SERVERS` 只读展示（`source:"env"`，缺省名 `env-N`）+ 持久化配置（`source:"store"`）；带运行状态 `{connected,tools,error?}` 与 `tokenSet`（token 不回显） |
| POST | `/api/mcp/servers` | 新增持久化 MCP 服务器 `{ name, transport:"stdio"\|"http", command?, args?, url?, token?, timeoutMs?, enabled? }` 并立即连接；201 返回 `{server}`；400 `invalid_mcp_server`、409 `mcp_server_exists` |
| PATCH | `/api/mcp/servers/:name` | 修改持久化服务器（省略 `token` 保持原值、`""`/`null` 清空；`enabled` 启停即连/断）；env 服务器 409 `mcp_server_readonly` |
| DELETE | `/api/mcp/servers/:name` | 删除持久化服务器并注销其工具；env 服务器 409 `mcp_server_readonly`；不存在 404 `mcp_server_not_found` |
| POST | `/api/mcp/servers/:name/reconnect` | 重连并重新发现工具（env 或持久化服务器；已停用的持久化服务器 409 `mcp_server_disabled`） |
| GET | `/api/export` | 用户数据备份快照：`schemaVersion` / `exportedAt` / projects / workspaces / sessions / messages / tasks / memories / notes / schedules / skills / workingStates / usage / truncated；**不含**密钥、令牌、宿主凭据、审批记录与事件流；messages 2 万、memories/notes 5 千有界截断并标记；导出写审计 `export.created` |
| GET | `/api/audit?limit=` | 内核级审计事件（挂在保留会话 `__audit__` 下，倒序取最新；limit 缺省 100 / 上限 500） |
| GET | `/api/memories?limit=` | 跨作用域长期记忆列表（管理面板用；按更新时间倒序，limit 缺省 100 / 上限 500） |
| DELETE | `/api/memories/:id` | 删除一条记忆并写审计（不存在 404 `not_found`） |
| GET | `/api/notes?limit=` | 知识库笔记列表（按更新时间倒序，limit 缺省 100 / 上限 500） |
| DELETE | `/api/notes/:id` | 删除一条笔记并写审计（不存在 404 `not_found`） |
| GET | `/api/usage/summary` | 跨会话累计真实模型用量 |
| GET | `/api/git/status` | 当前 Git 托管接入状态 |
| POST | `/api/git/connect` | `{ provider, token }` 连接 GitHub / GitLab / Gitee（凭据只由宿主保存，不落会话库） |
| POST | `/api/git/disconnect` | `{ provider }` 断开托管接入 |
| GET | `/api/git/repos?provider=` | 列出已连接托管账号下的仓库 |
| GET | `/api/tool-stats?sessionId=` | 工具调用统计 |
| GET | `/api/failure-modes?sessionId=` | 失败模式汇总 |
| GET | `/api/failure-mode-clusters?sessionId=` | 失败模式聚类 |
| GET | `/api/skill-drafts?status=` | 技能草稿列表（默认待审） |
| POST | `/api/skill-drafts/propose` | `{ sessionId }` 从会话提议技能草稿 |
| POST | `/api/skill-drafts/propose-clusters` | `{ sessionId }` 从失败模式聚类提议技能草稿 |
| POST | `/api/skill-drafts/:name/approve` | 批准草稿并落入技能库 |
| POST | `/api/skill-drafts/:name/reject` | 拒绝草稿 |
| DELETE | `/api/skill-drafts/:name` | 删除草稿 |
| GET | `/api/schedules` | 定时任务列表 |
| POST | `/api/schedules` | `{ sessionId, cron, goal, enabled? }` 新建定时任务 |
| PATCH | `/api/schedules/:id` | 改 `cron` / `enabled` / `goal` |
| DELETE | `/api/schedules/:id` | 删除定时任务 |

#### 2.2.1 错误码闭合清单（HTTP 信封 `error.code`）

| code | HTTP | 触发 |
|---|---|---|
| `bad_request` | 400 | 通用参数/引用校验失败 |
| `bad_path` | 400 | 工作区文件预览/列表的路径非法或越出工作区 |
| `invalid_json` / `invalid_body` | 400 | 请求体不是合法 JSON / 不是对象 |
| `invalid_permission_mode` | 400 | `permissionMode` 不在四档集合内 |
| `invalid_mode` | 400 | `mode` 不在 `code`/`work`/`design` 内 |
| `unknown_model` / `invalid_reasoning` | 400 | 模型名或推理强度非法 |
| `empty_title` / `empty_message` / `empty_goal` | 400 | 必填文本为空 |
| `bad_cron` / `bad_parts` | 400 | cron 表达式非法 / 多模态 parts 形状非法 |
| `unsupported_image_type` / `image_path_outside_workspace` | 400 | 图片类型不支持 / 图片路径越出工作区 |
| `unauthorized` | 401 | 缺少或错误的 Bearer token |
| `host_not_allowed` / `origin_not_allowed` | 403 | Host allowlist / Origin 校验失败 |
| `workspace_root_not_allowed` | 403 | 工作区根越出 `AGENT_WORKSPACE` 且策略拒绝 |
| `not_found` | 404 | 会话/任务/审批/草稿/路由不存在 |
| `mcp_server_not_found` | 404 | MCP 服务器（持久化配置）不存在 |
| `invalid_mcp_server` | 400 | MCP 服务器配置非法（name/transport/command/args/url/token/timeoutMs/enabled） |
| `mcp_server_exists` | 409 | MCP 服务器名称已存在（含 env 派生名） |
| `mcp_server_readonly` | 409 | 试图修改/删除 env `AGENT_MCP_SERVERS` 配置的只读服务器 |
| `mcp_server_disabled` | 409 | 对已停用的持久化 MCP 服务器请求重连 |
| `busy` | 409 | 会话已有活动 run / 删除运行中的会话 / 运行中撤销变更 |
| `conflict` / `already_reverted` / `not_revertable` | 409 | 撤销工作区变更失败：文件已被再改或原位已存在 / 已撤销过 / 该变更不可撤销（`.trash` 内永久删除、非文本快照等） |
| `already_resolved` / `stale_approval` | 409 | 审批已被处理 / 审批不属于当前活动 run |
| `not_resumable` | 409 | `POST /resume` 时该会话没有未完成的 checkpoint |
| `time_budget` / `cost_budget` | 409 | 超过单次 run 墙钟或成本预算 |
| `verification_failed` / `tool_failure_loop` | 409 | 完成前核验失败 / 工具连续失败熔断 |
| `body_too_large` | 413 | 请求体超过 1 MB |
| `message_too_long` / `parts_text_too_large` | 413 | 消息或文本 parts 超长 |
| `too_many_parts` / `too_many_images` / `image_too_large` | 413 | parts/图片数量或体积超限 |
| `context_budget_exceeded` | 413 | 固定的系统提示 + 工具 schema 已占满预算，裁剪消息后仍无法装配下模型请求 |
| `unsupported_media_type` | 415 | 非 `application/json` 请求体 |
| `rate_limited` | 429 | 同一客户端地址超过 `/api/*` 限流窗口配额（响应带 `Retry-After` 秒数） |
| `internal_error` / `step_limit` | 500 | 未处理异常 / run 步数耗尽 |
| `empty_model_response` | 502 | 模型连续返回空回复 |
| `git_provider_error` | 502 | 代码托管服务请求失败 |
| `git_connect_failed` | 400 | 托管账号连接失败（token/provider 校验不通） |
| `circuit_open` | 503 | 熔断器打开 |

> 工具结果内的 `error`（如 `approval_rejected`、`tool_not_available_in_mode`）走工具结果 JSON，
> 不经过本 HTTP 信封；HTTP 层未知路由统一返回 `404 not_found`。

### 2.3 SSE 事件类型（**冻结清单**）

`session.updated` · `message.created` · `message.delta` · `message.completed` ·
`tool.started` · `tool.completed` · `approval.requested` · `approval.resolved` ·
`plan.updated` · `run.started` · `run.completed` · `run.failed` · `run.cancelled`

**契约保证**：
- `seq` 在单会话内**单调递增**；`after=N` 补发 ≤2000 条 backlog；15 s 心跳；前端按 seq 续传。
- 事件**先落 SQLite 再推送**（`message.delta` 除外，它不落盘）。

### 2.4 已实现的新增（2026-12-02 落地）

> 下列条目已从「提案」升为「已冻结」——实现随 `agent/server/**` 的改动一并落地，
> 旧宿主可立即对接；旧端点与旧事件**全部保持不变**（向后兼容）。

| 新增 | 用途 | 兼容性 |
|---|---|---|
| `GET /api/sessions/:id/context` | 上下文占用快照：token 估算 / 预算 / 窗口内条数 / 最近一次模型 usage | 新增端点，既有端点零改动 |
| `GET /api/sessions/:id/changes` · `POST /api/sessions/:id/changes/:changeId/revert` | **工作区变更账本与撤销（DIFF-1）**：写类工具（write/edit/move/delete）成功时落一条变更记录（before/after 全文快照只对 ≤200 KB 文本文件；move 记 `fromPath`，delete 记 `trashedTo`）；撤销做冲突检查（当前文件内容必须仍等于记录的 `afterText`）后恢复原状并落审计 `workspace.change_reverted`；运行中不可撤销 | 新增端点；不改写工具与审批语义；`workspace.changed` 事件供 UI 实时更新 |
| `GET /api/audit?limit=` | 内核级审计（外部工作区根），倒序取最新 | 新增端点；审计事件挂在保留 session id `__audit__` 下，不混进任何会话流 |
| MCP 服务器管理（MCP-2） | `GET/POST /api/mcp/servers`、`PATCH/DELETE /api/mcp/servers/:name`、`POST /api/mcp/servers/:name/reconnect`：持久化配置存 SQLite `mcp_servers` 表，与 env `AGENT_MCP_SERVERS` 合并生效（env 只读，缺省名 `env-N`）；新增/修改/启停/删除/重连立即热生效（内核按服务器名跟踪 client 与其工具，移除即注销工具）；API 不回显 token，只返回 `tokenSet`（省略 token 保持、`""` 清空）；落审计 `mcp.server_added`/`mcp.server_updated`/`mcp.server_removed`/`mcp.server_reconnected` | 新增端点/表/错误码；旧 env 配置语义不变 |
| 事件 `usage.updated` | 主循环模型回报 usage 后立即下发；**模型没报就不发**（不给假数）；子代理模型 usage 以父 run id 记入 `usage_records` 并累计进父 run `costBudget`；验证器模型 usage 同样落 `usage_records`（`message_id = verifier:<uuid>`）并累计进本 run `costBudget`；上下文滚动摘要模型 usage 落 `usage_records`（`message_id = context-summary:<uuid>`）、累计进本 run `costBudget`（超预算中止主 run）；子代理、验证器与摘要 side-call 都不单发 `usage.updated`（有成本时改发 `usage.side`） | 客户端必须容忍未知事件（现有 `useAgent.ts` 已是忽略式处理） |
| 事件 `usage.side` | side-call 模型（子代理 / 验证器 / 上下文滚动摘要）回报 usage、且配置了单价时下发：`{ usage: { model, source, inputTokens?, outputTokens?, cost } }`（`source` 为 `subagent` / `verifier` / `context-summary`）；用于前端把 side-call 成本累计进本次 run 花费；不覆盖 `usage.updated` 的主循环快照语义 | 新增事件；旧客户端按兼容性规则忽略未知事件；`useAgent.ts` 已同时累计 `usage.updated` 与 `usage.side` 的 `cost.total` |
| 事件 `audit.log` | 审计条目 | 同上 |
| 事件 `workspace.changed` | 写类工具成功并记入变更账本后广播 `{ change }`（含 before/after 文本、`fromPath`/`trashedTo`、`revertedAt:null`） | 新增事件；客户端按「未知事件忽略」处理 |
| 工具 `state_update` | 写入会话级 working state：goal / decisions / files / commands / dead_ends / next_steps；每轮以 `<working_state>` 注入 system，跨 run 持久；写工具成功后自动登记文件 | 新增只读工具；不碰工作区，不需要审批 |
| 计划步骤证据（STEP-1） | `PlanStep` 增 `evidence?: [{toolCallId,tool,detail?}]` 与 `evidenceMissing?: boolean`；`complete_step` / `plan_set` 接受可选 `evidence`（成功 `tool_call_id` 数组，内核按本会话 `tool_call_outcomes` 校验，未知/失败 id 拒绝）；未显式给出时内核自动把本 run 最近成功工具调用（≤4；簿记工具 plan_set/complete_step/state_update 除外）绑定到新 done 步骤，无任何成功调用则 `evidenceMissing:true` | 新增可选字段/参数，旧调用语义不变 |
| 计划步骤完成条件（STEP-2） | `PlanStep` 增 `doneWhen?: string`（≤240，具体可观察验收条件）；`plan_set` / `complete_step` 接受并保留（重发同 id 未写时沿用旧值；complete_step 可覆盖、空串清空）；确定性核验带 `step_conditions: {totalDone, withDoneWhen, missing}`，无独立验证器且 done 缺 doneWhen 时 run 记 `unverified`；`AGENT_REQUIRE_STEP_DONEWHEN=1` 时核验失败；验证器证据集含每步 doneWhen/doneWhen_missing 与 step_conditions | 新增可选字段/参数，旧调用语义不变 |
| 事件 `verification.completed` | 完成审计：`source` 为 `deterministic` 或 `model`，带 `passed` / `reason`；确定性条目带 `step_evidence: {totalDone, withEvidence, missing:[{stepId,title}]}` 与 `step_conditions: {totalDone, withDoneWhen, missing}`；**无独立验证器且 done 步骤缺工具证据或缺 doneWhen 时 run 记 `unverified`（不冒称 `deterministic`）**；模型验证器还带 `independent`（是否与生成模型不同）与每步 evidence/doneWhen/step_evidence/step_conditions；不可用时 `checked:false`（咨询性跳过，不阻塞收尾）；**验证器与 run 模型同名时不调用，`independent:false, checked:false`，run 记 `unverified` 而不是 `passed`**；验证器证据中的 `final_answer` 标记 `untrusted_data` | 新增事件/字段；客户端按「未知事件忽略」处理 |
| 环境变量 `AGENT_VERIFIER_MODEL` | 启用**独立验证器**并指定模型名（另一模型、最小证据集、无工具）；缺省关闭，只跑确定性核验 | 缺省即旧行为 |
| 环境变量 `AGENT_MAX_RUN_MS` | 单次 run 墙钟预算（毫秒，缺省 30 分钟）；超时以 `409 time_budget` 收口 | 缺省即旧行为 |
| 环境变量 `AGENT_RUN_CODE` | `1` 启用 `run_code`：QuickJS WASM 只读沙盒里用 JS 编排 read/list/grep，带子调用/时间/内存/输出上限 | 缺省关闭（12 题基准显示小任务无 token 收益；大输出/聚合场景再开） |
| 环境变量 `AGENT_HOOKS` | JSON 数组配置**生命周期钩子**：`{event:"tool.before"|"tool.after"|"run.completed"|"run.failed", match?: 工具名或"*", command, timeoutMs?}`；`tool.before` 在审批卡创建前运行，非 0 退出/超时/无法执行 → 拒绝该次工具调用（`hook_denied`，stderr 首行作 reason，落 audit `hook.tool_denied`）；其余事件为不阻塞通知（stdin JSON + `PRISM_HOOK_EVENT` 环境变量）；非法配置启动即报错 | 命令经系统 shell 以内核进程权限运行（只配置可信命令）；`/api/health` 增 `hooks: {enabled,count}`；缺省无钩子 |
| 环境变量 `AGENT_REQUIRE_STEP_EVIDENCE` | `1` 启用严格步骤证据核验：任何 done 步骤缺有效工具证据 → 确定性核验失败 | 缺省关闭；关闭时缺证据的 done 只标 `evidenceMissing` 并在无独立验证器时记 `unverified` |
| 环境变量 `AGENT_REQUIRE_STEP_DONEWHEN` | `1` 启用严格完成条件核验：任何 done 步骤缺 `doneWhen` → 确定性核验失败 | 缺省关闭；关闭时缺 doneWhen 的 done 在无独立验证器时记 `unverified` |
| 环境变量 `AGENT_MODEL_MIN_INTERVAL_MS` | 两次模型请求之间的最小间隔（毫秒，缺省 0）；免费/限流端点用 | 缺省即旧行为 |
| 环境变量 `AGENT_MODELS` | JSON 数组注册额外 OpenAI 兼容模型（`name`/`baseUrl`/`apiKey` 或 `apiKeyEnv`/可选 `temperature`·`timeoutMs`·`minIntervalMs`）；注册后 `health.models` 列出且 Composer/任务页可按消息选 `model` | 仅内存持有 Key；非法 JSON/重复名/保留名/非法地址或空 Key 启动失败；注册顺序在主模型之后、`prism-demo` 之前 |
| 环境变量 `AGENT_AUTO_RESUME` | `1` 启用控制面自动续跑：run 因**瞬态错误**失败、且没有已落盘的写变更时，按 checkpoint 自动续跑 | 缺省关闭；用户主动发消息会取消待执行的续跑 |
| 环境变量 `AGENT_AUTO_RESUME_MAX` / `AGENT_AUTO_RESUME_DELAY_MS` | 每个失败链最多续跑次数（缺省 1）/ 延迟毫秒（缺省 2000） | 用尽后保持 `failed` |
| `run.started` 载荷 `autoResumed: true` | 该 run 由控制面自动续跑启动（不是用户消息触发） | 旧客户端可忽略未知字段 |
| `run.started` 载荷 `resumed: true` | 该 run 由用户显式「继续运行」从 checkpoint 启动（不追加用户消息） | 同上 |
| `run.failed` 载荷 `autoResume` | 已调度续跑时带 `{ attempt, delayMs }`；未调度则无此字段 | 同上 |
| 环境变量 `AGENT_CONTEXT_TOKEN_BUDGET` | 上下文 token 预算（缺省 12000） | 缺省即旧行为的安全版 |
| 环境变量 `AGENT_MAX_TOOL_RESULT_CHARS` | 工具结果送给模型时的字符上限（缺省 40000） | **只裁送给模型的那一份，库里原文不动** |
| 环境变量 `AGENT_ALLOW_EXTERNAL_WORKSPACE` | `1` 放行工作区根越出 `AGENT_WORKSPACE` 的全部场景 | 缺省：loopback 放行+审计；非 loopback 拒绝 |
| 环境变量 `AGENT_RATE_LIMIT_MAX` / `AGENT_RATE_LIMIT_WINDOW_MS` | 每个客户端地址的 `/api/*` 固定窗口限流（缺省 1200 次 / 60000 ms；`MAX=0` 关闭） | 超限返回 `429 rate_limited` + `Retry-After`；只按对端地址，不信任转发头 |

> **兼容性规则（写给所有宿主线）**：客户端**必须**忽略未知事件类型，
> **不得**假设事件集合已穷举。这是当前 `useAgent.ts` 的既有行为，务必保持。
> `usage.updated` / `audit.log` 就是靠这条规则做到「加事件不破坏旧宿主」的。

### 2.5 行为变更（**不是纯新增，宿主需知道**）

| 行为 | 变化 |
|---|---|
| `POST /api/projects` / `POST /api/projects/:id/workspaces` | 根路径越出 `AGENT_WORKSPACE` 时：**非 loopback 绑定下返回 403 `workspace_root_not_allowed`**；loopback 下放行但响应多一个 `external: true` 且落审计 |
| 上下文装配 | 由「按条数截断」改为「条数上限 **且** token 预算」，按**块**裁剪（assistant 带 tool_calls 与其 tool 回执同进同出）；工具定义、压缩索引、状态栏与 pendingVerification 都计入预算；超预算时由当前 run 模型把被裁旧历史滚动摘要为会话级 `context_summaries`（失败回退压缩索引），摘要与未覆盖部分的索引共同注入；最新块超限时裁剪发给模型的副本（系统提示+工具定义本身放不下则报 `context_budget_exceeded`）；`GET /api/sessions/:id/context` 可查实际装配结果 |
| 图片 data URL | 直接传入的 data URL 与本地图片转出的 data URL 都受 5MB 原始字节（约 7MB 字符）硬顶；旧库中超限的图在装配时换成文本占位，不会撑爆请求 |
| 工具结果 | 超长时**只裁送给模型的那一份**，裁的是 JSON 里最长的字符串字段，裁完仍是合法 JSON 并带 `__truncated` 标注；**库里存的原文不变** |
| 模型请求重试 | HTTP 408/429/5xx 与网络瞬断自动退避重试（缺省 2s/5s/10s，尊重 `Retry-After`，最多 3 次）；400/401/403 不重试 |
| 空回答 | 模型返回空 `content` 且无 tool_calls 时先注入 `<empty_reply>` 纠正（最多 2 次）；仍空以 `502 empty_model_response` 收口，**不再当成完成** |

---

## §3 工具契约 v2 提案（**只定形状，不实现**）

> 目的：让旧产品 29 个工具与未来 MCP/插件工具**用同一套规则**进入内核，
> 避免重演「29 个工具平铺在一个文件」（`src/ai-tools.js` 209 KB / 3463 行）的旧病。

### 3.1 `ToolDefinition` 目标形状

```ts
interface ToolDefinition {
  name: string;                    // 全局唯一，kebab-case
  description: string;             // 给模型看，≤ 2 句
  parameters: JSONSchema;          // 必须是 object schema
  requiresApproval: boolean;       // 写/破坏性 → true
  readOnly: boolean;               // 只读 → 可并行
  parallelSafe: boolean;           // 无副作用 → 允许并行派发
  maxResultBytes: number;          // 结果体积上限，超出即截断并标注
  source: "builtin" | "scene-pack" | "mcp" | "plugin";
  parse(args: unknown): Record<string, unknown>;
  invoke(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}
```

### 3.2 四条硬规则

1. **审批必须落在内核**：任何 `requiresApproval: true` 的工具，**不得**由宿主自行决定放行。
   审批绑定 `(session, run, assistantMessageId, toolCallId)` + 参数规范化哈希 + 单次消费——
   **现有实现已满足，不改**。
2. **`readOnly` 与 `requiresApproval` 解耦**：只读模式按 `readOnly` 判定，并且
   **从模型可见工具表中移除**写工具（2026-12-15 已落地）；硬发仍由执行闸门二次拒绝。
3. **结果必须带出处与截断标注**：`{ ok, data, truncated?, bytes, source }`；
   截断时**必须**显式标注，不得静默丢内容。
4. **错误必须结构化**：`{ error: <code>, ... }`，错误码闭合且可枚举；模型能据此自愈。

### 3.3 工具注册表分组

```
builtin      内核自带（workspace_*、plan_*、shell_*、grep、edit…）
scene-pack   宿主场景工具包（旧产品 16 个场景域工具，经统一契约暴露）
mcp          MCP server 动态注册
plugin       插件注册
```

`GET /api/tools` 返回时带 `source` 字段，便于宿主按来源区分渲染。

### 3.4 agent mode 工具面（2026-12-14）

同一个内核按 `mode` 裁剪**模型可见工具表**；`GET /api/tools` 仍返回完整注册表。

| mode | 额外隐藏的内置工具 | 保留的能力 |
|---|---|---|
| `code` | `remember` `recall` `forget` `note_add` `note_search` | git worktree、shell、run_code、子代理、联网 |
| `work` | `git_worktree_add` `git_worktree_list` `git_worktree_remove` | 记忆、笔记、子代理、run_code、shell、联网 |
| `design` | 上述 git / 记忆 / 子代理 + `shell_run` `run_code` | 工作区读写、plan、state、笔记、联网 |

规则：

1. 模型工具表、系统提示 `<tools>` 块、工具执行闸门三处使用同一过滤结果；
   `permissionMode` 的只读过滤继续叠加（`plan` / `read-only` 下只剩只读工具）。
2. 模型硬发被裁剪的工具时返回 `{ error: "tool_not_available_in_mode", tool, mode, hint }`，
   **不创建审批、不产生副作用**，并写审计 `agent_mode.tool_blocked`。
3. 外部 / MCP / scene-pack / plugin 工具按名字默认可见（排除集只点名内置工具），
   避免宿主新挂的能力被静默隐藏；MCP 与内置同名时拒绝注册，内置优先。
4. 子代理继承父 run 的 mode 工具面，且**始终只读**：写工具、shell、MCP 与任何
   `requiresApproval` 工具都不下发；`spawn_agent.tools` 只能收窄、不能扩面。
   写操作必须回到父 run 逐次审批。

---

## §4 边界与不做的事

### 4.1 本阶段**明确不做**（避免「蒙昧」变成「什么都想做」）

| 不做 | 理由 |
|---|---|
| 回退内核架构（把 agent 循环搬回浏览器） | 与转型目标相反 |
| 在 `agent/` 内做多租户 / 高并发 | 当前架构是单机单用户；企业线另起 |
| 在内核里做旧产品的场景 UI 逻辑 | 属宿主，不属内核 |
| 让 `agent/` 与旧产品共享同一份 localStorage | 两套存储模型，不要合并 |
| 用「工具数量」当进度指标 | 迁 13 个工具 ≠ 13 个能用；指标见 ROADMAP §6 |

### 4.2 本阶段**必做且与方向无关**的三项（任何路线下都要做）

| # | 事项 | 理由 |
|---|---|---|
| 1 | `agent/` 入 git + 基线 commit + CI 腿 | 并发可见性；否则所有投入无法沉淀 |
| 2 | 工作区 root 越权修复 + 默认 token | 安全缺陷，与产品方向无关（当前 `index.ts:381-385` 可指向任意目录） |
| 3 | 上下文 token 预算 + `usage` 回填 | 所有方向的地基（含企业线的量化验收） |

### 4.3 两条线的**唯一交汇点**：场景工具包

- 内核提供**契约**（§3）与**注册表**；
- 旧产品提供**场景工具包**（16 个场景域工具），以 `source: "scene-pack"` 注册进内核；
- **不 fork 内核源码**，不把场景模型渗进内核通用层。

> 这是「内核不被宿主绑架」的技术保证：
> **场景只以工具包形态出现，不进入内核的数据模型。**

---

## §5 拍板后如何开工（**G1 通过后的第一个动作**）

| 拍板结果 | 第一个动作 |
|---|---|
| D1 = 甲（内核深挖） | 按 ROADMAP：G2 基线 commit → PR-002 上下文 → PR-003 工具契约 → PR-005 能干活三件套 |
| D1 = 乙（双轨） | 先做 §1.2 的换线公告与 §4.2 三项，**W6 设决策门** |
| D1 = 丙（宿主优先） | 先做 §4.3 场景工具包的**契约冻结**（不改内核），再定嵌入方式 |
| D1 = 丁（信创优先） | 先做 PR-027 信创实测矩阵（**唯一会过期作废的投入**），再做 §4.2 第 2、3 项 |

---

## §6 本文件的效力

- 本文件**不冻结实现**，只冻结**契约与协作规则**。
- §2 端点表与 §2.3 事件清单 = **对外承诺**，改动需走 PR 并同步本文件 + `agent/README.md`。
- §3 工具契约 = **提案**，内核线实现后再从「提案」升为「已冻结」。
- **状态不在本文件**：谁在做、做到哪，见 `docs/demand-ledger.md`；顺序见 `ROADMAP.md`。
