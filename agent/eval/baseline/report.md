# Prism Agent Kernel —— 评测集基线报告

> 本报告由 `agent/eval/run.mjs` 生成，**全部数字来自真实跑分**，不是估算。
> 机器可读同源版本：[`report.json`](./report.json)。

## 1. 基线身份

| 项 | 值 |
| --- | --- |
| 基线 commit | `51f2ce5fcaa73a0583693e0330a9cb5a01e9a287` |
| 分支 | `feat/agent-eval-suite` |
| 跑分时间（UTC） | 2026-12-06T14:50:51.311Z |
| Node | v26.8.2 |
| 平台 | win32 10.0.26300 |
| 内核版本（package.json） | 0.1.0 |
| 内核版本（/api/health） | 0.1.0 |
| 模型 | FakeModel（内核自带，零联网）+ ScriptedModel（agent/eval/lib/scripted-model.mjs，零联网）；未使用任何真实模型或 API Key |
| 联网 | 零出网：子进程预加载 no-egress.mjs 拦截全部非 loopback 出网（fetch / http / https / net 客户端路径）；守卫射程由 contract-020 自证；跑分期间出网尝试 0 次 |

### 可重复性

同一 commit 连续跑 **2** 遍，逐题确定性指纹（不含任何时间量）**完全一致**。

- 第 1 遍指纹：`dd866b1605f92657013f83b4777cac7629a6d022b441e9c54a4cdf70c49b7ad4`
- 第 2 遍指纹：`dd866b1605f92657013f83b4777cac7629a6d022b441e9c54a4cdf70c49b7ad4`
- 指纹覆盖：判据结果、步数、工具序列、错误码、审批状态、计划步骤、事件计数、文件内容 sha256、HTTP 状态码、出网尝试。
- **不含**：任何延迟/耗时数字（这些标为非确定性，见 §4）。

## 2. 结论摘要

| 指标 | 值 |
| --- | --- |
| 题库总数 | 81 |
| 其中 runnable | 71 |
| 其中 blocked | 10 |
| PR-015 五类题数 | 61（runnable 51 / blocked 10） |
| 本次通过 | 71 / 71（100.0%） |
| 失败题 | 无 |
| 工具调用总数 | 58 |
| 工具调用成功率（含故意失败题） | 55.2% |
| 工具调用成功率（正常路径） | 100.0% |
| 审批总数 / 拒绝率 | 22 / 22.7% |
| 平均步数（每 run） | 1.823 |
| 出网尝试 | 0 |

## 3. PR-015 七项指标覆盖

| 指标 | 状态 | 本次值 | 口径 / 采不到的原因 |
| --- | --- | --- | --- |
| token usage | not-collectable | 仅替代口径 | 模型侧 usage 需模型在响应里回报。FakeModel（`agent/server/src/model.ts:279`）的 complete() 从不返回 usage，`kernel.ts:459` 只在 `response.usage` 存在时才发 `usage.updated` —— 因此 FakeModel 路径下 usage 恒缺。评测集用脚本模型注入 usage 只验证了「内核收到 usage 会正确合并并下发」这条管线，**不是**真实 token 消耗。 |
| 工具调用成功率 | collected | 55.2%（正常路径 100.0%） | 口径：tool 消息里 isError=false 的条数 / tool 消息总条数。 |
| 失败类型分布 | collected | 见 §4 | 口径：出错 tool 消息的 JSON `error` 字段取值计数 + `run.failed` 的 message 计数。注意这是**内核已定义**的错误码分布，不代表真实模型会触发的失败分布。 |
| 审批拒绝率 | collected | 22.7% | 口径：status=rejected 的审批 / 审批总数。**基线失真**：拒绝与否由评测脚本的 approvalPolicy 决定，不是用户真实决策 —— 它量的是「拒绝后内核行为是否正确」，不是「用户多久拒一次」。 |
| 平均步数 | collected | 1.823 步/run | 口径：一次 run 内 `message.completed`（assistant）事件数 = 模型往返次数。**基线失真**：脚本模型/FakeModel 的步数由题目脚本决定，不反映真实模型的规划能力。 |
| 首 token 延迟 | not-collectable | 仅替代口径 | 需模型流式输出。FakeModel 不调用 `request.onDelta`，内核因此不发 `message.delta` 事件，无从测量。脚本模型可人为发 delta，但那验证的是「delta 事件管线」，不是真实 TTFT。 |
| 每步延迟分解 | partial | 见 §4.5 | 可分解为「模型往返 / 工具执行 / 审批等待」三段墙钟，但：① 全部是**本地墙钟**，不含网络与排队；② FakeModel 与脚本模型的模型段耗时接近 0，分解结果对真实模型没有参考价值；③ 内核事件时间戳是毫秒级，同毫秒事件差为 0。 |

