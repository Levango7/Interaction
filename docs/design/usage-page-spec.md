# 独立用量统计页 · 技术 Spec（Phase 1）

> 架构师：高见远 ｜ 日期：2026-12-10（锚点重锚于 4036984） ｜ 上游契约：`docs/design/usage-page-decisions.md`（PM 许清楚）
> 性质：只定契约，不写产品代码。**所有代码锚点以 `origin/main @ 4036984`（PR-012 技能注入 #45）为准**，不是当前 `feat/model-settings-subpage` 工作树（HEAD `bbd7f7b`，落后 origin/main **7 笔**：#39/#41/#42/#43/#44/#45 等；team-lead 给的行号来自陈旧树，本文已逐条用 `git show 4036984:<file>` 校正）。
> **重锚说明（v2）**：#45 只动了 `kernel.ts`（技能注入块 ~95-96、~1240-1275）、`store.ts`（+`skills` 表 ~388）、`types.ts`（+`Skill` 接口）。**usage 写入逻辑本身未变**，只是行号整体位移；`index.ts` 完全未变，鉴权门/context 路由锚点保留。详见 §11 重锚变更表。
> 红线沿用 DL-O27：**读不到就返回 undefined，宁可没有也不给假数**。本页只有两类合法数字：模型回报的真实 usage、明确标「估算」的内核计算值。

> **2026-12-10 20:59 顶置更正（以用户最新裁决为准）**：用量统计页归位设置页分类，
> 不再新增 `AppView "usage"`、侧栏「用量」或 App 主视图分支；`UsageView` 在
> `SettingsView` 的「数据与统计 → 使用统计」主区直接渲染。后端 `usage_records` /
> `GET /api/usage/summary` / 金额口径完全不变。下文 §5.5 与文件清单中旧的主视图路由
> 描述已被这一步取代，保留作历史记录，不再作为实现依据。

---

## 0. 实际使用的两条知识库规则（交主理人）

读完 6 篇后，本文**落地最重**的是这两条：

1. **`10-standards/spec-as-contract.md`** —— §2 自包含七要素直接决定本文结构：点名文件（§4/§5）、点名接口（§2/§3）、显式「不做」（§1.3）、版本锚定（§1.4）、内嵌已知坑（§6）、端到端验证（§7）。§5「规格以可执行验证收尾」对应本文 A12 的真机取证。
2. **`40-architecture/data-modeling.md`** —— 建表六件套 + 纯日志表例外（§2.1）、`UNIQUE` 幂等键与 CHECK 约束（§2.2）、「不建无用索引」的四问法（§2.3）、只追加不回填的迁移边界（§2.4）。

另Reading（未计入两条主引用）：`70-delivery/data-migration.md` → §2.4 只 Expand 不回填；`20-quality/security-baseline.md` → §3 路由落在既有 auth 门之后、无新增越权面；`10-standards/mechanical-gates.md` → §6 门禁绑定项目已有 lint 执行器；`10-standards/context-engineering.md` → 本文只留指针与锚点，不整段驻留源码。

---

## 1. 目标、边界与版本锚定

### 1.1 要解决的问题
内核现状：真实 token 只在 `kernel.ts:333` 的 `Map<sessionId, UsageSnapshot>`（`lastUsage`）内存态与 `useAgent.usageStats`（会话内存态，刷新/切会话清零）；没有跨会话持久聚合，没有缓存字段。要做的是**跨会话累计的真实 token + 复用 #38 单价链的估算金额 + 对内核不提供的指标诚实标注**，以独立页替代设置页用量子页。

### 1.2 本轮范围
纳入：所有会话经主 agent 循环回报 usage 的模型调用——输入 token、输出 token、合计（标 ≈）、请求数、估算金额。
口径：真实 token 只认 `response.usage`（经 `readUsage` 归一）；`contextSnapshot` 的 `estimatedContextTokens` / `breakdown` 是字符估算，**不得进入本页任何字段**。

### 1.3 明确不做（out-of-scope，逐条带理由）
1. **缓存命中率 / 缓存写入 / 缓存命中 / 新增输入细分**——`ModelResponse.usage` 无这些字段（见 §6 坑 1），编造即违反 DL-O27；只显示指标名 +「当前内核不提供」，无数字。
2. **按天 / 按模型 / 按会话的明细与趋势图**——聚合 API 只做总量 + 调用次数（OPEN-3 已定）。
3. **金额落库 / price snapshot**——见 §2.5，金额实时重算，DB 只存整数 token。
4. **verifier / audit 模型的调用计数**——`kernel.ts:1853` 的 `verifier.complete` 目前未走 `readUsage`，拿不到已归一的 usage；强行计数等于估算，违反红线。见 §2.2 非目标说明。
5. **改单价配置 / 改 Composer 金额链 / 改 `contextSnapshot`**——单价是 #38 的 env 配置；金额链属 Composer；本页只是新增消费者，不动上游。
6. **云同步 / 跨设备一致**——OPEN-2 已定只在本机持久。

