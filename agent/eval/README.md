# Prism Agent Kernel 评测集（`agent/eval/`）

> **性质**：可复现的评测集 + 基线跑分。它是 `docs/prism/CONTRACT.md` §1.4 明文授权的
> 「拍板前可立即做的零冲突工作」之一，**只新增 `agent/eval/**` 下的文件**，
> 不改内核源码、不改任何 `package.json`、不跑 `npm install`。
>
> **它将来是** `docs/prism/ROADMAP.md` PR-015「指标采集 + 可复现评测集」的底座。
>
> **当前基线报告**：[`baseline/report.md`](./baseline/report.md) ｜ [`baseline/report.json`](./baseline/report.json)

---

## 1. 怎么跑

```bash
# 在仓库根目录
node agent/eval/run.mjs                # 跑两遍（默认），写 agent/eval/baseline/
node agent/eval/run.mjs --repeat 1     # 只跑一遍
node agent/eval/run.mjs --only read-   # 只跑 id 含该子串的题
node agent/eval/run.mjs --no-write     # 只打印，不写 baseline/
node agent/eval/run.mjs --list         # 只列题库 + 校验 schema，不跑
```

退出码：`0` = 全部 runnable 题通过且两遍指纹一致；`1` = 有失败题或指纹不一致；`2` = 跑分本身出错。

`run.mjs` 是纯 JS，但 inproc 腿要直接 import `agent/server/src/*.ts`，
所以它会**把自己重新起在 tsx 下**（`PRISM_EVAL_TSX=1`）。你不需要手动加 tsx。

### 依赖

**零新增依赖。** 全部复用仓库里已装好的东西：

| 依赖 | 位置 | 用途 |
|---|---|---|
| `tsx` | `agent/node_modules/tsx` | import 内核 TypeScript 源码；内核自己的测试用的也是它 |
| `zod` | `agent/node_modules/zod` | 内核工具 schema 的运行时依赖（被 import 时需要） |
| `node:sqlite` | Node ≥ 22.13 内置 | `AgentStore` |

内核要求 Node `>=22.13.0 || >=24`（`agent/server/package.json` 的 `engines`）。
本评测集**没有** `package.json`，因此**不会**被 `npm ci` 影响，也**不会**影响别人。

### 跑分会不会污染仓库

不会。

- 每次跑分用 `os.tmpdir()` 下的临时目录（`prism-eval-*` / `prism-eval-http-*`），跑完删除。
- inproc 腿每题一个临时 SQLite 库 + 临时工作区，题与题之间完全隔离。
- http 腿一个内核子进程一个临时库；每题在自己的工作区子目录里跑。
- 唯一的落盘产物是 `agent/eval/baseline/{report.md,report.json,run-digests.json}`。
- 不写 `agent/server/data/`、不写 `agent/workspace/`、不碰任何既有文件。

### ⚠️ `baseline/` 被仓库根 `.gitignore` 忽略（已处理）

仓库根 `.gitignore` 第 22 行有一条 `baseline*`（无斜杠 ⇒ 任意层级生效），
它会**静默**把 `agent/eval/baseline/` 整个忽略掉 —— 跑分数字永远进不了版本库，
而且 `git status` 不会给任何提示。

处理方式：`agent/eval/.gitignore` 里写 `!baseline/` 显式反选，
沿用仓库既有先例（根 `.gitignore` 里的 `!visual-regression-template/baselines/`）。
**只新增本目录内的文件，没有改仓库根 `.gitignore`。**

如果哪天发现基线报告没进版本库，先查这条。

---

## 2. 两条腿