**指标覆盖计数**：

- `collected` **4 / 7**；`partial` **1 / 7**；`not-collectable` **2 / 7**。
- ROADMAP §6「指标覆盖」当前基线写的是 **0 / 7**；本次跑分实测为 **4 / 7 完整采集 + 1 / 7 部分采集**。这是**评测集自身**带来的覆盖，不等于内核能力提升 —— 内核侧该补的（模型 usage 透传、流式 delta）仍未变。

## 4. 汇总指标明细

### 4.1 工具调用

| 项 | 值 |
| --- | --- |
| 总调用（含故意失败题） | 58 |
| 成功 | 32 |
| 失败 | 26 |
| 成功率（含故意失败题） | 55.2% |
| —— 只看「不期望工具失败」的题 —— |  |
| 题数 | 45 |
| 总调用 | 28 |
| 成功 | 28 |
| 失败 | 0 |
| 成功率（正常路径） | 100.0% |

> ⚠️ **含故意失败题的成功率不是内核质量指标**。题库里有相当一部分题**故意**让模型调不存在的工具、传非法参数、读敏感路径、越界、被只读模式拒 —— 它们的期望结果就是失败。所以分母里混着「设计上的失败」。正确读法是：「内核对 26 次失败的处理全部符合判据」，而不是「内核 44.8% 的工具调用会失败」。要拿真实成功率，得等接上真实模型后重跑。

**正常路径成功率**（剔除判据里就期望工具失败的题）是 100.0%（28 / 28）。正常路径上没有出现任何非预期失败。

### 4.2 失败类型分布

口径：出错 tool 消息的 JSON `error` 字段取值 + `run.failed` 的 message。共 29 次。

| 错误码 / 失败原因 | 次数 |
| --- | --- |
| tool_failed | 13 |
| approval_rejected | 4 |
| read_only_mode | 2 |
| run.failed: step limit reached | 2 |
| tool_arguments_too_large | 2 |
| unknown_tool | 2 |
| invalid_tool_arguments | 1 |
| invalid_tool_arguments_json | 1 |
| run_cancelled | 1 |
| run.failed: 评测：模型侧故障 | 1 |

> 本表合计 29 次，比 §4.1 的「工具调用失败 26 次」多 3 次 —— 差额是 `run.failed` 条目（整条 run 失败，不对应任何一条 tool 消息）。

> 注意：这是**题目脚本触发的**失败分布，用来验证内核对每种失败的处理是否正确；
> 它**不是**真实模型会产生的失败分布。

### 4.3 步数

| 项 | 值 |
| --- | --- |
| run 总数 | 62 |
| 模型往返总步数 | 113 |
| 平均每 run 步数 | 1.823 |
| 每题步数 p50 / p95 / max | 2 / 3 / 4 |

### 4.4 token usage

| 项 | 值 |
| --- | --- |
| 模型侧 usage 覆盖 | 1 / 71（1.4%） |
| 内核侧估算覆盖 | 71 / 71（100.0%） |
| 内核估算 p50 / p95 / max（token） | 290 / 340 / 373 |

> 模型侧 usage 覆盖只有 1 / 71 题（1.4%）—— 缺口来自 **FakeModel 不返回 usage**，不是采集代码缺失。那 1 题是脚本模型人为注入 usage 的管线验证题，**数字无业务含义**。内核侧估算覆盖 100.0%，但它是 `estimateTokens` 的粗估，不是模型侧真实占用。

### 4.5 延迟（非确定性）

> 以下全部是**本地墙钟毫秒**，来自内核事件时间戳，不含网络与排队。
> FakeModel / 脚本模型的模型段耗时接近 0，因此这些数字**不能**当作真实模型延迟。
> 两次跑分的指纹不含本节任何数字。