### 1.4 版本锚定（按这些版本写，别按通用印象写 API）
- 运行时 Node `>=22.13.0 || >=24`；数据库 `node:sqlite` 的 `DatabaseSync`（`store.ts:4`），WAL + `foreign_keys=ON`（`store.ts:453-454`），**无外部 ORM**。
- Server：TypeScript 5.9、tsx 4.20、node:test（`agent/server/package.json`）。
- Web：React 19.2、Vite 7.2、Vitest 5.1、TypeScript 5.9（`agent/web/package.json`）。
- 图标：项目唯一的 SVG 图标库 `agent/web/src/components/Icon.tsx`（`IconName` 联合类型，`gauge` 已有），**全项目不混用第二套图标库、不用 emoji 当功能图标、不做紫→粉渐变、不写占位文案**。

### 1.5 术语三行（人话 / 决定 / 代价）
```
[术语] 真实用量 / 请求数
[人话] 模型自己回报的 in/out token，和「成功回报了用量的模型调用」次数
[决定] 落 usage_records 表，按 response.usage 归一后写；失败/无 usage 不写
[代价] 中：读取路径必须只信 usage，不能拿上下文估算补数，否则口径崩

[术语] 估算金额 / price snapshot
[人话] 用 token 乘用户自己填的单价算出来的"大概多少钱"，不是供应商账单
[决定] 不存金额、不存单价快照；读取时用 #38 的 estimateCost 现场算
[代价] 低：函数只有一处；代价是改 env 单价后历史累计按新价重算（可接受，见 §2.5）

[术语] 当前内核不提供
[人话] 竞品截图里有、但我们模型回报里根本没有的缓存类指标
[决定] 显示指标名 + 「当前内核不提供」，没有数字位
[代价] 中：将来模型回报缓存字段才可能有真实值，要改模型协议

[术语] 跨会话持久
[人话] 关掉内核再打开，累计数还在，不像 #42 切个会话就清零
[决定] 写本机 SQLite（与会话同一 AgentStore/dbPath），不进云同步
[代价] 高：数据结构一开始就定死；后补会改所有写入点

[术语] 第二套数字口径
[人话] 设置页和新页各显示一份不一样的累计，用户不知道信哪个
[决定] 删除 useAgent.usageStats 的完整统计表达，设置页用量项改成跳转入口
[代价] 中：要与在途的 model-settings-subpage 改动协调（见 §8）
```

### 1.6 能力缝三角闭合（定义 / 实现 / 消费者 / 默认值 / 失败语义）
| 能力 | 定义 | 实现 | 消费者 | 默认值 | 失败语义 |
|---|---|---|---|---|---|
| 用量落库 | `AgentStore.recordUsage(input)` | `store.ts` 新增 `usage_records` + `INSERT OR IGNORE` | `kernel.ts:743` usage 块 | 无（只在有 usage 时写） | 写失败不影响模型调用本身；DUPLICATE 被幂等吞掉 |
| 用量聚合 | `AgentStore.getUsageAggregate()` | `store.ts` 一条 `COUNT/SUM` | `index.ts` 新路由 | 空表 → `modelCalls:0, hasUsage:false` | 读取异常 → 路由 500，不返回假 0 |
| 金额估算 | `estimateCost(usage, pricing)`（**已存在，#38**） | `pricing.ts:50-67` | 新路由（新消费者）+ Composer（旧消费者） | 无单价 → `undefined`，字段省略 | 半配单价 → `undefined`，不显示金额行 |
| 缓存指标说明 | 静态文案（非能力，无 provider） | `UsageView.tsx` 常量行 | 用量页展示 | 「当前内核不提供」 | 无数字，无 fallback |

> 没有「预留接口 / 未来可扩展」却无消费者的能力；缓存指标明确标注「本轮无 provider，静态文案」，不算孤儿能力。

---

## 2. 数据模型：`usage_records`

### 2.1 归属与介质
- **不是多租户产品**：这是本机单用户桌面工具，仓库里没有 user/tenant 体系。归属维度 = 本机 dbPath（`AgentStore` 构造参数，`index.ts:24`）。因此**不建 `tenant_id`**；`E09 越权` 门禁在此不适用（无跨用户数据），但新路由仍落在既有 auth 门之后（§3.4）。
- 一张纯追加事件日志表 → 按 `data-modeling.md` 的例外：**不需要 `version`、不需要 `deleted_at`**（只追加、不改不删）。

### 2.2 DDL（追加到 `store.ts` 的 `SCHEMA_STATEMENTS`，4036984 为 **307-441 行**，不是陈旧树的 158-246）
```sql
CREATE TABLE IF NOT EXISTS usage_records (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,  -- 内部键，不对用户展示
  message_id    TEXT    NOT NULL UNIQUE,            -- 幂等键：对应的 assistant 消息 id
  session_id    TEXT    NOT NULL,                   -- 溯源到会话；本轮不按会话聚合
  run_id        TEXT,                               -- 可空：非 run 触发的调用
  model         TEXT    NOT NULL,                   -- 实际出 usage 的模型名（activeModel.name）
  input_tokens  INTEGER NOT NULL CHECK (input_tokens  >= 0),
  output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
  total_tokens  INTEGER NOT NULL CHECK (total_tokens  >= 0),  -- = in + out
  created_at    INTEGER NOT NULL                    -- epoch ms（与全库一致），UTC 存储
)
```
- `message_id` 用 `kernel.ts:689` 的 `assistantId`（每次成功 `complete()` 后 `addMessage` 用的同一 id，4036984 为 `kernel.ts:736-742`），写入用 `INSERT OR IGNORE`，天然幂等（防 recovery 重放 / 重复 emit 造成重复计数）。
- **不存金额、不存单价快照**（§2.5）。
- **不存 `total_tokens` 的"供应商原值"**：`ModelResponse.usage` 本就没有 `totalTokens` 字段（`types.ts:246-249`，#45 后从 232-235 位移），所以 `total_tokens = input + output`；UI 的合计标「≈」并注明「合计 = 输入 + 输出」。