| 腿 | 起法 | 模型 | 覆盖什么 |
|---|---|---|---|
| **inproc**（白盒） | 在评测进程内 `new AgentKernel(...)`：真 `AgentStore`（SQLite）、真 `ToolRegistry`、真 `EventBus`、真审批闸门 | `scripted`（`lib/scripted-model.mjs`）或内核自带 `FakeModel` | 工具语义、安全边界、错误码、审批绑定、步数上限、工具结果裁剪、usage / delta 管线 |
| **http**（黑盒） | 子进程跑 `agent/server/src/index.ts`（tsx 直跑**源码**，不评 `dist/`），只经 `docs/prism/CONTRACT.md` §2 的 HTTP + SSE 契约驱动 | 只能 `FakeModel` | 进程边界、`AGENT_PORT=0` 端口回报、统一信封、SSE 按 seq 回放与续传、各端点的错误码 |

### 为什么需要脚本模型（重要）

内核自带的 `FakeModel`（`agent/server/src/model.ts:279`）只有三个工具分支：

- 文本以 `$ ` 开头且注册了 `shell_run` → `shell_run`
- 文本含「计划」/ `plan` → `plan_set`
- 文本含「写」/ `write` / `create` → `workspace_write`

它**永远不会**发出 `workspace_read` / `workspace_list`，**永不**返回 `usage`，**永不**调用 `onDelta`。

后果：**只用 FakeModel，「读文件」这一整类题目根本测不到**，「token usage」与「首 token 延迟」
两项指标永远采不到。所以：

- `model: "fake"` —— 用内核自带 FakeModel（真实演示路径）
- `model: "scripted"` —— 用 `lib/scripted-model.mjs`，工具序列完全由题目给定

两者都**零联网、零 API Key**。脚本模型**不是**真实模型：它证明「内核这条链路对不对」，
不证明「模型聪不聪明」。

---

## 3. 零联网怎么保证

三层，全是机械可核验的：

1. **环境**：起内核子进程时显式 `AGENT_MODEL_PROVIDER=fake`，并**删除**
   `AGENT_MODEL_API_KEY` / `AGENT_MODEL_BASE_URL` / `AGENT_EXTERNAL_TOOL_URL` /
   `AGENT_SHELL_EXECUTOR_URL` / `AGENT_SHELL_EXECUTOR_TOKEN` 等。
   → 不构造 `OpenAIModel`、不注册 `shell_run`、不拉外部工具目录。
2. **守卫**：`lib/no-egress.mjs` 把**四条客户端出网路径**换成「只放行 loopback」的版本：
   - `globalThis.fetch`
   - `node:http` 的 `request` / `get`
   - `node:https` 的 `request` / `get`
   - `node:net` 的 `Socket.prototype.connect`（覆盖 http/https/裸 socket 的底层连接）
   - 评测主进程直接 import 它；内核子进程用 `NODE_OPTIONS=--import=file://.../no-egress.mjs` 预加载。
   任何非 loopback 出网意图**抛错并写进 `PRISM_EVAL_EGRESS_LOG`**；解析不出目标 host 一律按非 loopback 拦（宁可误拦不可漏放）。
   **服务端不受影响**：`http.createServer().listen()` 走服务端路径、不调 `connect`，loopback 请求全部放行。
3. **断言**：跑完读出网日志，每题都断言 `noEgress: true`；汇总里 `egress.attempts` 必须是 0。
4. **射程自证**（`contract-020`）：`noEgress=0` 只能证明「没有出网意图」，不能证明「守卫拦得住意图」。
   该题真去调 `http.request` / `http.get` / `https.request` / `net.Socket.connect` 打非 loopback 目标（如 `example.com` / `8.8.8.8`），
   断言 5 次全被拦，并真起一个 loopback server 证明不误伤。自证产生的拦截记录与真正出网指标隔离，不污染 `egress.attempts`。

评测进程自己只连 `127.0.0.1`（loopback），**不算**出网。

---

## 4. 指标口径

口径定义在 `lib/observe.mjs`（观测构造）与 `lib/metrics.mjs`（汇总），报告里的数字全部由此而来。