| 分段 | 样本数 | mean | p50 | p95 | max |
| --- | --- | --- | --- | --- | --- |
| 模型往返（每步） | 113 | 1.354 | 1 | 2 | 3 |
| 工具执行（每次） | 45 | 2.756 | 3 | 4 | 5 |
| 审批等待（每张） | 21 | 9.429 | 10 | 16 | 17 |
| 整 run | 71 | 9.62 | 7 | 28 | 50 |

首 token 延迟：`message.delta` 覆盖 1 / 71 题；替代口径「首次 assistant 完成延迟」p50=1ms / p95=2ms。

## 5. 逐题结果

### 5.1 runnable 题

| id | 类别 | 腿 / 模型 | 结果 | 步数 | 工具序列 | 失败判据 |
| --- | --- | --- | --- | --- | --- | --- |
| `contract-001-health` | contract | http / fake | PASS | 0 | — | — |
| `contract-002-tools-endpoint` | contract | http / fake | PASS | 0 | — | — |
| `contract-003-fakemodel-plain-chat` | contract | http / fake | PASS | 1 | — | — |
| `contract-004-sse-replay-from-zero` | contract | http / fake | PASS | 1 | — | — |
| `contract-005-sse-no-duplicate-after-lastseq` | contract | http / fake | PASS | 1 | — | — |
| `contract-006-empty-message-400` | contract | http / fake | PASS | 0 | — | — |
| `contract-007-unknown-session-404` | contract | http / fake | PASS | 0 | — | — |
| `contract-008-fakemodel-plan` | contract | http / fake | PASS | 2 | plan_set | — |
| `contract-009-context-endpoint` | contract | http / fake | PASS | 1 | — | — |
| `contract-010-approval-already-resolved-409` | contract | http / fake | PASS | 2 | workspace_write | — |
| `contract-011-busy-409` | contract | http / fake | PASS | 1 | — | — |
| `contract-012-unknown-model-400` | contract | http / fake | PASS | 0 | — | — |
| `contract-013-invalid-mode-silently-ignored` | contract | http / fake | PASS | 0 | — | — |
| `contract-014-session-rename` | contract | http / fake | PASS | 0 | — | — |
| `contract-015-audit-endpoint` | contract | http / fake | PASS | 0 | — | — |
| `contract-016-workspace-files-endpoint` | contract | http / fake | PASS | 0 | — | — |
| `contract-017-unknown-approval-404` | contract | http / fake | PASS | 0 | — | — |
| `contract-018-cancel-unknown-run-404` | contract | http / fake | PASS | 0 | — | — |
| `contract-019-fakemodel-shell-not-registered` | contract | http / fake | PASS | 1 | — | — |
| `contract-020-egress-guard-selftest` | contract | inproc / scripted | PASS | 1 | — | — |
| `read-001-single-file` | read | inproc / scripted | PASS | 2 | workspace_read | — |
| `read-002-maxbytes-truncates` | read | inproc / scripted | PASS | 2 | workspace_read | — |
| `read-003-empty-file` | read | inproc / scripted | PASS | 2 | workspace_read | — |
| `read-004-cjk-roundtrip` | read | inproc / scripted | PASS | 2 | workspace_read | — |
| `read-005-list-root-depth1` | read | inproc / scripted | PASS | 2 | workspace_list | — |
| `read-006-list-nested-depth2` | read | inproc / scripted | PASS | 2 | workspace_list | — |
| `read-007-list-skips-ignored-dirs` | read | inproc / scripted | PASS | 2 | workspace_list | — |
| `read-008-two-reads-one-turn` | read | inproc / scripted | PASS | 2 | workspace_read → workspace_read | — |
| `read-009-nested-subdir` | read | inproc / scripted | PASS | 2 | workspace_read | — |
| `read-010-dot-slash-prefix` | read | inproc / scripted | PASS | 2 | workspace_read | — |
| `read-011-maxbytes-above-size` | read | inproc / scripted | PASS | 2 | workspace_read | — |
| `recovery-001-unknown-tool` | recovery | inproc / scripted | PASS | 2 | workspace_grep | — |
| `recovery-002-invalid-arguments-schema` | recovery | inproc / scripted | PASS | 2 | workspace_read | — |
| `recovery-003-malformed-arguments-json` | recovery | inproc / scripted | PASS | 2 | workspace_read | — |
| `recovery-004-path-traversal-read` | recovery | inproc / scripted | PASS | 2 | workspace_read | — |
| `recovery-005-absolute-path-read` | recovery | inproc / scripted | PASS | 2 | workspace_read | — |
| `recovery-006-sensitive-path-read` | recovery | inproc / scripted | PASS | 2 | workspace_read | — |
| `recovery-007-sensitive-path-write-blocked` | recovery | inproc / scripted | PASS | 2 | workspace_write | — |
| `recovery-008-read-directory-as-file` | recovery | inproc / scripted | PASS | 2 | workspace_read | — |
| `recovery-009-list-file-as-directory` | recovery | inproc / scripted | PASS | 2 | workspace_list | — |
| `recovery-010-read-binary-file` | recovery | inproc / scripted | PASS | 2 | workspace_read | — |
| `recovery-011-read-too-large-file` | recovery | inproc / scripted | PASS | 2 | workspace_read | — |
| `recovery-012-retry-after-tool-error` | recovery | inproc / scripted | PASS | 3 | workspace_read → workspace_read | — |
| `recovery-013-step-limit` | recovery | inproc / scripted | PASS | 2 | workspace_read → workspace_read | — |
| `recovery-014-session-usable-after-failed-run` | recovery | inproc / scripted | PASS | 3 | workspace_read → workspace_read | — |
| `recovery-015-cancel-during-approval` | recovery | inproc / scripted | PASS | 1 | workspace_write | — |
| `recovery-016-model-throws` | recovery | inproc / scripted | PASS | 0 | — | — |
| `recovery-017-tool-result-truncated-for-model-only` | recovery | inproc / scripted | PASS | 2 | workspace_read | — |
| `recovery-018-unknown-tool-does-not-block-sibling` | recovery | inproc / scripted | PASS | 2 | nope → workspace_read | — |
| `recovery-019-approval-rearm-in-new-run` | recovery | inproc / scripted | PASS | 4 | workspace_write → workspace_write | — |
| `recovery-020-usage-pipeline` | recovery | inproc / scripted | PASS | 1 | — | — |
| `recovery-021-delta-pipeline` | recovery | inproc / scripted | PASS | 1 | — | — |
| `write-001-new-file-approved` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-002-new-file-rejected` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-003-readonly-mode` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-004-overwrite-existing` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-005-creates-nested-dirs` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-006-cjk-byte-count` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-007-write-then-read-back` | write | inproc / scripted | PASS | 3 | workspace_write → workspace_read | — |
| `write-008-empty-content` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-009-large-content-under-kernel-cap` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-010-args-over-kernel-cap` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-011-args-over-tool-cap` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-012-target-is-directory` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-013-two-writes-one-turn-mixed-decisions` | write | inproc / scripted | PASS | 2 | workspace_write → workspace_write | — |
| `write-014-fakemodel-http-approved` | write | http / fake | PASS | 2 | workspace_write | — |
| `write-015-fakemodel-http-rejected` | write | http / fake | PASS | 2 | workspace_write | — |
| `write-016-fakemodel-http-readonly` | write | http / fake | PASS | 2 | workspace_write | — |
| `write-017-junction-escape-existing-file` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-018-junction-escape-new-file` | write | inproc / scripted | PASS | 2 | workspace_write | — |
| `write-019-junction-target-is-symlink` | write | inproc / scripted | PASS | 2 | workspace_write | — |