### 2.3 索引：本轮**不建索引**，并写清理由
四问法过一遍：查什么 → `COUNT(*)` + `SUM(*)` 全表聚合，无 WHERE；怎么排序 → 无 ORDER BY；区分度 → 不适用；写多读少 → 写一次/模型调用，读一次/开页。**任何索引都救不了全表 SUM，只会拖慢写入**。故 MVP 不建索引；若将来做按天/按模型筛选，再按需建 `(created_at)` / `(model, created_at)`，并跑 `EXPLAIN` 确认无 Seq Scan。

### 2.4 迁移与历史边界
- 采用 `data-migration.md` 的 **Expand-only**：`CREATE TABLE IF NOT EXISTS` 加到 `SCHEMA_STATEMENTS` 数组末尾（`store.ts:441` 的 `];` 之前；#45 已在 ~388 加 `skills` 表，追加位置在其后），随 `AgentStore` 构造自动建表（`store.ts:455-457`）。不改任何既有表、不删列 → 旧代码在新库上照常跑，无需 Migrate/Contract 阶段，无需 down 脚本（新表可安全保留）。
- **历史调用无法补录**：旧版 usage 只在内存 `lastUsage` / `usageStats`，DB 从未留存；`kernel.ts:747` 是所有真实 usage 的唯一出口，改代码之后的调用才会落库。页面必须诚实表达「统计从启用本功能起累计」，不能暗示含历史全部。
- 幂等：`message_id UNIQUE` + `INSERT OR IGNORE`（不是裸 `INSERT`）；重放同一消息 id 不会重复计数。
- RPO/RTO：用量是只读统计、非计费依据；写随 WAL 提交，RPO ≈ 最近一次未提交调用，RTO = 进程重启时间，复用现有 dbPath，**本轮不引入额外备份策略**。若业务方要求不可丢，需另立备份方案（超出本轮）。

### 2.5 金额：实时重算，不存 snapshot（结论 + 理由）
**结论：DB 只存整数 token；金额在读取时由新路由调用 `estimateCost(聚合usage, config.model.pricing)` 现场算。**

理由：
1. **单一真源**：#38 明确 `estimateCost`（`pricing.ts:50-67`）是唯一金额来源，单价来自 env（`readPricing`，`pricing.ts:31-41`），进程启动时读入 `config.model.pricing`（`config.ts:178,203`）并注入 kernel（`index.ts:122`）。存 snapshot = 引入第二份价格数据，必然与 #38 漂移。
2. **A4 数值一致**：A4 要求金额恰为 `in/1e6×Pin + out/1e6×Pout`。对聚合 token 调一次 `estimateCost` 精确得到该式；若逐行存 snapshot 再逐行算求和，不同行不同价时根本没有单一 Pin/Pout 可展示，A4 无法成立。
3. **不落浮点金额**：避开 E03（金额用浮点）与对账误差；DB 里只有非负整数 token 与 CHECK。
4. **金额本就是估算**：#38 已标 `estimated:true` +「以账单为准」，env 改价后历史累计按新价重算是可接受的语义修正；`readPricing` 半配即 `undefined`，新路由自动省略金额（A5），行为与 Composer 完全一致。
5. 代价（写给用户看）：改 env 单价并重启后，历史累计数会按新单价重算——这是"估算"，不是账单，可接受。若将来要冻结每次调用的估价，需加价格快照列并改聚合公式（那时 A4 要重新定义），属 v2。

### 2.6 Store 接口（点名签名）
```ts
// store.ts 新增方法，命名沿用 addMessage / getPlan / listNotes 的驼峰风格
recordUsage(input: {
  messageId: string; sessionId: string; runId: string;
  model: string; inputTokens?: number; outputTokens?: number;
}): void;                       // INSERT OR IGNORE，total = (in??0)+(out??0)

getUsageAggregate(): {
  modelCalls: number; inputTokens: number;
  outputTokens: number; totalTokens: number;
};                              // SELECT COUNT(*), SUM(in), SUM(out), SUM(total)
                                // 空表 → 全 0（路由再用 modelCalls 决定 hasUsage）
```
- 不变量：`readUsage`（`model.ts:82-92`）只在 input/output 至少一侧有数时返回对象（`model.ts:87`），故不会写入"两侧皆 0"的假记录——A1 由此在写入侧成立。

---

## 3. 聚合 API（本契约由架构师签发；后端可加「实现注记」，不得改字段）

### 3.1 端点
`GET /api/usage/summary` —— 全会话总量，无 session id（跨会话聚合，OPEN-2/3）。**无请求参数**（不做时间范围、不做按模型/按会话筛选）。

