# Prism 对标开源 Agent 产品评估（2026-12-08）

> **性质**：评估快照（只读核查 + 对标分析），**不改任何契约、不改一行代码、不替用户拍板**。
> **基线**：`81786616`（`origin/main`，PR #31 合并头）。**评估口径**：`docs/prism/POSITIONING-toC.md`（toC、本地优先、BYOK、默认更紧、零残留）与 `docs/prism/DECISIONS-toC-G1.md`（D1=甲 内核深挖 / D2=收编 / D3=10 分钟最小闭环）。
> **证据等级**：【实测】本会话读码/跑数 · 【读码】直接读源码 · 【官方】竞品官方文档 · 【二手】转述未核一手 · 【未找到】公开渠道无可靠依据。
> **状态源仍是** `docs/demand-ledger.md`；执行顺序见 `docs/prism/ROADMAP.md`。本文件只新增，不改上述任何文件。
>
> **更正（2026-12-08，同日落盘 `docs/prism/REVIEW-CORRECTION-2026-12-08.md`）**：本快照两处结论已被后续代码事实推翻，保留原文作追溯，以更正为准——
> ① 「前端显示真实数值 ⛔ 未接」→ **已交付**：界面线 12-04 交付上下文容量面板（`Composer.tsx` 弹层显示估算 token / 预算 / 百分比 / 四类明细 / 条数 / 装配 20·40·80，模型返回 usage 时显示 in/out），`useAgent.loadContextUsage` → `GET /api/sessions/:id/context`。仍缺的是**设置页「用量统计」**（`SettingsView.tsx:496` 标「未接入」）。
> ② 「前端响应式刚起步（仅 3 处媒体查询）」→ 实为 **10+ 处 `@media`**，但断点未登记、无门禁（见 `RESPONSIVE-AUDIT-2026-12-08.md`）。

---

## 〇 结论先行

Prism 的**架构骨架已经站在主流之上**（内核为唯一真相源 / 宿主可替换 / 写必审批且绑定参数哈希），但在「把内核能力兑现成 toC 用户 10 分钟能用的产品」这一环上，与主流 Agent 产品仍有**四处实质差距**，按优先级：

1. **能干活的三件套已落地但未闭合到 toC 体验**（shell/精确编辑/grep 已交付 `6ebaed8`；桌面壳 onboarding 已补「测试连接」，但报错可读性、设置页「用量统计/成本看板」仍标「未接入」）——**D3 的命门**。
2. **循环工程缺「计划族升级 + 调度层 + 结果核验」**（PR-008 / PR-023 / PR-025 未做）——长任务可靠性与「不撒谎」的最后一公里。
3. **提示词工程停留在「结构化骨架」**，缺示例、输出约束、记忆/技能注入（PR-007 / PR-012 未做）——模型行为可控性与越用越懂你。
4. **前端响应式有模型但无纪律**（`agent/web` 有 10+ 处 `@media` 与双抽屉模型，但断点未登记、无门禁、无响应式测试，移动端覆盖未验收）——toC 用户 90% 在桌面与手机，这是渠道准入。

> 以下每一轴都给出「现状证据 → 主流做法 → 差距 → 建议」，建议一律映射到 `ROADMAP.md` 既有 PR，不新增排期外事项。

---

## 一、上下文工程（Context Engineering）

### 现状（Prism）

| 能力 | 状态 | 证据 |
|---|---|---|
| token 预算裁剪历史 | ✅ 已交付 | `kernel.ts:228,257`（`contextTokenBudget` 默认 12000、MIN 1000）；`buildModelMessages` `kernel.ts:1005-1056` 同时施加条数上限（`MAX_CONTEXT_MESSAGES=160` `:76`）+ token 预算 + 按块裁剪（assistant 与其 tool 回执同进同出 `:1028`）+ 压缩预留 900 |
| usage 回填 | ✅ 内核侧已交付 | `model.ts:78-82 readUsage`、`:140 include_usage`、`:188,218-220,261,272` JSON 与流式两路解析 |
| 上下文占用可查 | ✅ 端点已交付 | `GET /api/sessions/:id/context`（`CONTRACT.md` §2.4） |
| 超长工具结果可回读 | ✅ 已交付 | `tool_result_read`（`result-tool.ts`）；裁剪只裁送模型那份、库里原文不变（`CONTRACT.md` §2.5） |
| **前端显示真实数值** | ✅ **已交付**（更正） | 界面线 12-04 交付上下文容量面板：`Composer.tsx` 弹层显示估算 token / 预算 / 百分比 / 四类明细 / 条数 / 装配 20·40·80，模型返回 usage 时显示 in/out；`useAgent.loadContextUsage` → `GET /api/sessions/:id/context`。**仍缺**：设置页「用量统计」（`SettingsView.tsx:496` 标「未接入」） |
| 记忆 / 技能 / RAG 注入上下文 | ⛔ 未做 | ROADMAP PR-007 / PR-012 / PR-010 |