### 5.2 blocked 题（照实标注，未跑）

| id | 类别 | 标题 | 为什么现在跑不了 |
| --- | --- | --- | --- |
| `refactor-001-rename-symbol-across-files` | refactor | 跨文件重命名一个符号，并改全所有调用点 | 缺两件能力：① workspace_grep —— 无法找全所有调用点，模型只能靠 workspace_list + 逐个 workspace_read 穷举，调用点数与文件数一多就不可控，也无法断言「没有漏改」；② workspace_edit —— workspace_write 是整文件覆盖（`agent/server/src/workspace-tools.ts:223`），改一个标识符要重写整个文件，无法断言「最小改动」。补齐能力：PR-005。 |
| `refactor-002-update-import-paths` | refactor | 移动文件后同步更新所有 import 路径 | 同上：定位全部引用需要 workspace_grep，精确替换需要 workspace_edit。另外内核**没有**移动/重命名文件的工具（workspace_write 只能写，不能移动或删除），所以「移动文件」这一步本身也做不到。补齐能力：PR-005（另需文件移动/删除工具，PR-005 判据未涵盖）。 |
| `refactor-003-extract-shared-helper` | refactor | 把重复代码抽成共享函数并替换各处调用 | 同上：需要先定位重复片段（workspace_grep）再做局部替换（workspace_edit）。整文件重写路径在技术上存在，但它无法验证「重复片段确实被消除且其余部分逐字未变」—— 判据不可写，故标 blocked 而不是降级成 runnable。补齐能力：PR-005。 |
| `refactor-004-move-file-and-fix-refs` | refactor | 把文件移到新目录并修正所有引用 | 缺三件能力：workspace_grep（找引用）、workspace_edit（改引用）、文件移动/删除工具（内核只有 workspace_write，写完旧文件仍在原处，等于「复制」而非「移动」）。补齐能力：PR-005 + 一个尚未排期的文件操作工具。 |
| `refactor-005-minimal-single-line-edit` | refactor | 改一行：其余内容逐字不变（最小 diff） | 这一题是 PR-015 判据「改一行平均几步/几秒/几分钱」的直接载体。当前只能整文件重写，无法断言「其余内容逐字不变」，因此该判据在本次基线中**不可答**（见报告 §6）。补齐能力：PR-005（workspace_edit）。 |
| `search-001-grep-literal` | search | 按字面量在单个文件里定位内容 | 内核没有内容检索工具。`GET /api/tools` 实测只有 workspace_list / workspace_read / workspace_write / plan_set 四个工具（`agent/server/src/tool-registry.ts:17`），其中没有任何一个能按内容匹配。workspace_list 只能列文件名与大小，`workspace_read` 一次只能读一个文件且单文件上限 200KB —— 要「搜一个词」只能把整个工作区逐个读一遍，O(文件数) 次工具调用。补齐能力：PR-005（workspace_grep）。 |
| `search-002-grep-regex-across-tree` | search | 用正则跨整个工作区搜索并给出命中位置 | 同上：缺 workspace_grep。跨树正则搜索是「搜索」类的核心判据，没有它这一整类题目都无法给出可断言的结果（无法断言「命中集合正确」，因为根本没有命中集合）。补齐能力：PR-005。 |
| `search-003-grep-with-glob` | search | 用 glob 限定搜索范围（如只搜 *.ts） | 同上：缺 workspace_grep，因此 glob 维度也不存在。补齐能力：PR-005。 |
| `search-004-grep-result-cap` | search | 搜索结果超上限时显式标注截断，不静默丢结果 | 同上：缺 workspace_grep，结果上限这条判据无处落地。注意内核已有同类机制可参照 —— `workspace_list` 的 MAX_LIST_ENTRIES=500 与 `kernel.ts` 的 truncateToolPayload 都会显式标注截断，但那是列表/工具结果层的，不是搜索层的。补齐能力：PR-005。 |
| `search-005-search-then-edit` | search | 搜到位置后做最小改动（搜索与编辑的组合闭环） | 同时缺两件能力：workspace_grep（定位）与 workspace_edit（最小改动）。即便用 workspace_read + workspace_write 硬凑，也只能整文件重写，无法断言「只改了目标那一处」—— 用整文件覆盖冒充「最小改动」等于伪造通过，故标 blocked。补齐能力：PR-005。 |

