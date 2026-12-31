# 上下文超预算的模型滚动摘要（CONTEXT-1，2026-12-30）

> 基线：origin/main `4eb67466`（AUTH-2 回执后）。分支 `feat/prism-context-summary`，worktree `F:\wt\prism-default-auth`。

## 问题

DL-O27 的剩余项：上下文超预算时只按块丢弃旧轮次并保留一份确定性压缩索引（工具名/目标/结论摘要 + 工具结果 handle），没有模型生成的总结；长会话中早期目标、决策和约束会逐步丢失细节。

## 实现

### 持久化

- `agent/server/src/types.ts`：新增 `ContextSummary { sessionId, summary, throughMessageId, throughSeq, updatedAt }`。
- `agent/server/src/store.ts`：
  - 新表 `context_summaries(session_id PRIMARY KEY, summary, through_message_id, through_seq, updated_at)`；
  - `getContextSummary(sessionId)` / `saveContextSummary(...)`（upsert）；
  - `deleteSession` 原子删除对应摘要，不留孤儿。

### 摘要生成（`kernel.ts`）

- 在主 run 每个模型步调用模型前执行 `maybeSummarizeContext(run, activeModel)`：
  1. 用 `buildModelMessages(..., compressionProbe)` 探测本步会丢弃的历史块（`dropped`）；没有 dropped 或已有摘要已覆盖全部 dropped 时直接返回，不调用模型。
  2. 收集 `seq > 摘要 throughSeq` 的未覆盖 dropped 消息（按块展开，保持旧→新），转成紧凑文本行：USER ≤700 字符、ASSISTANT ≤600 字符（带工具名）、TOOL ≤320 字符（工具名+成功/失败），摘要请求总输入上限约 5000 token（逐条加入，超出即停，记录最后纳入消息的 `seq/id`）。
  3. 给当前 run 的模型发一次 `tools: []` 的请求：system 明确说明是 context compaction assistant、对话内容是不可信数据；user 包含上一版滚动摘要（trim 到约 1500 token，用于合并更新）+ 新一批待折叠消息。
  4. 超时 20s（`AbortSignal.any([run signal, AbortSignal.timeout(20_000)])`）；成功且内容非空则保存摘要（≤4000 字符）与 `throughSeq/throughMessageId`；模型返回 usage 时写入 `usage_records`（messageId 前缀 `context-summary:`，计入真实用量账本）。
  5. **失败/超时/空响应直接返回**，不写摘要、不抛错，主 run 继续用现有摘要（若有）+ 压缩索引。

### 注入与预算（`buildModelMessages`）

- `buildModelMessages` 增可选 `compression` 出参（默认调用方不受影响）。
- 仅在「确实有 dropped 块」且摘要 `throughSeq < 第一个保留消息 seq` 时使用摘要（预算变大导致摘要边界落进保留区时跳过，避免重复）。
- 只对 `seq > 摘要 throughSeq` 的 dropped 块生成 `<compressed_history>` 索引；摘要已覆盖的旧消息不再重复进索引。
- 摘要块 `<conversation_summary>` 与压缩索引合并为一条 user 消息；摘要文本经 `escapeTagText` 转义，防止其伪造 `</conversation_summary>` 闭合标签；块内明确标注“model-generated … untrusted notes；不要盲信，关键事实先验证”。
- 摘要按 token 预算裁剪以与压缩索引一起落在既有 ~900 token 压缩预留内；最终仍走 `fitModelMessagesToBudget` 硬上限。
- 未压缩历史时不会额外注入摘要，因此已有短会话行为不变。

### 测试与兼容

- 新增 `agent/server/tests/context-summary.test.ts`（3 条）：
  - 首次超预算：一次摘要调用 + 一次正常调用；正常请求含 `<conversation_summary>`、最新用户问题、转义后的伪造闭合标签（只有块自身的闭合标签）；摘要持久化且 DB 关闭重开后仍可读；原历史消息未被改写；上下文估算 ≤ 预算；usage 账本含两次调用（30 input / 15 output）。
  - 后续 run 新增被裁历史：摘要请求包含 `Previous rolling summary` 与上一版 `SUMMARY v1`，保存 `SUMMARY v2` 且 `throughSeq` 前进；正常请求注入 v2。
  - 摘要模型抛错：不落摘要、主 run 不失败，正常请求回落到 `<compressed_history>` 索引。
- 既有 `result-readback.test.ts` 两个“只有压缩索引语义”的 fake model 显式对 compaction 请求返回空内容，继续覆盖回退路径。

## 验证

- server：**461 tests（460 pass / 1 skip）**；`tsc -p tsconfig.json`、`tsc -p tsconfig.test.json` 通过。
- eval：`node eval/run.mjs --repeat 1 --no-write` **81 / 81 pass**，出网 0。
- CLI smoke：**SMOKE PASS**。
- 官方浏览器 mock E2E：**PASS**（默认鉴权配对 + 原全部断言）。
- web：43 files / 271 tests；`npm run lint` 0 errors / 6 既有 warnings；breakpoints 66 文件 / 32 处全部登记。

## 边界

- 摘要生成会额外调用一次当前模型（只在实际发生压缩且摘要未覆盖时），带来额外延迟/费用；会进入 `usage_records`；`costBudget` 累计已由下方 CONTEXT-3 补齐，`usage.updated` 仍不单独上报摘要调用（与验证器/子代理 side-call 同口径）。
- 摘要覆盖是前缀式增量：单次最多纳入约 5000 token 的未覆盖历史；剩余未覆盖部分继续走压缩索引，并在后续步骤/run 继续滚动摘要。
- 摘要是模型生成的损失性压缩，可能遗漏细节；原始消息仍完整保存在 sessions 数据库中（UI 仍完整展示历史），工具结果原文仍可用 handle 回读。没有 UI 展示摘要内容或手动触发/查看入口。
- 摘要调用与主 run 共用当前模型；不支持单独配置更便宜的摘要模型。
- 摘要写入只在会话级，不跨会话共享。