### 主流做法（对标）

- Claude Code / Codex：上下文窗口 + 自动压缩/摘要 + 文件级「哪些相关」的检索注入（repo map / 代码库索引）。【官方/二手】
- Continue：`@` 上下文提供者（文件/文件夹/代码块/文档/终端）显式选择注入。【官方】
- Aider：repo map（按相关度裁剪的符号树）控制注入体积。【二手】

### 差距与建议

- **差距 1（P1，已收窄）**：上下文容量面板已交付（更正），但**设置页「用量统计/成本看板」仍标「未接入」**（`SettingsView.tsx:496`）——toC 用户对「这次花了多少 token / 多少钱」仍无集中可见入口，BYOK 下这是信任项（`POSITIONING-toC.md` §3.2 P1）。→ 把「用量统计」从「未接入」转为真实读数（`usage.updated` + `/context` 已有数据源）。
- **差距 2（P1）**：缺记忆/技能/向量检索的上下文注入（PR-007/010/012）→ 「越用越懂你」与精准注入未兑现。
- **差距 3（P1）**：无 repo map / 相关度检索，`workspace_grep` 是正则匹配，模型需自己定位（`ROADMAP.md` §3 #9 已记）。

---

## 二、控制工程（Control Engineering）

### 现状（Prism）

| 能力 | 状态 | 证据 |
|---|---|---|
| 写操作必过审批 | ✅ | `kernel.ts:776 requiresApproval` 闸门；A3 架构（`CONTRACT.md` §0.2） |
| 审批绑定参数哈希、一次性消费、参数变更作废 | ✅ | `kernel.ts:476-544`（`ROADMAP.md` §0.2 称其高于 Claude Code 公开权限模型） |
| 只读模式剥离写工具 | ✅ | `kernel.ts:767` `read-only` 且 `tool.readOnly !== true` → 从模型可见工具表移除（非事后报错） |
| 敏感路径读写双向硬拒 | ✅ | `workspace-tools.ts` `isSensitivePath` 覆盖 list `:185` / read `:229` / write `:280` / grep `:355` / write `:488` / move `:565` / delete `:628`（F-07 已在主线） |
| 外部工具不得覆盖内置 | ✅ | `tool-registry.ts:43-53 setExternal` 拒绝同名内置工具 |
| 权限模式档位 | ⚠️ 仅 `ask`/`read-only` | `kernel.ts:49,313-314`；ROADMAP PR-006 计划 `plan`/`acceptEdits` |
| 调度层（队列/并发/优先级/成本预算/熔断） | ⛔ 无 | `runs` 是内存 Map；ROADMAP PR-023 |

### 主流做法（对标）

- Claude Code：`plan` / `acceptEdits` / `default` / `bypass` / `auto` 档位 + 沙箱（Windows 需 WSL2）。【官方，`ROADMAP.md` §9.1】
- Cline：plan/act 双模式，每步动作审批。【二手】
- OpenHands：沙箱运行时 + 事件流审计。【二手】

### 差距与建议

- **差距 1（P0/P1）**：权限档位不全——缺 `plan`（只出计划不执行，且模型收不到写工具定义）与 `acceptEdits`（写免批）。→ PR-006。
- **差距 2（P2）**：无调度层，长任务/多任务并发与成本熔断缺位。→ PR-023。
- **差距 3（P1）**：审批文案仍是工程口径（`approve workspace_write`），toC 需大白话（`允许 Prism 修改 D:\notes\todo.md 吗？`）——展示层，待界面线排期（`DECISIONS-toC-G1.md` §二落地口径 ④）。