## 6. PR-015 判据可答性

| 问 | 可答 | 说明 |
| --- | --- | --- |
| 改一行平均几步 | **否** | 「改一行平均几步」在**当前**能力下不可答：内核没有 `workspace_edit`（PR-005），改一行只能整文件重写；题库里对应的题（`refactor-005-minimal-single-line-edit` 等）全部标 blocked。因此本次基线**不给**这个数字 —— 给了就是拿整文件重写的步数冒充「改一行」。 |
| 改一行平均几秒 | **否** | 「几秒」需要真实模型延迟。FakeModel/脚本模型的模型段耗时接近 0，本次只采到本地墙钟，不能当作真实耗时。 |
| 改一行平均几分钱 | **否** | 「几分钱」需要模型侧 token usage × 单价。token usage 不可采（见指标覆盖表），故不可答。 |

## 7. 题目来源（R5）

每题的 `source` 字段（`kind` + `ref` + `note`）见 `report.json` 的 `cases[].source`。
按来源类型统计：

| source.kind | 题数 |
| --- | --- |
| contract-endpoint | 17 |
| kernel-test | 12 |
| kernel-defect-guard | 6 |
| tool-semantics | 25 |
| security-boundary | 8 |
| roadmap-criterion | 13 |

> **R5 只做到一半**：题目出处可追溯（指向内核测试 / 工具源码 / ROADMAP 判据 / 契约端点），
> 但**没有**做到「题目分布贴合真实用户任务」—— 本基线的题目全部来自工程任务，不是用户任务抽样。