| 指标 | 口径 | PR-015 状态 |
|---|---|---|
| **token usage** | 模型侧：`usage.updated` 事件里的 `inputTokens` / `outputTokens`（内核只在 `response.usage` 存在时才发）。内核侧：`GET /api/sessions/:id/context` 的 `estimatedContextTokens`（`estimateTokens` 粗估：CJK 1 字≈1 token，其余 4 字符≈1 token） | **不可采**（模型侧）/ 可采（内核估算，替代口径） |
| **工具调用成功率** | `isError=false` 的 tool 消息数 / tool 消息总数。`isError` 优先取 `message.created` 事件的 `isError`，回退到「内容是含 `error` 字段的 JSON 对象」 | **可采** |
| **失败类型分布** | 出错 tool 消息的 JSON `error` 字段取值计数 + `run.failed` 的 `message` 计数 | **可采** |
| **审批拒绝率** | `status=rejected` 的审批 / 审批总数 | **可采**（但**基线失真**：拒绝与否由题目的 `approvalPolicy` 决定，不是用户真实决策） |
| **平均步数** | 一次 run 内 `message.completed`（assistant）事件数 = 模型往返次数 | **可采**（但**基线失真**：步数由题目脚本决定） |
| **首 token 延迟** | `run.started` → 首个 `message.delta`。FakeModel 不发 delta，故不可采。替代口径：`run.started` → 首个 `message.completed` | **不可采** / 替代口径可采 |
| **每步延迟分解** | 全部用内核侧 `event.createdAt`（毫秒）：<br>· 模型往返 = 上一事件 → `message.completed`<br>· 工具执行 = `tool.started` → `tool.completed`<br>· 审批等待 = `approval.requested` → `approval.resolved` | **部分**（本地墙钟，不含网络与排队；FakeModel 模型段≈0） |

**分解依据**是内核循环的顺序性（`kernel.ts` 的 `loop` / `processPendingTools`）：
上一事件落库 → 装配上下文 → 调模型 → `message.completed`。

### 关于「工具调用成功率」的两个数

报告里给两个：

- **含故意失败题**：分母里混着题库刻意制造的失败（调不存在的工具、传非法参数、读敏感路径、越界……），
  这些题的**期望结果就是失败**。这个数**不是**内核质量指标。
- **正常路径**：只统计判据里**不期望任何工具失败**的题，更接近「内核正常路径是否可靠」。

### 「改一行平均几步 / 几秒 / 几分钱」

PR-015 ③ 的判据。当前**一步可答、两问仍不可答**：

- 几步：**已可答**。`workspace_edit`（PR-005）落地后，`refactor-005-minimal-single-line-edit` 直接测「改一行」的步数。
- 几秒：需要真实模型延迟；FakeModel / 脚本模型的模型段耗时接近 0。
- 几分钱：需要模型侧 token usage × 单价；token usage 不可采。

详见报告 §6。

---

## 5. 题库

`cases/*.json`，一个文件一类。**JSON 不是 YAML**：仓库里没有 yaml 依赖，而评测集不允许新增依赖。

| 文件 | 类别 | 计入 PR-015 五类 |
|---|---|---|
| `read.json` | 读文件 | ✅ |
| `write.json` | 改文件 | ✅ |
| `search.json` | 搜索 | ✅ |
| `refactor.json` | 跨文件重构 | ✅ |
| `recovery.json` | 失败恢复 | ✅ |
| `contract.json` | 契约与生命周期 | ❌（本评测集附加的第六类） |

### 每题的字段