### 3.2 响应（成功，envelope 与全仓一致：`sendOk` → `{ok:true,data}`）
```json
{
  "ok": true,
  "data": {
    "summary": {
      "hasUsage": true,
      "inputTokens": 15200,
      "outputTokens": 3800,
      "totalTokens": 19000,
      "modelCalls": 7,
      "cost": {
        "currency": "¥",
        "input": 0.0304,
        "output": 0.0304,
        "total": 0.0608,
        "priceInputPerMillion": 2,
        "priceOutputPerMillion": 8,
        "estimated": true
      }
    }
  }
}
```
字段契约：
- `hasUsage:boolean` = `modelCalls>0`；空表时 `input/output/total/modelCalls` 皆 0、`hasUsage:false`、**无 `cost` 字段**。前端据此走空态，不显示"0 token 冒充真实用量"（A1/A11）。
- `totalTokens = input+output`，前端标「≈ 合计 = 输入 + 输出」（A3/A10）。
- `cost` 由 `estimateCost({inputTokens: aggregate.inputTokens, outputTokens: aggregate.outputTokens}, config.model.pricing)` 产出；**未配或半配单价 → 整个字段不出现**（A5），与 #38 一致。
- 金额行同屏必须有文案「估算，以供应商账单为准」（A4）。
- 缓存类指标**不在 API 里**：本页不返回任何 cache 字段，避免"假字段"。

### 3.3 错误码（沿用 `sendError`，不新造 code）
| 状态 | code | 场景 |
|---|---|---|
| 200 | — | 正常（含空态） |
| 401 | `unauthorized` | 未带/错 Bearer（由全局 auth 门处理，非本路由自判） |
| 500 | `internal_error` | `getUsageAggregate()` 读库异常；不降级成假 0 |

### 3.4 挂载点（精确锚）
`index.ts` 在 `if (!authorized(request))`（**427-430**）之后、`/api/sessions` 之前插入路由分支；紧邻现有 `context` GET 模式（**811-832**），但本路由无 path 参数。#45 **未改动 index.ts**，这两个锚点与 9fd2056 相同，无需位移。鉴权复用全局门，**不新增越权面**（security-baseline §一）。

### 3.5 替换 #42 `useAgent.usageStats` 的口径
- 新增 `UsageSummary`（§5.1）作为**唯一完整统计载体**的数据形状。
- **删除第二套口径**：`useAgent.ts` 的 `usageStats` state（origin/main 91-106）、`usage.updated` / `tool.completed` / `run.completed` 的累计分支（origin/main 468-501）、对外暴露（origin/main 815）全部移除；`types.ts` 的 `UsageStats`（origin/main 77-82）移除；`SettingsView` 的 `usageStats` prop（65-66）与 `usageStatus`（255-261）移除；`App.tsx` 的 `usageStats={agent.usageStats}`（121）移除。→ A7「无第二套数字口径」由删除实现，不靠"两边约定一致"。
- 注意：`usage.updated` **事件本身**（`kernel.ts:762` emit）保留不动，Composer/#42 的 `UsageSnapshot.estimatedContextTokens` 展示链不受影响；只删前端的累计 state。

---

## 4. 写入点（kernel 精确位置 + 触发条件）

### 4.1 插入位置
`agent/server/src/kernel.ts`，4036984 的 **747-763** 的 `if (response.usage) { ... }` 块内（#45 前为 743-759，**整体 +4 行、逻辑未变**）。在 `totalTokens` 算出（**753-754**）、`merged` 构造后（**760**）、`this.lastUsage.set(...)`（**761**）之前/之后均可，建议紧接 `emit`（**762**）之后追加一行：
```ts
this.store.recordUsage({
  messageId: assistantId,          // kernel.ts:689（#45 后不变），与本条 assistant 消息同 id → 幂等
  sessionId: run.sessionId,
  runId: run.id,
  model: activeModel.name,         // 实际出 usage 的模型，非 run.modelName（中途可能换模型）
  inputTokens: response.usage.inputTokens,
  outputTokens: response.usage.outputTokens,
});
```
`response.usage` 在 **704** 的 `activeModel.complete(...)` 成功返回后才有（#45 前为 700）；`assistantId`（689）与 `activeModel` 在该循环作用域内可见。`addMessage` 调用在 **736-742**。

### 4.2 触发条件与不写的情况
- 写：**仅当** `response.usage` 为真（747）且调用成功返回——即 A9 的"成功回报 usage 的模型调用次数"，与 `modelCalls = COUNT(*)` 同口径。
- 不写：调用失败（catch，4036984 **795**）、无 usage 回报（`readUsage` 返回 `undefined`）、被取消、`verifier.complete`（1853，未归一 usage）。
- **禁止**把 `contextSnapshot` 的 `estimatedContextTokens` / `breakdown`（4036984 `contextSnapshot` 定义在 **1926**，估算块 1926-1969）写进 token 字段——那是字符估算，不是真实 token。
- 写库失败不能影响模型调用结果：`recordUsage` 内部失败应记日志并吞掉（与现有 `store.ts:469-473` 的 ALTER 兜底风格一致，#45 前为 431-435），主链路不因此中断。

---

## 5. 前端接线