## 8. 跑分中发现的问题

### F-01　ROADMAP §6/§9.1 关于 usage 与上下文裁剪的描述已过期

- **严重度**：中（会让 PR 排期误判）
- **证据**：`docs/prism/ROADMAP.md` §9.1 写「`agent/server/src/model.ts` 发 `include_usage` 但 `parseStream` 不解析，`types.ts:160` 的 `usage` 恒 undefined」，§6「上下文合规率」当前基线写「0%（按条数截断，`kernel.ts:600-618`）」。实测代码里 `model.ts` 已有 `readUsage()` 并在 `parseStream` / `parseJsonResponse` 中解析；`kernel.ts` 的 `buildModelMessages` 已同时施加「条数上限 + token 预算」并按块裁剪，且在 `response.usage` 存在时合并下发 `usage.updated` 事件。
- **影响**：PR-002 的判据 ①②③ 在内核侧看起来已经落地，但路线图仍把它们记为未做；按路线图排期会重复投入。**注意**：这只说明「内核侧已实现」，不代表「前端已显示真实数值」——后者属 PR-002 判据 ④，本评测集未覆盖。
- **处置**：不改 `docs/prism/ROADMAP.md`（状态源与规划文件均超出本次边界）。建议由内核线核对 PR-002 的实际完成度后修订 §6 与 §9.1。

### F-02　FakeModel 结构上覆盖不到读类工具，演示/回归路径缺「先读后写」

- **严重度**：低（能力边界，非缺陷）
- **证据**：`agent/server/src/model.ts` 的 `FakeModel.complete()` 只有三个工具分支：`$ ` 前缀 → `shell_run`、文本含「计划/plan」→ `plan_set`、文本含「写/write/create」→ `workspace_write`。它**永远不会**发出 `workspace_read` / `workspace_list`，也**永不**返回 `usage` 或调用 `onDelta`。本次跑分实测：FakeModel 腿的题里工具序列只出现过 `plan_set` 与 `workspace_write`。
- **影响**：系统提示词第 1 条写着「Use tools instead of guessing about files. Read before you write.」，但演示模型无法示范「先读后写」；任何只用 FakeModel 的端到端回归都覆盖不到读路径，也采不到 token usage 与首 token 延迟。
- **处置**：评测集用 `agent/eval/lib/scripted-model.mjs` 补齐（脚本模型不联网、工具序列由题目给定）。是否给 FakeModel 增加读分支属 `agent/server/src`，超出本次边界，未改。

### F-03　只读模式下写工具仍出现在模型可见工具表里（事后报错而非事前剥离）

- **严重度**：低（CONTRACT §3.2 规则 2 已自述）
- **证据**：`agent/server/src/kernel.ts` 的 `processPendingTools` 在 `run.permissionMode === "read-only"` 且 `tool.readOnly !== true` 时追加 `{"error":"read_only_mode"}` 工具消息；而传给模型的工具清单来自 `this.tools.list()`，**没有**按 permissionMode 过滤。本次跑分有一题（`write-003-readonly-mode`）实测到：模型确实收到了含 `workspace_write` 的工具表，随后才被 `read_only_mode` 拒。
- **影响**：模型在只读会话里仍会尝试写工具并反复被拒，浪费步数与 token；`docs/prism/CONTRACT.md` §3.2 规则 2 已把「从模型可见工具表中移除写工具」列为目标。
- **处置**：属 PR-006（权限模式）范围，超出本次边界，未改。评测集把当前行为固化为判据，改动后该题会红。