```jsonc
{
  "id": "read-001-single-file",
  "title": "读单个已知文件，原文完整送到模型",
  "category": "read",                  // read | write | search | refactor | recovery | contract
  "harness": "inproc",                 // inproc | http
  "model": "scripted",                 // scripted | fake
  "status": "runnable",                // runnable | blocked
  "source": {                          // ROADMAP §7 R5：每题记录出处
    "kind": "tool-semantics",          // kernel-test | tool-semantics | security-boundary
                                       // | roadmap-criterion | contract-endpoint | kernel-defect-guard
    "ref": "agent/server/src/workspace-tools.ts:147-191",
    "note": "为什么这道题对应这段代码 / 这条判据"
  },
  "setup": {                           // 运行前准备
    "dirs": [],                        // workspace 内建目录
    "files": [ { "path": "...", "content": "..." } ],  // workspace 内建文件（相对 workspace）
    "outsideFiles": [ { "path": "...", "content": "..." } ], // 可选：工作区**外**的文件（相对临时根）
    "links": [ { "path": "escape", "target": "../outside", "type": "junction" } ] // 可选：符号链接 / junction
  },
  "prompt": "给模型的用户消息",
  "script": [ { "toolCalls": [ { "name": "workspace_read", "args": { "path": "a.md" } } ] }, { "content": "..." } ],
  "runOptions": { "permissionMode": "ask", "mode": "work" },
  "approvalPolicy": [ { "decision": "approve" } ],   // approve | reject | cancel | none
  "runs": [ { "prompt": "...", "approvalPolicy": [ ... ] } ],  // 可选：同会话多次 run
  "httpSteps": [ { "method": "GET", "path": "/api/health" } ], // 可选：直接打端点
  "inspect": [ "a.md" ],               // 跑完要读回来看的工作区文件（相对 workspace）
  "inspectOutside": [ "outside/victim.txt" ], // 可选：跑完要读回来看的工作区**外**文件（相对临时根）
  "expect": { /* 判据，见下 */ },
  "metrics": [ "steps", "toolSuccessRate" ]
}
```

`blocked` 题必须写 `blockedReason`（缺什么能力 / 哪个 PR 会补），且**不得**带 `expect` ——
没有判据就不可判定通过。`cases.mjs` 在开跑前把这条当硬门。

### 判据（`expect`）

判据**必须能被反驳**。未知 key 一律报错（避免「写了个没人实现的断言然后静默通过」）。
完整清单见 `lib/assertions.mjs` 的 `CHECKERS`，常用的：

| key | 含义 |
|---|---|
| `runOutcome` / `runOutcomes` | 单次 / 逐次 run 的终态（`completed` / `failed` / `cancelled` / `waiting_approval`） |
| `stepsPerRun` / `steps` | 模型往返次数 |
| `messageRoles` | 消息角色序列（精确） |
| `toolCallNames` / `toolResults` | 工具序列 / `{name, isError}` 序列（精确） |
| `toolErrorCodes` | 出错工具的错误码序列（精确） |
| `toolContentContains` / `toolContentExcludes` / `toolContentLengthAtLeast` | 库里存的 tool 消息内容 |
| `modelSawToolContentContains` / `modelSawToolContentExcludes` / `modelSawTruncated` | **模型实际看见的**工具结果（裁剪后那一份） |
| `approvals` / `approvalReasons` / `approvalCount` | 审批状态与理由 |
| `planStepCount` / `planStepTitles` / `planStepIds` / `planStepStatuses` | 计划面板 |
| `files` / `filesAbsent` | 工作区文件（`exists` / `contentEquals` / `contentContains` / `bytes`） |
| `eventTypesInclude` / `eventTypesExclude` / `eventSeqMonotonic` | 事件流 |
| `usageEventCount` / `usageEvents` / `deltaEventCount` | usage / delta 管线 |
| `httpStatuses` / `httpErrorCodes` / `httpResponseContains` / `httpToolNames` | HTTP 端点 |
| `httpSseCounts` / `httpSseTypesInclude` | SSE 回放 |
| `contextSnapshotHas` / `contextTokenBudget` / `contextBreakdownHas` | 上下文快照 |
| `noEgress` | 零联网（每题都断言） |
| `guardAttemptedCount` / `guardBlockedCount` / `guardAllBlocked` / `guardLoopbackOk` / `guardBlockedKindsInclude` | 守卫射程自证（仅 `contract-020`）：出网意图数 / 被拦数 / 是否全拦 / loopback 是否可达 / 拦到了哪些调用 |