### 5.1 新增类型（`agent/web/src/lib/types.ts`）
```ts
export interface UsageSummary {
  hasUsage: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;      // = in + out，UI 标 ≈
  modelCalls: number;       // 口径文案与数字同屏：「模型调用 N 次」
  cost?: UsageCost;         // 复用现有类型；未配单价时字段不存在
}
```
web 侧 `UsageSnapshot` / `UsageCost`（`agent/web/src/lib/types.ts` 61-70 / 51-59，#45 未动 web 文件）**保持不动**（Composer 在用）。删除 `UsageStats`（77-82）。

> 注意区分同名文件：server 侧 `agent/server/src/types.ts` 的 `UsageSnapshot`（4036984 为 **275-285**）与 `UsageCost`（**265-273**）也保持不动——#45 只在其中新增了 `Skill` 接口（146），usage 相关接口未改字段，仅整体位移。

### 5.2 API 客户端（`agent/web/src/lib/api.ts`）
新增 `getUsageSummary(): Promise<{ summary: UsageSummary }>` → `request("/api/usage/summary")`，沿用现有 `request<T>` 的 Bearer / envelope / `ApiError` 语义（api.ts 52-75，#45 未动 web 文件）。**不要**复用 `getContextUsage`（224-235，那是按 session 的上下文估算，口径不同）。

### 5.3 Hook（`agent/web/src/lib/useUsageSummary.ts`，新增）
- `useUsageSummary()`：`useEffect` 挂载时 `getUsageSummary()`，带 `AbortController` 取消；返回 `{ summary, loading, error, reload }`。
- 默认值：`summary = null`、`loading = true`、`error = null`；成功后写 summary，失败写 error。
- 刷新：提供 `reload()` 供「刷新」按钮与真机取证后手动触发。
- 不接 `useAgent` 全局状态（用量与会话切换无关，避免再引入会话级口径）。

### 5.4 视图（`agent/web/src/components/UsageView.tsx`，新增）
- 真实 token 区：输入 / 输出（真实数）、合计（≈，脚注「合计 = 输入 + 输出」）、请求数（「模型调用 N 次」与 N 同屏，A9）。
- 金额区：仅当 `summary.cost` 存在才渲染，数字 +「估算，以供应商账单为准」（A4）；不存在则**整行不出现**，也不显示"未配置单价"提示（A5）。
- 缓存指标区：三~四行指标名 +「当前内核不提供」，**无数字位**（A8）；用文案说明"模型未回报，本页不估算"。
- 状态区见 §6。图标用 `Icon name="gauge"`（Icon.tsx 已锁定），无 emoji、无紫粉渐变、复用现有 CSS token。

### 5.5 入口与承载（20:59 更正后）
- `agent/web/src/lib/ui-types.ts`：`AppView` 联合类型**不加** `"usage"`；用量不是主导航视图。
- `agent/web/src/App.tsx`：**删除** `UsageView` import 与 `view === "usage"` 分支；设置页仍由 `view === "settings"` 早返回承载。
- `agent/web/src/components/Sidebar.tsx`：`navigation` 数组**不加** `{ view: "usage", label: "用量", icon: "gauge" }`；侧栏无「用量」。
- `agent/web/src/components/SettingsView.tsx`：import `UsageView`；非搜索态且 `activeCategoryId === "usage"` 时，在 `.settings-main` 主区直接渲染 `<UsageView demo={Boolean(health?.model.demo)} />`，并跳过设置页自己的主标题以避免双 h1；用量项不再 `onOpenView("usage")`，搜索命中时只在本设置页内切到该分类。
- 数据链不变：`UsageView` 继续走 `useUsageSummary()` → `GET /api/usage/summary`，`#38` 金额链继续复用 `estimateCost()`。

### 5.6 文件清单（点名，执行者照此改）
| 动作 | 文件 |
|---|---|
| 改 | `agent/server/src/store.ts`（DDL + 两方法） |
| 改 | `agent/server/src/kernel.ts`（4036984 的 747-763 块内加写库一行） |
| 改 | `agent/server/src/index.ts`（auth 门后加 GET 路由） |
| 改 | `agent/web/src/lib/types.ts`（+UsageSummary，−UsageStats） |
| 改 | `agent/web/src/lib/api.ts`（+getUsageSummary） |
| 改 | `agent/web/src/lib/useAgent.ts`（−usageStats 状态与累计） |
| 改 | `agent/web/src/components/SettingsView.tsx`（usage 分类主区直接承载 UsageView；−usageStats prop/usageStatus） |
| 改 | `agent/web/src/App.tsx`（−usage 分支与 UsageView import；−usageStats prop 传递） |
| 改 | `agent/web/src/components/Sidebar.tsx`（−nav 项；侧栏无「用量」） |
| 改 | `agent/web/src/lib/ui-types.ts`（−AppView "usage"） |
| 改 | `agent/web/src/agent-ui.css`（用量页样式，复用 token） |
| 新增 | `agent/web/src/lib/useUsageSummary.ts` |
| 新增 | `agent/web/src/components/UsageView.tsx` |
| 新增 | `agent/server/tests/usage-records.test.ts` |
| 新增 | `agent/web/tests/usage-view.test.tsx` |
| 改 | `agent/web/tests/settings-view.test.tsx`、`agent/web/tests/sidebar.test.tsx` |
| 新增 | `tests/e2e/usage-page.spec.js` |
| **禁止改** | `agent/server/src/pricing.ts`、`model.ts`（单价/readUsage）、`types.ts` 的 `ModelResponse.usage`/`UsageSnapshot`、`Composer.tsx`（#38 金额链）、`kernel.ts` 的 `contextSnapshot`、设置页内的模型设置单价字段 |