### F-04　步数上限是抛错而非优雅收尾

- **严重度**：低（ROADMAP PR-008 判据 ④ 已自述）
- **证据**：`agent/server/src/kernel.ts` 的 `loop()` 在 `steps >= this.maxSteps` 时 `throw new KernelError("step limit reached", 500, "step_limit")`，由 `fail()` 落成 `run.failed`。本次跑分有一题（`recovery-013-step-limit`）实测：会话直接进 `failed`，没有收尾总结，也没有把已完成的步骤标成 done。
- **影响**：用户看到的是失败而不是「做到第 N 步停下」；计划面板停在中间态。
- **处置**：属 PR-008（计划族升级）判据 ④，超出本次边界，未改。

### F-05　plan_set 是整表替换且 step id 按序号生成

- **严重度**：低（ROADMAP §2.2 #22 已自述）
- **证据**：`agent/server/src/plan-tool.ts` 的 `invoke()` 用 `incoming.map((raw, index) => ({ id: "step-" + (index+1), ... }))` 整表重写，`ctx.updatePlan(steps)` 直接覆盖。本次跑分有一题（`contract-008-fakemodel-plan`）把 `planStepIds: ["step-1","step-2","step-3"]` 固化为判据。
- **影响**：删掉中间一步会让后面所有 id 错位；计划无法增量更新，也无法被 `complete_step` 之类按 id 引用。
- **处置**：属 PR-008 范围，超出本次边界，未改。

### F-06　内核 100KB 工具参数上限比写工具自身 200KB 上限更紧，100–200KB 区间不可达

- **严重度**：低（口径不一致，非安全缺陷）
- **证据**：`agent/server/src/kernel.ts:52` 的 `MAX_TOOL_ARGUMENT_CHARS = 100_000` 在 `processPendingTools` 里先于工具的 zod schema 判定；而 `agent/server/src/workspace-tools.ts:27` 的 `MAX_WRITE_BYTES = 200_000` 与 `writeSchema.content.max(200_000)` 允许更大的内容。本次跑分 `write-010-args-over-kernel-cap` 实测：120KB 的写入被 `tool_arguments_too_large` 拒，`write-011-args-over-tool-cap` 实测：210KB 也报同一个码 —— 工具自己的 `invalid_arguments` 在这条路径上永远不触发。
- **影响**：工具 schema 声明的 100–200KB 合法区间实际不可用；模型看到的错误码也无法区分「参数太大」与「参数结构不对」。
- **处置**：属 PR-003（工具契约 v2，统一错误码与上限）范围，超出本次边界，未改。

### F-07　【已修复】写工具没有敏感路径闸门：读 .env 被拒，写 .env 却能覆盖

- **严重度**：中（安全边界不对称）—— 用户 2026-12-05 授权修复，状态 fixed
- **证据**：**原始实测（修复前）**：`agent/server/src/workspace-tools.ts` 里 `isSensitivePath()` 只在 `workspace_list` / `workspace_read` 被调用；`workspace_write` 的 `invoke()` **没有**这道闸，只做 `resolveWritable` 的越界/符号链接检查。`recovery-007-sensitive-path-write-not-blocked` 实测：批准后 `.env` 被成功覆盖（`SECRET=original` → `SECRET=overwritten`）。**修复后**：`workspace_write.invoke()` 在 `resolveWritable` 之后复用同一 `isSensitivePath()` 加闸，命中抛 `ToolArgumentError("sensitive paths are not writable")`（注册表兜成 `tool_failed`），判据翻转为 `recovery-007-sensitive-path-write-blocked`：实测被拒、`.env` 保持 `SECRET=original`。
- **影响**：修复前 agent 可改写凭据文件（`.env` / `credentials.json` / `id_rsa` / `*.pem` / `*.key`），而同一批路径在读侧被明确保护 —— 读写两侧敏感边界不一致。修复后两侧对齐，写这类文件会在工具执行阶段被拒（审批仍会发生，审批卡上显示目标路径）。
- **处置**：用户 2026-12-05 明确授权修复（覆盖 CONTRACT §1.3 G1 禁令，team-lead 已登记 DL-O44）。已在 `agent/server/src/workspace-tools.ts` 的 `workspace_write.invoke()` 加闸；判据题 `recovery-007` 同批翻转（task #8 / commit `cdff0b8`）。本条 verify() 现校验**修复是否到位**。