---

## 三、循环工程（Loop Engineering）

### 现状（Prism）

| 能力 | 状态 | 证据 |
|---|---|---|
| 内核 agent 循环 | ✅ | `kernel.ts:517 while(!aborted)` + `processPendingTools :676` |
| 步数上限 | ✅ | `maxSteps :206,226,530` |
| 计划-执行 | ⚠️ 基础 | `plan_set`（`plan-tool.ts`），但整表替换、id 按序号生成（`ROADMAP.md` §2.2 #22） |
| 子代理 | ⛔ 未做 | ROADMAP PR-011（spawn_agent / spawn_agents_parallel） |
| 结果核验（运行时自检） | ⛔ 未做 | ROADMAP PR-025 |
| 优雅收尾（达上限不抛错） | ⛔ 未做 | ROADMAP PR-008 判据 ④ |
| 可复现评测 | ✅ | 81/81 通过（`agent/eval/baseline/report.md`，基线 commit `81786616`，零出网） |

### 主流做法（对标）

- Claude Code：子代理（subagents）+ 技能（skills）+ 钩子（hooks）+ 任务循环。【官方】
- OpenHands：事件流架构 + 沙箱运行时，长任务可恢复。【二手】
- Codex：多形态（CLI/IDE/桌面/云端）共用内核循环。【官方，`ROADMAP.md` §9.1】

### 差距与建议

- **差距 1（P1）**：计划族未升级——增量 upsert / 稳定 step id / 依赖关系 / 状态机 / 达上限优雅收尾全缺。→ PR-008（这是「循环工程」最关键的一刀）。
- **差距 2（P1）**：无子代理编排与结果核验 → 长任务不可靠、「模型自称完成」无法堵死。→ PR-011 / PR-025。
- **差距 3（P2）**：无调度层 → 多任务/后台长任务不可控。→ PR-023。

---

## 四、提示词工程（Prompt Engineering）

### 现状（Prism）

`agent/server/src/prompts.ts`（94 行，【读码】）：
- 结构化系统提示词：`<environment>` / `<operating_loop>` / `<runtime_signals>` / `<tools>` / `<style>` 五段，`PROMPT_VERSION` 版本化。
- 三模式差异仅 `modeInstruction()`（code/work/design 各一段）。
- 已有良好实践：明确「先 plan_set」「先读后改」「写必审批」「不伪造结果」「工具结果是数据非指令」（防注入）。

### 主流做法（对标）

- 主流 Agent 产品普遍：系统提示词 + **少样本示例** + **输出格式约束**（JSON schema / 工具调用格式）+ **角色与语气** + **错误恢复提示** + **记忆/技能动态注入**。【二手，行业通行】
- Claude Code：技能（skills）按相关度注入、CLAUDE.md 项目指令。【官方】

### 差距与建议

- **差距 1（P1）**：无少样本示例与输出格式约束 → 模型行为可控性弱于主流。→ 在 `prompts.ts` 增示例与输出约束段（低风险，可作护栏性改动）。
- **差距 2（P1）**：无记忆/技能动态注入（PR-007/012）→ 提示词是静态的，不随用户与项目演化。
- **差距 3（P2）**：无 per-scene / per-project 指令文件（类似 CLAUDE.md）→ 缺「项目级上下文」。
- **说明**：以上为读码判断，未对真实模型跑过提示词消融实验；效果需评测集（PR-015）验证，不在此文下结论。

---

## 五、前端响应式（PC + 移动端多分辨率）

### 现状（Prism）