---

## 6. 内嵌已知坑（硬约束，事前避开）

1. **模型无缓存字段**：`ModelResponse.usage` 只有 `inputTokens?/outputTokens?`（4036984 `types.ts:246-249`）；`readUsage`（`model.ts:82-92`，#45 未动 model.ts）只归一 `prompt_tokens/input_tokens`、`completion_tokens/output_tokens`，**无 cache 字段**。→ 缓存指标只能「当前内核不提供」，不得造数。
2. **别拿估算冒充真实**：`kernel.ts:748` 用 `contextSnapshot` 补了 `estimatedContextTokens/breakdown` 到 `usage.updated` 的 `merged` 里；那是给 Composer 上下文面板的。新页只读 `usage_records`，不读 `merged` 的估算字段。
3. **陈旧行号（两次校正）**：team-lead 给的 158-246 / 82-92 / 497-514 / 799-819 来自落后工作树；本文锚点第一次校正到 9fd2056，#45 后又重锚到 **4036984**（store 307-441、kernel usage 747-763、lastUsage 333、index 811-832 / auth 427-430 未变）。实现者若按旧行号找代码会改错位置。
4. **在途改动冲突**：`git status` 显示 `SettingsView.tsx`（+813）、`App.tsx`（+60）、`agent-ui.css`（+489）等有未提交改动（model-settings-subpage 工作）；本文的 SettingsView/App 改动必须与这些改动的作者协调（§8）。
5. **工作树分支落后**：当前 HEAD `bbd7f7b` 落后 origin/main **7 笔**（含 #42/#43/#44/#45），且 4036984 的 `kernel.ts` 比 HEAD 多 **1194 行**、`store.ts` 多 **564 行**、`types.ts` 多 14 行。**在陈旧树上按本文改会丢掉 #42-#45 的代码**。先对齐到 **4036984** 再动手。
6. **鉴权门位置**：新路由若误放在 `authorized` 检查（index.ts:427-430，#45 未变）之前，会绕过 Bearer（security-baseline 头号事故）。必须放其后。
7. **`usageStats` 删除的连锁**：只删前端累计，不删 `usage.updated` emit；否则 Composer 的上下文面板失去数据源。
8. **不建无用索引**：全表 SUM 加索引只会拖慢写入（§2.3）；别"保险起见"建 `(created_at)`。

---

## 7. 状态与诚实标注（前端状态机）

| 状态 | 判定 | 页面表现 |
|---|---|---|
| 无用量 | `hasUsage === false` | 「暂无真实用量，统计自本功能启用起累计」；**不显示 0 token**，缓存区仍显示说明 |
| 有数据 | `hasUsage === true` | 真实 in/out + ≈合计 + 「模型调用 N 次」；金额按 §5.4 |
| 未配/半配单价 | `summary.cost === undefined` | 只显示 token；**无金额行、无"未配置单价"提示**（A5） |
| 离线 / 请求失败 | `error !== null` | 「无法连接内核，暂不显示用量」+ 重试按钮；不回调假 0 |
| 加载中 | `loading && !summary` | 骨架/加载态，不留白屏 |
| 演示内核 | `agent.health?.model.demo === true`（FakeModel 不回报 usage，`model.ts:279+`，故自然无数据） | 额外横幅「演示内核不产生真实模型调用，因此没有真实用量」 |
| 无会话 | 无 activeSession（聚合与会话无关） | 不影响总量；仅当 `hasUsage=false` 走无用量态，不额外造"无会话"假数 |
| 缓存类指标 | 恒定 | 指标名 +「当前内核不提供」，**无数字位**（A8） |

估算标记纪律：只有两种"带标记的数"——合计标「≈ 合计 = 输入 + 输出」，金额标「估算，以供应商账单为准」；上下文占用估算**不出现在本页**，避免 A10 的"估算与真实混为同一字段"。

---

## 8. 整合风险与建议处理顺序

### 8.1 最可能冲突的 3 个文件
| 文件 | 冲突来源 | 严重度 |
|---|---|---|
| `agent/web/src/components/SettingsView.tsx` | 未提交改动 +813 行（model-settings-subpage，含单价字段/子页导航）；本文要改 usage 项（516）、删 usageStats prop（65-66）/usageStatus（255-261） | 高：同一区域被两边改 |
| `agent/server/src/kernel.ts` | 4036984 比当前 HEAD 多 **1194 行**（#40/#43/#44 的 harness/记忆/笔记 + #45 技能注入）；本文写入点在 4036984 是 747-763，陈旧树上是 497-514 | 高：在旧树改会写进错误位置并丢功能 |
| `agent/server/src/store.ts` | 4036984 比 HEAD 多 **564 行**（notes/run_checkpoints/projects/workspaces + #45 的 skills schema）；SCHEMA_STATEMENTS 在 4036984 是 307-441，陈旧树 158-246 | 高：DDL 追加位置与迁移兜底会冲突 |
| `agent/server/src/types.ts` | #45 新增 `Skill` 接口（+14 行），usage 相关接口位移（ModelResponse.usage → 246-249） | 中：删除 web 侧 `UsageStats` 时别与 server 侧 `types.ts` 混淆 |