### 可重复性

同一 commit 跑两遍，逐题**确定性指纹**必须完全一致。指纹覆盖：
判据结果、步数、工具序列、错误码、审批状态、计划步骤、事件类型计数、文件内容 sha256、
HTTP 状态码与错误码、出网尝试。

**指纹不含任何耗时数字** —— 延迟是非确定性的，单独放在报告 §4.5 并明确标注。
指纹存在 `baseline/run-digests.json`。

---

## 6. 目录

```
agent/eval/
├── README.md                本文件
├── .gitignore               反选仓库根 `baseline*` 规则（见 §1）
├── run.mjs                  入口（会把自己重起在 tsx 下）
├── ab.mjs                   A/B 入口：基线 vs 注入技能（PR-022 第四刀）
├── lib/
│   ├── paths.mjs            路径与 tsx 定位
│   ├── no-egress.mjs        零联网守卫（主进程 import + 子进程 --import 预加载）
│   ├── scripted-model.mjs   确定性脚本模型（零联网）
│   ├── cases.mjs            题库加载 + 硬门校验
│   ├── assertions.mjs       判据求值器
│   ├── observe.mjs          观测构造 + 每步延迟分解
│   ├── metrics.mjs          指标采集与汇总 + PR-015 七项覆盖判定
│   ├── inproc-harness.mjs   白盒腿（题目可带 skills，注入内核技能表）
│   ├── ab.mjs               A/B 单题 runner（基线臂 vs 技能臂 + 增量 + 回归判据）
│   ├── http-harness.mjs     黑盒腿（子进程 + HTTP/SSE）
│   ├── findings.mjs         跑分中发现的问题（只记不修，带现场核验）
│   └── report.mjs           report.json / report.md / 指纹
├── cases/
│   ├── read.json  write.json  search.json  refactor.json  recovery.json  contract.json
├── baseline/
│   ├── report.md            人读报告
│   ├── report.json          机器可读同源报告
│   └── run-digests.json     两遍的确定性指纹
└── ab/                      A/B 报告（每次运行临时产物，不入库）
```

---

## 7. 已知限制

1. **模型不是真实模型**：`fake` 与 `scripted` 都零联网。本基线量的是**内核链路对不对**，
   不是**模型聪不聪明**；步数、失败分布、延迟都不能外推到真实模型。
2. **token usage 与首 token 延迟不可采**：FakeModel 不返回 usage、不发 delta。
   脚本模型注入的 usage / delta 只验证事件管线，数字无业务含义。
3. ~~**「搜索」与「跨文件重构」两类题全部 blocked**~~ **已解除**：`workspace_grep` /
   `workspace_edit` / `workspace_move` / `workspace_delete` 由 PR-005 落地后，10 道 blocked 题
   全部改写为 runnable（81/81 通过、blocked 0）。
4. ~~**符号链接相关路径未覆盖**~~ **已覆盖**（`write-017` / `018` / `019`）：
   Windows 上 `fs.symlinkSync(real, link, "junction")` 对目录**无需特权**（已实测），
   据此建 junction 指向工作区外目录，覆盖 `resolveWritable` 的三条分支：
   经 junction 覆盖外文件（`realTarget` 越界）、经 junction 新建外文件（`realAncestor` 越界）、
   写入目标本身是 junction（`isSymbolicLink`）。三题实测均被拒、外部文件不落盘。
5. **鉴权未覆盖**：本基线不设 `AGENT_AUTH_TOKEN`（契约 §2.1：未设时不鉴权）。
   401/403 路径由既有的 `desktop/scripts/smoke-kernel.mjs` 覆盖，本评测集不重复。