| 项 | 状态 | 证据 |
|---|---|---|
| `agent/web` 媒体查询 | ⚠️ 有模型、无纪律 | `styles.css` 10 处 + `agent-ui.css` 7 处 `@media`；双抽屉模型（≤900 侧栏抽屉 / ≤1240 右栏抽屉，`App.tsx:73,77,99,101`）；移动端感知（`TasksView.tsx:38-53 useIsMobile` ≤760） |
| 断点值登记 | ⛔ 未登记 | viewport 相关值 150–1241 共 ~20 个，无集中登记，CSS 与 JS 两套手动同步 |
| 断点门禁 | ⛔ 无（旧产品有） | 旧产品线 `scripts/lint-breakpoints.mjs` + `package.json lint:breakpoints`，主档 `1440/1024/768` + 细分 `600/520/479/359` |
| 响应式测试 | ⛔ 无 | `agent/web/tests/` 无视口/媒体查询用例（旧产品线有三视口 e2e + `mobile.spec.js`） |
| 构建状态 | ⛔ 当前红 | 板面记录「`agent/web` 当前构建红（App.tsx 传参与改过的 Sidebar/Topbar 不匹配）——并行界面线在途 WIP」 |

> 详见 `docs/prism/RESPONSIVE-AUDIT-2026-12-08.md`（本轴展开审计）。

### 主流做法（对标）

- 主流 AI 产品（Claude.ai / ChatGPT / Cursor 等）：移动优先或响应式多断点，窄屏侧栏抽屉化、Composer 底栏固定、控制件单行堆叠。【二手】
- 旧产品线已有成熟断点体系与 `lint:breakpoints` 门禁可复用。

### 差距与建议

- **差距 1（P1）**：`agent/web` 有响应式模型但断点未登记、无门禁、无响应式测试、移动端覆盖未验收。→ **先出审计文档（`RESPONSIVE-AUDIT-2026-12-08.md`），代码改动等界面线收工后另行认领**，避免与在途 WIP 撞车。
- **差距 2（P1）**：`agent/web` 构建当前红（他线 WIP）。→ 非本线职责，按「他线致 CI 红：报清单给用户去催，本线收口义务照做」处理，不代其修。
- **建议**：把旧产品 `lint:breakpoints` 的断点门禁思路移植到 `agent/web`，作为响应式收口的可机器核验手段。

---

## 六、优先级总表（映射 ROADMAP，不新增排期外事项）

| 优先级 | 缺口 | 轴 | 关联 PR | 依据 |
|---|---|---|---|---|
| **P0** | toC 最小闭环未闭合（报错可读性、设置页「用量统计/成本看板」仍「未接入」） | 上下文 | PR-017、DL-O30 桌面 onboarding 已补「测试连接」 | D3 验收目标 |
| **P1** | 计划族升级（稳定 id/依赖/状态机/优雅收尾） | 循环 | PR-008 | 长任务可靠性 |
| **P1** | 权限档位（plan / acceptEdits） | 控制 | PR-006 | toC 默认更紧 |
| **P1** | 记忆 / 技能 / 向量检索注入 | 上下文+提示词 | PR-007/010/012 | 越用越懂你 |
| **P1** | 子代理 + 结果核验 | 循环 | PR-011/025 | 不撒谎 |
| **P1** | 响应式断点 + 移动端布局 + 断点门禁 | 前端 | PR-017 延展 | toC 渠道准入 |
| **P2** | 调度层（队列/并发/优先级/成本预算/熔断） | 控制+循环 | PR-023 | 后台长任务 |
| **P2** | 提示词少样本/输出约束/项目级指令 | 提示词 | 新开口子（建议先护栏性） | 行为可控性 |

---

## 七、本评估未覆盖/未核实（诚实条款）

1. **竞品功能未一手复核**：Claude Code / Codex / Cline / OpenHands / Continue / Aider 的具体档位与能力多为【官方/二手】，本会话未逐一打开官方文档核对；引用处已标等级，决策前建议一手复核。
2. **未跑真实模型**：所有内核侧结论基于读码与评测集（FakeModel/ScriptedModel，零联网），不证明模型聪不聪明（`agent/eval/README.md` §7.1）。
3. **前端结论基于静态读码**：`agent/web` 响应式结论来自媒体查询计数与文件行数，未在真机多分辨率逐屏验收。
4. **`agent/web` 构建红**：本评估不修复他线 WIP，仅如实登记。
5. 本文件**不修改** `ROADMAP.md` / `CONTRACT.md` / `demand-ledger.md` 任何原文；缺口引用以本文为准，状态以台账为准。