（次高：`App.tsx` 未提交 +60 行、`agent-ui.css` +489 行，与本文的 usage 分支/样式重叠。）

### 8.2 建议处理顺序
1. **先对齐基线**：把工作树 rebase/迁到 `origin/main @ 4036984`，保留在途 model-settings-subpage 改动；核对 §1.3 非目标仍成立。
2. **后端先行**（与 web 在途改动不冲突）：`store.ts` DDL + 两方法 → `kernel.ts` 写入一行 → `index.ts` 路由 → server 单测。
3. **web 数据层**：`types.ts` / `api.ts` / `useUsageSummary.ts`。
4. **新视图与路由**：`UsageView.tsx` / `ui-types.ts` / `App.tsx` usage 分支 / `Sidebar.tsx` / css。
5. **设置页入口最后做**：`SettingsView.tsx` 的 usage 项改入口 + 删 usageStats 链，**与在途改动作者确认后再动**，避免互相覆盖。
6. **测试与门禁**（§9）→ 真机取证（A12）→ 把发现的坑回写本文（living-spec）。

---

## 9. 测试与门禁（逐条映射 A1–A12）

### 9.1 测试与命令（项目已有执行器，直接调，别造新门禁）
- Server 单测：`agent/server/tests/usage-records.test.ts`（新增，node:test + tsx）
  `cd agent/server && npm test`（= `tsx --test tests/*.test.ts`）
- Web 单测：`agent/web/tests/usage-view.test.tsx`（新增）+ 改 settings-view/sidebar
  `cd agent/web && npm test`（= `vitest run`）
- Typecheck：`cd agent/server && npm run typecheck && npm run typecheck:test`；`cd agent/web && npm run typecheck && npm run typecheck:test`
- Lint（根）：`npm run lint`，另 `npm run lint:icons`、`npm run lint:tokens`、`npm run lint:empty-catch`、`npm run lint:server-idor`、`npm run lint:layers`
- E2E / 真机：`npm run e2e -- --project=desktop-1280x800`（playwright，`tests/e2e/usage-page.spec.js`）
- 门禁纪律：只跑覆盖本次改动的 lint 子集；失败即停或显式登记豁免；**汇报只贴真实输出**。仓库当前无 `scripts/gates/`，若团队要引入专家包门禁，Phase 3 先建并跑首次基线。

### 9.2 A1–A12 映射
| # | 验收点 | 落在哪条测试/检查 |
|---|---|---|
| A1 | 无 usage 不计入、不显示假 0 | server：无 usage 的假模型跑一轮 → `getUsageAggregate().modelCalls===0`；web：`hasUsage:false` 渲染空态且无 "0 token" |
| A2 | 跨会话重启仍在 | server：写入 in=100/out=50 → `store.close()` → 新建同 dbPath 的 `AgentStore` → 聚合仍 ≥100/≥50 |
| A3 | 显示 in/out，合计 = X+Y 标 ≈ | server：聚合 `totalTokens===in+out`；web：合计带「≈」与脚注 |
| A4 | 金额与 #38 数值一致 +「估算，以账单为准」 | server：给定 pricing，路由算出的 `cost.total === estimateCost(agg,pricing).total`；web：金额行同屏有该文案 |
| A5 | 无/半配单价 → 无金额行、无提示 | server：`readPricing` 半配 → `cost` 字段不存在；web：断言无金额行且无「未配置单价」 |
| A6 | 设置页分类主区承载同一完整统计，旧 #42 读数不再出现 | web：进入「使用统计」分类后 `usage-page` 可见、旧 `usage-estimated-cost`/`usage-cost-note`/`usage-no-price` 不存在 |
| A7 | 侧栏无「用量」、设置页直达用量页、无第二套口径 | web：sidebar 测试断言无「用量」；settings-view 断言点击搜索结果只切分类、`onOpenView` 未调用；grep 断言 `useAgent.ts` 无 `usageStats` |
| A8 | 缓存指标无数字、标「当前内核不提供」 | web：usage-view 测试断言缓存行有说明文案且无数字节点 |
| A9 | 请求数只数成功回报 usage 的调用，文案同屏 | server：N 次带 usage + M 次失败/无 usage → `modelCalls===N`；web：「模型调用 N 次」与 N 同屏 |
| A10 | 估算与真实分字段、估算带标记 | web：合计 ≈ 标记；本页不含 `estimatedContextTokens` 字段（类型层面断言） |
| A11 | demo/离线/无会话 → 诚实说明，不白屏/不假数 | web：三态各一条渲染断言（demo 横幅、error 重试、无用量空态） |
| A12 | 真机：真实调用 → 开页 + 刷新仍在，金额同 #38，截图无假数 | e2e `usage-page.spec.js`：配 env 单价 + 跑一次真实模型调用 → 打开用量页截图 → `page.reload()` 后 token/金额不变 → 与 Composer 金额同源比对 |