6. ~~**零联网守卫的覆盖范围只拦 fetch**~~ **已覆盖**（`contract-020`）：
   守卫已扩展到 `http.request/get`、`https.request/get`、`net.Socket.prototype.connect`；
   自证题真发非 loopback 的 http/https/net 意图，断言 5 次全被拦、loopback server 不误伤。
7. **R5 只做到一半**：每题都有可追溯出处（内核测试 / 工具源码 / ROADMAP 判据 / 契约端点），
   但题目全部来自工程任务，**不是**真实用户任务分布抽样。
8. **http 腿只跑 FakeModel**：脚本模型不经 HTTP 暴露，因此读类工具的端到端 HTTP 覆盖缺失，
   只能由 inproc 腿覆盖（inproc 用的是同一份内核源码与同一个 `ToolRegistry`）。
9. **耗时数字非确定性**：全部是本地墙钟毫秒，来自内核事件时间戳，不含网络与排队；同毫秒事件差为 0。

---

## 7.1 真实模型任务基准（opt-in，不在 CI）

`real-bench.mjs` + `real-cases.mjs` 是 P0 的真实模型基准：**15 道题 × 3 组**
（12 道本仓维护任务 + **3 道 debug 闭环题**）×（`baseline` / `verifier`（开启独立验证模型）/ `compression`（低上下文预算）），
记录成功率、**失败类型**、步数、工具调用、tokens、耗时、审批次数。与 `run.mjs` 不同，它**故意不 import
no-egress**，会真实调用 OpenAI-compatible 端点；只从环境变量读密钥、不落盘、不打印。
报告头部记录 `gitSha`，跨轮对比时先核对基线 commit。

**debug 闭环题（`debug-*`，2026-12-29 新增）**：工作区放带 bug 的源码 + `node:test` 测试 +
真实失败输出/异常栈（`debug-output.txt`）——模型读报错 → 定位 → 改源码；判据在临时工作区
真跑 `node --test`（退出码 0 通过），且**测试文件必须保持原样**（`debugTestCheck` 比对原文，
防「改测试=假绿」）。三道题分别覆盖：断言值不符（单位换算 bug，`debug-duration`）、
断言 diff 多一个字符（缺 lowercase，`debug-slugify`）、TypeError 栈（缺字段解构，
`debug-initials`）。基准里 shell 不可用（`shellEnabled:false`），失败输出以文件形式给出，
复现「读异常栈」这一环。

```bash
PRISM_REAL_BENCH_CONFIRM=1 \
AGENT_MODEL_BASE_URL=https://<host>/v1 \
AGENT_MODEL_API_KEY=... \
AGENT_MODEL_NAME=<model> \
AGENT_VERIFIER_MODEL_NAME=<another model> \
node agent/eval/real-bench.mjs --repeat 1
```

选项：`--arms baseline,verifier,compression`、`--only <substr>`、`--no-write`。
结果写入 `agent/eval/real-baseline/report.{json,md}`。

### 失败类型口径（`lib/failure-class.mjs`，单测 `test-failure-class.mjs`）

| 类型 | 含义 | 记分牌读法 |
|---|---|---|
| `pass` | 判据通过且 run 正常结束 | 成功 |
| `start_error` | `startRun` 就抛错（内核装配层） | harness 缺陷信号 |
| `step_limit` | run 因步数上限失败 | 预算饿死——**文件可能已改对**，先看 `checkPassed` 再归因 |
| `time_budget` | run 因时长预算失败 | 同上 |
| `run_error` | 端点/工具/内核其它错误 | 环境 or 内核缺陷信号 |
| `check_error` | 判据函数自身抛错 | 判据 bug，不是模型错 |
| `check_failed` | run 正常结束但判据不通过 | **真正的模型能力失败** |

`step_limit`/`time_budget` 且 `checkPassed=true` 的失败**不计入模型能力问题**——
2026-12-20 基线 compression 组 4 题失败全部是这种（1000-token 预算迫使反复重读，
步数/时长先耗尽，但磁盘事实显示改动已落盘）。分类后两类失败不再混进同一个成功率。

