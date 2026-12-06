/**
 * 跑分中发现的问题。
 *
 * 纪律：**只记，不修**。所有条目都指向 `agent/server/src` 或 `docs/prism`，
 * 属于本次边界之外（CONTRACT §1.3：G1 未拍板，禁写新功能代码）。
 *
 * 每条带一个 `verify()`：跑分时现场核验证据是否仍然成立。
 * 核验不成立的条目会被丢弃并打印提示 —— 避免报告里躺着一句过期的话。
 */
import fs from "node:fs";
import path from "node:path";

import { repoRoot, serverSrc } from "./paths.mjs";

function read(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

const modelTs = () => read(path.join(serverSrc, "model.ts"));
const kernelTs = () => read(path.join(serverSrc, "kernel.ts"));
const roadmapMd = () => read(path.join(repoRoot, "docs", "prism", "ROADMAP.md"));

export const FINDINGS = [
  {
    id: "F-01",
    title: "ROADMAP §6/§9.1 关于 usage 与上下文裁剪的描述已过期",
    severity: "中（会让 PR 排期误判）",
    evidence:
      "`docs/prism/ROADMAP.md` §9.1 写「`agent/server/src/model.ts` 发 `include_usage` 但 `parseStream` 不解析，`types.ts:160` 的 `usage` 恒 undefined」，" +
      "§6「上下文合规率」当前基线写「0%（按条数截断，`kernel.ts:600-618`）」。" +
      "实测代码里 `model.ts` 已有 `readUsage()` 并在 `parseStream` / `parseJsonResponse` 中解析；" +
      "`kernel.ts` 的 `buildModelMessages` 已同时施加「条数上限 + token 预算」并按块裁剪，" +
      "且在 `response.usage` 存在时合并下发 `usage.updated` 事件。",
    impact:
      "PR-002 的判据 ①②③ 在内核侧看起来已经落地，但路线图仍把它们记为未做；" +
      "按路线图排期会重复投入。**注意**：这只说明「内核侧已实现」，不代表「前端已显示真实数值」——" +
      "后者属 PR-002 判据 ④，本评测集未覆盖。",
    handling:
      "不改 `docs/prism/ROADMAP.md`（状态源与规划文件均超出本次边界）。" +
      "建议由内核线核对 PR-002 的实际完成度后修订 §6 与 §9.1。",
    verify() {
      const model = modelTs();
      const kernel = kernelTs();
      const roadmap = roadmapMd();
      const codeHasUsage = /export function readUsage/.test(model) && /readUsage\(json\.usage\)/.test(model);
      const codeHasBudget = /contextTokenBudget/.test(kernel) && /MESSAGE_OVERHEAD_TOKENS/.test(kernel);
      const roadmapStale = /usage` 恒 undefined/.test(roadmap) || /按条数截断/.test(roadmap);
      return codeHasUsage && codeHasBudget && roadmapStale;
    },
  },
  {
    id: "F-02",
    title: "FakeModel 结构上覆盖不到读类工具，演示/回归路径缺「先读后写」",
    severity: "低（能力边界，非缺陷）",
    evidence:
      "`agent/server/src/model.ts` 的 `FakeModel.complete()` 只有三个工具分支：`$ ` 前缀 → `shell_run`、" +
      "文本含「计划/plan」→ `plan_set`、文本含「写/write/create」→ `workspace_write`。" +
      "它**永远不会**发出 `workspace_read` / `workspace_list`，也**永不**返回 `usage` 或调用 `onDelta`。" +
      "本次跑分实测：FakeModel 腿的题里工具序列只出现过 `plan_set` 与 `workspace_write`。",
    impact:
      "系统提示词第 1 条写着「Use tools instead of guessing about files. Read before you write.」，" +
      "但演示模型无法示范「先读后写」；任何只用 FakeModel 的端到端回归都覆盖不到读路径，" +
      "也采不到 token usage 与首 token 延迟。",
    handling:
      "评测集用 `agent/eval/lib/scripted-model.mjs` 补齐（脚本模型不联网、工具序列由题目给定）。" +
      "是否给 FakeModel 增加读分支属 `agent/server/src`，超出本次边界，未改。",
    verify() {
      const model = modelTs();
      const start = model.indexOf("export class FakeModel");
      if (start < 0) return false;
      const body = model.slice(start);
      return (
        /class FakeModel/.test(body) &&
        !/workspace_read|workspace_list/.test(body) &&
        !/onDelta/.test(body) &&
        !/usage:/.test(body)
      );
    },
  },
  {
    id: "F-03",
    title: "只读模式下写工具仍出现在模型可见工具表里（事后报错而非事前剥离）",
    severity: "低（CONTRACT §3.2 规则 2 已自述）",
    evidence:
      "`agent/server/src/kernel.ts` 的 `processPendingTools` 在 `run.permissionMode === \"read-only\"` " +
      "且 `tool.readOnly !== true` 时追加 `{\"error\":\"read_only_mode\"}` 工具消息；" +
      "而传给模型的工具清单来自 `this.tools.list()`，**没有**按 permissionMode 过滤。" +
      "本次跑分有一题（`write-003-readonly-mode`）实测到：模型确实收到了含 `workspace_write` 的工具表，" +
      "随后才被 `read_only_mode` 拒。",
    impact:
      "模型在只读会话里仍会尝试写工具并反复被拒，浪费步数与 token；" +
      "`docs/prism/CONTRACT.md` §3.2 规则 2 已把「从模型可见工具表中移除写工具」列为目标。",
    handling:
      "属 PR-006（权限模式）范围，超出本次边界，未改。评测集把当前行为固化为判据，改动后该题会红。",
    verify() {
      const kernel = kernelTs();
      return (
        /read_only_mode/.test(kernel) &&
        /tools: this\.tools\.list\(\)/.test(kernel)
      );
    },
  },
  {
    id: "F-04",
    title: "步数上限是抛错而非优雅收尾",
    severity: "低（ROADMAP PR-008 判据 ④ 已自述）",
    evidence:
      "`agent/server/src/kernel.ts` 的 `loop()` 在 `steps >= this.maxSteps` 时 `throw new KernelError(\"step limit reached\", 500, \"step_limit\")`，" +
      "由 `fail()` 落成 `run.failed`。本次跑分有一题（`recovery-013-step-limit`）实测：会话直接进 `failed`，" +
      "没有收尾总结，也没有把已完成的步骤标成 done。",
    impact:
      "用户看到的是失败而不是「做到第 N 步停下」；计划面板停在中间态。",
    handling:
      "属 PR-008（计划族升级）判据 ④，超出本次边界，未改。",
    verify() {
      return /step limit reached/.test(kernelTs());
    },
  },
  {
    id: "F-05",
    title: "plan_set 是整表替换且 step id 按序号生成",
    severity: "低（ROADMAP §2.2 #22 已自述）",
    evidence:
      "`agent/server/src/plan-tool.ts` 的 `invoke()` 用 `incoming.map((raw, index) => ({ id: \"step-\" + (index+1), ... }))` " +
      "整表重写，`ctx.updatePlan(steps)` 直接覆盖。本次跑分有一题（`contract-008-fakemodel-plan`）把 " +
      "`planStepIds: [\"step-1\",\"step-2\",\"step-3\"]` 固化为判据。",
    impact:
      "删掉中间一步会让后面所有 id 错位；计划无法增量更新，也无法被 `complete_step` 之类按 id 引用。",
    handling: "属 PR-008 范围，超出本次边界，未改。",
    verify() {
      return /id: "step-" \+ String\(index \+ 1\)/.test(
        read(path.join(serverSrc, "plan-tool.ts")),
      );
    },
  },
  {
    id: "F-06",
    title: "内核 100KB 工具参数上限比写工具自身 200KB 上限更紧，100–200KB 区间不可达",
    severity: "低（口径不一致，非安全缺陷）",
    evidence:
      "`agent/server/src/kernel.ts:52` 的 `MAX_TOOL_ARGUMENT_CHARS = 100_000` 在 `processPendingTools` 里先于工具的 zod schema 判定；" +
      "而 `agent/server/src/workspace-tools.ts:27` 的 `MAX_WRITE_BYTES = 200_000` 与 `writeSchema.content.max(200_000)` 允许更大的内容。" +
      "本次跑分 `write-010-args-over-kernel-cap` 实测：120KB 的写入被 `tool_arguments_too_large` 拒，" +
      "`write-011-args-over-tool-cap` 实测：210KB 也报同一个码 —— 工具自己的 `invalid_arguments` 在这条路径上永远不触发。",
    impact:
      "工具 schema 声明的 100–200KB 合法区间实际不可用；模型看到的错误码也无法区分「参数太大」与「参数结构不对」。",
    handling: "属 PR-003（工具契约 v2，统一错误码与上限）范围，超出本次边界，未改。",
    verify() {
      const kernel = kernelTs();
      const tools = read(path.join(serverSrc, "workspace-tools.ts"));
      return (
        /MAX_TOOL_ARGUMENT_CHARS = 100_000/.test(kernel) &&
        /MAX_WRITE_BYTES = 200_000/.test(tools) &&
        /tool_arguments_too_large/.test(kernel)
      );
    },
  },
  {
    id: "F-07",
    status: "fixed",
    fixedBy: "task #8 / 本批提交（用户 2026-12-05 授权，DL-O44）",
    title: "【已修复】写工具没有敏感路径闸门：读 .env 被拒，写 .env 却能覆盖",
    severity: "中（安全边界不对称）—— 用户 2026-12-05 授权修复，状态 fixed",
    evidence:
      "**原始实测（修复前）**：`agent/server/src/workspace-tools.ts` 里 `isSensitivePath()` 只在 " +
      "`workspace_list` / `workspace_read` 被调用；`workspace_write` 的 `invoke()` **没有**这道闸，" +
      "只做 `resolveWritable` 的越界/符号链接检查。`recovery-007-sensitive-path-write-not-blocked` 实测：" +
      "批准后 `.env` 被成功覆盖（`SECRET=original` → `SECRET=overwritten`）。" +
      "**修复后**：`workspace_write.invoke()` 在 `resolveWritable` 之后复用同一 `isSensitivePath()` 加闸，" +
      "命中抛 `ToolArgumentError(\"sensitive paths are not writable\")`（注册表兜成 `tool_failed`），" +
      "判据翻转为 `recovery-007-sensitive-path-write-blocked`：实测被拒、`.env` 保持 `SECRET=original`。",
    impact:
      "修复前 agent 可改写凭据文件（`.env` / `credentials.json` / `id_rsa` / `*.pem` / `*.key`），" +
      "而同一批路径在读侧被明确保护 —— 读写两侧敏感边界不一致。修复后两侧对齐，" +
      "写这类文件会在工具执行阶段被拒（审批仍会发生，审批卡上显示目标路径）。",
    handling:
      "用户 2026-12-05 明确授权修复（覆盖 CONTRACT §1.3 G1 禁令，team-lead 已登记 DL-O44）。" +
      "已在 `agent/server/src/workspace-tools.ts` 的 `workspace_write.invoke()` 加闸；" +
      "判据题 `recovery-007` 同批翻转（task #8 / commit `cdff0b8`）。" +
      "本条 verify() 现校验**修复是否到位**。",
    verify() {
      const tools = read(path.join(serverSrc, "workspace-tools.ts"));
      const writeStart = tools.indexOf("name: \"workspace_write\"");
      const writeBlock = tools.slice(writeStart);
      return (
        /isSensitivePath/.test(writeBlock) &&
        /sensitive paths are not writable/.test(writeBlock) &&
        /isSensitivePath\(requested\)/.test(writeBlock)
      );
    },
  },
  {
    id: "F-08",
    title: "HTTP 层静默丢弃非法 mode / permissionMode / reasoningEffort，内核的 400 校验不可达",
    severity: "低（契约层丢校验）",
    evidence:
      "`agent/server/src/index.ts` 的 `POST /api/sessions/:id/messages` 只在 `body.mode ∈ {code,work,design}` 时才透传 " +
      "`mode`，`permissionMode` 与 `reasoningEffort` 同理；非法值被直接丢弃。" +
      "而 `agent/server/src/kernel.ts` 的 `startRun` 对这三项都有显式 400 校验（`invalid_mode` / " +
      "`invalid_permission_mode` / `invalid_reasoning`）。本次跑分 `contract-013-invalid-mode-silently-ignored` 实测：" +
      "传 `mode: \"chaos\"` 得 202（run 正常起），不是 400。",
    impact:
      "客户端写错字段不会收到任何提示，会话按默认档位跑；内核里对应的三道校验在 HTTP 契约层是死代码。",
    handling:
      "属 `agent/server/src/index.ts`，超出本次边界，未改。" +
      "若要修，建议改成「非法值返回 400」而不是继续静默丢弃（内核已有现成错误码）。",
    verify() {
      const index = read(path.join(serverSrc, "index.ts"));
      const kernel = kernelTs();
      return (
        /body\.mode === "code" \|\| body\.mode === "work" \|\| body\.mode === "design"/.test(index) &&
        /invalid agent mode/.test(kernel)
      );
    },
  },
];

export function verifyFindings() {
  const kept = [];
  const dropped = [];
  for (const finding of FINDINGS) {
    let ok;
    try {
      ok = finding.verify() === true;
    } catch {
      ok = false;
    }
    if (ok) {
      /* 解构排除 verify 函数：它是现场核验用的，不能进 JSON 报告。 */
      const { verify: _verify, ...rest } = finding;
      kept.push(rest);
    } else {
      dropped.push(finding.id + " " + finding.title);
    }
  }
  return { kept, dropped };
}

export const LIMITATIONS = [
  "**模型不是真实模型**：`fake` 用内核自带 FakeModel，`scripted` 用 `agent/eval/lib/scripted-model.mjs`。" +
    "两者都零联网、零 API Key。因此本基线量的是**内核链路对不对**，不是**模型聪不聪明**；" +
    "步数、失败分布、延迟都不能外推到真实模型。",
  "**token usage 与首 token 延迟不可采**：FakeModel 不返回 usage、不发 delta（见 §3）。" +
    "脚本模型注入的 usage / delta 只验证事件管线，数字无业务含义。",
  "**「搜索」与「跨文件重构」两类题全部 blocked**：内核没有 `workspace_grep` 与 `workspace_edit`（PR-005）。" +
    "`workspace_write` 是整文件覆盖，无法验证「最小改动」，也没有内容检索能力定位全部调用点。" +
    "题库照实收录这些题并标 blocked，**没有**用整文件重写冒充通过。",
  "**符号链接相关路径已覆盖**（`write-017` / `018` / `019`）：Windows 目录 junction 无需特权即可创建（已实测），" +
    "据此建 junction 指向工作区外目录，覆盖 `resolveWritable` 的 `realTarget` 越界、`realAncestor` 越界、" +
    "`isSymbolicLink` 三条拒绝分支；三题实测均被拒、外部文件不落盘。",
  "**鉴权未覆盖**：本基线不设 `AGENT_AUTH_TOKEN`（契约 §2.1：未设时不鉴权）。" +
    "401/403 路径由既有的 `desktop/scripts/smoke-kernel.mjs` 覆盖，本评测集不重复。",
  "**零联网守卫射程已覆盖**（`contract-020`）：守卫从 `fetch` 扩展到 `http.request/get`、`https.request/get`、" +
    "`net.Socket.prototype.connect`；自证题真发非 loopback 的 http/https/net 意图，实测 5 次全被拦，" +
    "并真起 loopback server 证明不误伤。自证拦截记录与出网指标隔离，`egress.attempts` 仍为 0。",
  "**R5 只做到一半**：每题都有可追溯出处（内核测试 / 工具源码 / ROADMAP 判据 / 契约端点），" +
    "但题目全部来自工程任务，**不是**真实用户任务分布抽样。",
  "**http 腿只跑 FakeModel**：脚本模型不经 HTTP 暴露，因此读类工具的端到端 HTTP 覆盖缺失，" +
    "只能由 inproc 腿覆盖（inproc 用的是同一份内核源码与同一个 ToolRegistry）。",
  "**耗时数字非确定性**：全部是本地墙钟毫秒，来自内核事件时间戳，不含网络与排队；" +
    "同毫秒事件差为 0。两次跑分的确定性指纹不含任何耗时。",
];