### 9.3 端到端验证步骤（规格收尾即验收，覆盖成功流 + 关键错误流）
1. 配 `AGENT_MODEL_PRICE_INPUT/OUTPUT`（合法两档）+ 真实 API key，启动内核（`dbPath` 临时目录）。
2. 发一条会回报 usage 的真实消息；确认 `usage_records` 新增一行（幂等键 = assistant id）。
3. 打开独立用量页 → 记录 in/out/合计/modelCalls/金额；截图取证点 ①。
4. `page.reload()` → 数字与刷新前一致（持久化生效）；截图取证点 ②。
5. 关键错误流：去掉单价重启 → 页面只剩 token、无金额行、无提示（A5）；截图取证点 ③。
6. 关键边界流：无 usage 的 demo 内核 → 空态 + demo 横幅（A1/A11）；截图取证点 ④。
7. 设置页 → 用量入口 → 落独立页，grep 确认无第二套 `usageStats`（A6/A7）。
8. 跑 §9.1 全套命令，全绿 + A1–A12 全过 + 回归零，才算本 Spec 交付完成；验证暴露的坑回写本文与 `docs/agent-board.md`。

---

## 10. 交付时必须附带（给用户看的三行）
```
[预算] 本页无首屏 JS 新增预算目标（复用现有 bundle）；API P95 目标：聚合 < 100ms（全表 SUM，数据量小）
[决策] 金额实时重算、不落库；单价仍由 #38 env 提供；鉴权复用全局 Bearer 门；用量只在本机持久
[风险] 缓存指标当前内核不提供（明示不造数）；历史调用无法补录（明示统计起点）；改 env 单价后历史累计按新价重算（估算语义可接受）
```

---

## 11. 重锚变更表（9fd2056 → 4036984，PR-012 技能注入 #45）

基线推进一笔。#45 实际 diff：`kernel.ts` +45/-?、`store.ts` +121、`types.ts` +14、新增 `skill.test.ts`。**与用量页相关的写入逻辑、契约、状态机均未改变**，只有行号位移。逐条对照如下（`index.ts`/`pricing.ts`/`config.ts`/`model.ts`/全部 web 文件 #45 未动，锚点保持 9fd2056 值）：

| 锚点 | 9fd2056（v1 Spec） | 4036984（本版） | 位移 | 逻辑变化 |
|---|---|---|---|---|
| `kernel.ts` `lastUsage` | 329 | **333** | +4 | 无 |
| `kernel.ts` `assistantId` | 685 | **689** | +4 | 无（§2.2/§4.1 幂等键不变） |
| `kernel.ts` `activeModel.complete` | 700 | **704** | +4 | 无 |
| `kernel.ts` `if (response.usage)` 块 | 743-759 | **747-763** | +4 | **无——写入点仍是块内 emit 后** |
| `kernel.ts` `totalTokens` 计算 | 749-750 | **753-754** | +4 | 无 |
| `kernel.ts` `lastUsage.set` | 757 | **761** | +4 | 无 |
| `kernel.ts` `emit usage.updated` | 758 | **762** | +4 | 无 |
| `kernel.ts` catch（失败不写） | 791 | **795** | +4 | 无 |
| `kernel.ts` `verifier.complete` | 1814 | **1853** | +39 | 无（仍不计入） |
| `kernel.ts` `contextSnapshot` 定义 | 1887 | **1926** | +39 | 无（仍禁用于真实 token） |
| `store.ts` `SCHEMA_STATEMENTS` | 278-403 | **307-441** | +29 | 头部 +4、表内 #45 加 `skills`（~388） |
| `store.ts` 构造建表循环 | 417-419 | **455-457** | +38 | 无 |
| `store.ts` ALTER 兜底 | 431-435 | **469-473** | +38 | 无（仍是吞异常的写法） |
| `store.ts` PRAGMA WAL/fk | 415-416 | **453-454** | +38 | 无 |
| `types.ts` `ModelResponse.usage` | 232-235 | **246-249** | +14 | 无（只 in/out，无 cache） |
| `types.ts` `UsageCost` | 251-259 | **265-273** | +14 | 无 |
| `types.ts` `UsageSnapshot` | 261-271 | **275-285** | +14 | 无 |
| `index.ts` auth 门 / context 路由 | 427-430 / 811-832 | **427-430 / 811-832** | 0 | 无（文件未动） |
| `pricing.ts` `estimateCost`/`readPricing` | 50 / 31 | **50 / 31** | 0 | 无（文件未动） |
| `model.ts` `readUsage` | 82 | **82** | 0 | 无（文件未动） |

**结论（给实现者）**：修正后的精确插入位置 = `agent/server/src/kernel.ts:762` 之后、`if (response.usage){}` 块（747-763）关闭前，调用 `this.store.recordUsage({ messageId: assistantId, sessionId: run.sessionId, runId: run.id, model: activeModel.name, inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens })`。`addMessage` 在 736-742，二者用的是同一个 `assistantId`（689 定义）。DDL 追加点 = `store.ts:441` 的 `];` 之前，位于 #45 的 `skills` 表之后。除此之外 §2–§10 的所有契约、字段、状态、门禁、验收映射不变。