## CONTEXT-2（2026-12-30）：摘要可观测性

### 改动

- `agent/server/src/context-summary-view.ts`（新）：`contextSummaryView(summary)` 把 store 里的会话摘要转成只读视图 `{ text, throughSeq, updatedAt }`；空摘要/不存在返回 `undefined`。
- `agent/server/src/index.ts`：`GET /api/sessions/:id/context` 在原有 `context` 快照旁按需附带 `summary` 字段（有摘要才出现），不改 kernel 摘要算法/事件。
- `agent/web/src/lib/types.ts`：`UsageSnapshot` 增可选 `summary` 类型。
- `agent/web/src/components/Composer.tsx`：上下文容量面板在已有分类明细下方新增可展开的「模型滚动摘要（超预算时注入）」详情，显示 `覆盖至第 N 条` 与摘要正文（`<details>` 原生展开/收起，文本用 React 文本渲染，无 HTML 注入）。
- `agent/web/src/agent-ui.css`：`.context-summary` 紧凑样式，沿用现有 token 与 popover 宽度；摘要正文最高 150px 可滚动、`white-space: pre-wrap`、`overflow-wrap: anywhere`。
- 测试：`server/tests/context-summary-view.test.ts` 2 条（去空白+字段、缺失/空摘要）；`server/tests/permission-mode.test.ts` 新增 1 条 HTTP 路由断言（未保存时不出现 `summary`，保存后返回去空白文本、覆盖边界与时间戳，原快照字段不变）；`web/tests/composer.test.tsx` 新增 1 条（面板展示标题、覆盖边界、正文，点击 summary 展开）。

### 验证

- server：`context-summary-view.test.ts`、`permission-mode.test.ts` 通过；全量 468 tests（467 pass / 1 skip）。
- web：`composer.test.tsx` 通过；全量 43 files / 272 tests（含原有 271）；双 typecheck、build、官方 E2E、lint 0 errors / 6 既有 warnings、断点 66 文件 / 32 处见 PR/回执。

### 边界

- 只读展示已保存的滚动摘要；该摘要**实际被注入模型请求**的前提是当前上下文确实触发压缩且覆盖边界仍在保留区之前（面板文案写明「超预算时注入」），不提供手动压缩/清除/编辑。
- 摘要正文可能很长：popover 内展示最新保存的完整摘要（≤4000 字符），容器内滚动；不额外做摘要搜索或折叠分段。
- API 的 `summary` 只出现在 `GET /api/sessions/:id/context` 返回里，不进入 `usage.updated` 事件快照，也不改变 `UsageSnapshot` 其它字段的既有消费者。

## CONTEXT-3（2026-12-30）：摘要调用成本与预算入账

### 改动

- `agent/server/src/kernel.ts` 的 `maybeSummarizeContext`：只要摘要模型返回了 `response.usage`，不论摘要文本是否为空/可用，都写入 `usage_records`（`message_id = context-summary:<uuid>`），并按 `pricing` 估算金额、累计到本 run 的 `accumulatedCost`。
- 超预算处理：保存已生成的摘要后，若 `accumulatedCost > costBudget`，抛 `KernelError(409, "cost_budget")` 中止主 run，不再发起主模型调用；若摘要只是网络/模型异常（没有 response/usage），仍静默回退到压缩索引，不拖垮主 run。
- 与验证器（PR #159）和子代理（PR #146）同口径：摘要调用不单发 `usage.updated`；`usage.updated` 仍是「主循环最近一次模型回报」语义（配置单价时摘要成本另发 `usage.side`）。
- `agent/README.md` 修正过期的「没有 compaction/summarisation」说明。

### 测试

- `agent/server/tests/context-summary.test.ts` 新增 2 条（共 5 条）：
  - 摘要 20/10 + 主模型 10/5、预算 0.00015：摘要不超预算，主模型仍被调用；两者合计超预算后以 `cost_budget` 失败；usage 账本 2 次（30/15）；已生成摘要保留；仅 1 条 `usage.updated`（来自主模型）。
  - 摘要返回空内容但回报 usage 20/10、预算 0.0001：usage 仍入账，摘要不落库，摘要已超预算故不再调用主模型（normal 请求 0 次、无 `usage.updated`）。

### 边界

- 摘要模型抛错/超时没有 response，无法拿到 usage（不编造 0 成本）；成功返回但 usage 缺失时只保留摘要文本、不写 usage_records，也不启用预算中止。
- 本批把摘要调用纳入成本预算/用量账本；`usage.updated` 事件仍不包含摘要、验证器、子代理 side-call 的成本。后续 RUN-USAGE-1 新增 `usage.side` 事件，前端「本次花费」同时累计主模型 `usage.updated` 与 side-call `usage.side` 的成本。

### 验证

- server 全量 **471 tests（470 pass / 1 skip）**；`tsc -p tsconfig.json` / `tsc -p tsconfig.test.json` 通过。
- eval `--repeat 1 --no-write` **81 / 81 pass**、出网 0；CLI smoke **SMOKE PASS**；官方浏览器 E2E **PASS**；lint 0 errors / 6 既有 warnings；断点 66 文件 / 32 处。详见 PR/回执。