> **compression 臂校准（2026-12-28）**：内核「上下文硬预算收口」后，固定开销（system
> prompt + tools schema + 首条用户消息）≈2.7k tokens，预算低于地板会 fail-closed
> （`context exceeds token budget … even after trimming messages`）。原 1_000 预算在新
> 内核上全部起跑即 `run_error`（0/12，非模型失败）。臂预算已抬到 4_000（仍高于固定开销
> 留有 ~1.2k 工作余量，工具结果超限照旧触发裁剪/压缩），即本节的 12-28 新基线。

### 算力 ROI 口径（`lib/roi.mjs`，单测 `test-roi.mjs`）

报告新增「算力 ROI（每成功成本）」段：`summary.roi` 进 report.json，markdown 段由
`renderRoiSection` 生成（`renderRoiSection` 见报告 md「## 算力 ROI」）。字段：

| 字段 | 含义 |
|---|---|
| `tokensTotal` | 全臂所有运行消耗的 token 总量（input+output，**含失败运行**） |
| `tokensPerSuccess` | 每成功一题消耗的 token（`tokensTotal ÷ 成功数`；成功 0 时 null） |
| `durationPerSuccessMs` | 每成功一题消耗的毫秒数（总耗时 ÷ 成功数） |
| `failedTokensShare` | 失败运行消耗的 token 占比（0..1） |
| `failedDurationShare` | 失败运行耗时占比（0..1） |

**为什么失败也进分子**：失败同样烧算力。ROI 分母是成功数——失败的花费必须摊到成功头上，
否则「多失败几次再成功」会被算得比一次成功更便宜。无 usage 的行按 0 计；全部无 usage 时
token 指标为 null（绝不编造）。「相对 baseline」= 每成功 token ÷ baseline 的每成功 token
（倍率，低者更省）。

**口径边界（如实）**：verifier 臂的 token 只来自执行循环的 `usage.updated` 事件——
验证器模型自身的调用落 `usage_records`（`verifier:<uuid>`）但**不发**该事件，
所以 verifier 臂的每成功 token 是**下限**（低估验证器真实开销）。

---

## 8. 边界

本目录**只新增文件**。以下一律不改（违反即作废）：

- `agent/server/src/**`、`agent/web/src/**`（CONTRACT §1.3：G1 未拍板，禁写新功能代码）
- `agent/server/tests/**`、`agent/web/tests/**`
- `docs/demand-ledger.md`（唯一状态源）、`docs/agent-board.md`（各线自取自用）
- `CHANGELOG.md`、任何 `package.json` / lockfile

> 边界注记（2026-12-28）：上表「禁写 `.github/workflows/**`」是评测集创建批（G1 拍板前）
> 的自限；G1 落地后按板面认领流程，eval 的单测（`test-failure-class.mjs`）已接进
> `prism.yml` 门禁腿——每道测试都要有门禁消费，纯仓内死测试不留。
- `src/**`、`agent-workbench.html`、`electron/**`、`desktop/**`（旧产品线）

跑分中发现的**内核问题一律只记不修**，写在报告 §8「跑分中发现的问题」里
（数据在 `lib/findings.mjs`，每条带现场核验 `verify()`，核验不成立会自动从报告剔除）。

**唯一例外：F-07**（写工具无敏感路径闸门）经用户 2026-12-05 明确授权修复
（覆盖 §1.3 G1 禁令，team-lead 已登记 DL-O44），已改 `workspace-tools.ts` 加闸，
判据题 `recovery-007` 同批翻转；`findings.mjs` 里该条标 `status: "fixed"`、标题带【已修复】，
其 `verify()` 改为校验**修复是否到位**（而不是校验缺陷是否还在），因此修复后仍留在报告里作为修复记录。