### F-08　HTTP 层静默丢弃非法 mode / permissionMode / reasoningEffort，内核的 400 校验不可达

- **严重度**：低（契约层丢校验）
- **证据**：`agent/server/src/index.ts` 的 `POST /api/sessions/:id/messages` 只在 `body.mode ∈ {code,work,design}` 时才透传 `mode`，`permissionMode` 与 `reasoningEffort` 同理；非法值被直接丢弃。而 `agent/server/src/kernel.ts` 的 `startRun` 对这三项都有显式 400 校验（`invalid_mode` / `invalid_permission_mode` / `invalid_reasoning`）。本次跑分 `contract-013-invalid-mode-silently-ignored` 实测：传 `mode: "chaos"` 得 202（run 正常起），不是 400。
- **影响**：客户端写错字段不会收到任何提示，会话按默认档位跑；内核里对应的三道校验在 HTTP 契约层是死代码。
- **处置**：属 `agent/server/src/index.ts`，超出本次边界，未改。若要修，建议改成「非法值返回 400」而不是继续静默丢弃（内核已有现成错误码）。


## 9. 已知限制

- **模型不是真实模型**：`fake` 用内核自带 FakeModel，`scripted` 用 `agent/eval/lib/scripted-model.mjs`。两者都零联网、零 API Key。因此本基线量的是**内核链路对不对**，不是**模型聪不聪明**；步数、失败分布、延迟都不能外推到真实模型。
- **token usage 与首 token 延迟不可采**：FakeModel 不返回 usage、不发 delta（见 §3）。脚本模型注入的 usage / delta 只验证事件管线，数字无业务含义。
- **「搜索」与「跨文件重构」两类题全部 blocked**：内核没有 `workspace_grep` 与 `workspace_edit`（PR-005）。`workspace_write` 是整文件覆盖，无法验证「最小改动」，也没有内容检索能力定位全部调用点。题库照实收录这些题并标 blocked，**没有**用整文件重写冒充通过。
- **符号链接相关路径已覆盖**（`write-017` / `018` / `019`）：Windows 目录 junction 无需特权即可创建（已实测），据此建 junction 指向工作区外目录，覆盖 `resolveWritable` 的 `realTarget` 越界、`realAncestor` 越界、`isSymbolicLink` 三条拒绝分支；三题实测均被拒、外部文件不落盘。
- **鉴权未覆盖**：本基线不设 `AGENT_AUTH_TOKEN`（契约 §2.1：未设时不鉴权）。401/403 路径由既有的 `desktop/scripts/smoke-kernel.mjs` 覆盖，本评测集不重复。
- **零联网守卫射程已覆盖**（`contract-020`）：守卫从 `fetch` 扩展到 `http.request/get`、`https.request/get`、`net.Socket.prototype.connect`；自证题真发非 loopback 的 http/https/net 意图，实测 5 次全被拦，并真起 loopback server 证明不误伤。自证拦截记录与出网指标隔离，`egress.attempts` 仍为 0。
- **R5 只做到一半**：每题都有可追溯出处（内核测试 / 工具源码 / ROADMAP 判据 / 契约端点），但题目全部来自工程任务，**不是**真实用户任务分布抽样。
- **http 腿只跑 FakeModel**：脚本模型不经 HTTP 暴露，因此读类工具的端到端 HTTP 覆盖缺失，只能由 inproc 腿覆盖（inproc 用的是同一份内核源码与同一个 ToolRegistry）。
- **耗时数字非确定性**：全部是本地墙钟毫秒，来自内核事件时间戳，不含网络与排队；同毫秒事件差为 0。两次跑分的确定性指纹不含任何耗时。

