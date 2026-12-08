/**
 * 报告生成 —— `baseline/report.json`（机器可读）+ `baseline/report.md`（人读）。
 *
 * 两份报告同源：Markdown 是 JSON 的渲染，不含任何 JSON 里没有的数字。
 * 「不可测」与「测过了」在两份报告里都是两回事（XINCHUANG-MATRIX 验收纪律）。
 */
import { createHash } from "node:crypto";

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(source(value)).sort()) sorted[key] = canonical(value[key]);
    return sorted;
  }
  return value;
}

function source(value) {
  return value;
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

/** 单题的确定性指纹 —— **不含任何时间量**，因此同一 commit 跑两次必须完全一致。 */
export function caseFingerprint(result) {
  const files = {};
  for (const [rel, file] of Object.entries(result.observation.files ?? {})) {
    files[rel] = {
      exists: file.exists,
      bytes: file.bytes,
      sha256: file.content === null ? null : sha256(file.content),
    };
  }
  const eventCounts = {};
  for (const type of result.observation.eventTypes ?? []) {
    eventCounts[type] = (eventCounts[type] ?? 0) + 1;
  }
  return {
    id: result.id,
    status: result.status,
    passed: result.passed,
    failures: result.failures,
    sessionStatus: result.observation.sessionStatus,
    runOutcomes: result.observation.runOutcomes,
    steps: result.observation.steps,
    stepsPerRun: result.observation.stepsPerRun,
    toolCallNames: result.observation.toolCallNames,
    toolResults: result.observation.toolResults,
    toolErrorCodes: result.observation.toolErrorCodes,
    approvals: result.observation.approvals.map((item) => ({
      toolName: item.toolName,
      status: item.status,
      reason: item.reason,
    })),
    planStepTitles: (result.observation.planSteps ?? []).map((step) => step.title),
    eventCounts,
    deltaEvents: result.observation.deltaEvents,
    usageEventCount: result.observation.usageEvents.length,
    modelRequestCount: result.observation.modelRequests.length,
    modelSawTruncated: result.observation.modelRequests.some((r) => r.sawTruncated),
    httpStatuses: result.observation.http.map((item) => item.status),
    httpErrorCodes: result.observation.http.map((item) => item.errorCode ?? null),
    files,
    egress: result.observation.egress,
  };
}

export function suiteDigest(results) {
  const perCase = results.map(caseFingerprint);
  return {
    digest: sha256(JSON.stringify(canonical(perCase))),
    perCase: Object.fromEntries(perCase.map((item) => [item.id, sha256(JSON.stringify(canonical(item)))])),
  };
}

function fmt(value) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number") return String(value);
  return String(value);
}

function pct(value) {
  if (value === null || value === undefined) return "—";
  return (Number(value) * 100).toFixed(1) + "%";
}

function table(headers, rows) {
  const lines = ["| " + headers.join(" | ") + " |"];
  lines.push("| " + headers.map(() => "---").join(" | ") + " |");
  for (const row of rows) lines.push("| " + row.map((cell) => fmt(cell)).join(" | ") + " |");
  return lines.join("\n");
}

/**
 * 指标覆盖表的「本次值」列。
 * 只有**率**才按百分比渲染 —— 平均步数是计数不是率，早先这里把它格式化成了 182.8%，
 * 属于会误导人的渲染缺陷，故单独收口。
 */
function coverageValue(item) {
  if (item.status === "not-collectable") {
    return item.partial ? "仅替代口径" : "—";
  }
  if (item.status === "partial") return "见 §4.5";
  if (item.metric === "工具调用成功率") {
    const happy = item.detail?.happyPath?.successRate;
    return (
      pct(item.value) +
      (happy === null || happy === undefined ? "" : "（正常路径 " + pct(happy) + "）")
    );
  }
  if (item.metric === "平均步数") {
    return fmt(item.value) + " 步/run";
  }
  if (typeof item.value === "number") return pct(item.value);
  return "见 §4";
}

export function buildReport(input) {
  const {
    meta,
    library,
    results,
    summary,
    coverage,
    answerability,
    findings,
    limitations,
    determinism,
  } = input;

  return {
    schemaVersion: "prism-agent-eval/1",
    meta,
    library,
    determinism,
    summary,
    metricCoverage: coverage,
    answerability,
    cases: results.map((result) => ({
      id: result.id,
      title: result.title,
      category: result.category,
      status: result.status,
      harness: result.harness ?? null,
      model: result.model ?? null,
      source: result.source,
      blockedReason: result.blockedReason ?? null,
      intentionalFailure: result.intentionalFailure ?? false,
      passed: result.passed,
      failures: result.failures,
      checks: result.checks,
      toolSequence: result.observation.toolCallNames ?? [],
      metrics: result.metrics,
      notes: result.notes ?? [],
      fingerprint: sha256(JSON.stringify(canonical(caseFingerprint(result)))),
    })),
    findings,
    limitations,
  };
}

export function renderMarkdown(report) {
  const { meta, library, summary, metricCoverage, determinism, answerability } = report;
  const out = [];

  out.push("# Prism Agent Kernel —— 评测集基线报告");
  out.push("");
  out.push("> 本报告由 `agent/eval/run.mjs` 生成，**全部数字来自真实跑分**，不是估算。");
  out.push("> 机器可读同源版本：[`report.json`](./report.json)。");
  out.push("");
  out.push("## 1. 基线身份");
  out.push("");
  out.push(
    table(
      ["项", "值"],
      [
        ["基线 commit", "`" + meta.commit + "`"],
        ["分支", "`" + meta.branch + "`"],
        ["跑分时间（UTC）", meta.generatedAt],
        ["Node", meta.node],
        ["平台", meta.platform],
        ["内核版本（package.json）", meta.kernelVersion],
        ["内核版本（/api/health）", meta.healthVersion ?? "—"],
        ["模型", meta.modelNote],
        ["联网", meta.egressNote],
      ],
    ),
  );
  out.push("");
  out.push("### 可重复性");
  out.push("");
  out.push(
    "同一 commit 连续跑 **" +
      String(determinism.runs) +
      "** 遍，逐题确定性指纹（不含任何时间量）" +
      (determinism.identical ? "**完全一致**" : "**不一致**") +
      "。",
  );
  out.push("");
  out.push("- 第 1 遍指纹：`" + determinism.digests[0] + "`");
  if (determinism.digests[1]) out.push("- 第 2 遍指纹：`" + determinism.digests[1] + "`");
  out.push("- 指纹覆盖：判据结果、步数、工具序列、错误码、审批状态、计划步骤、事件计数、文件内容 sha256、HTTP 状态码、出网尝试。");
  out.push("- **不含**：任何延迟/耗时数字（这些标为非确定性，见 §4）。");
  if (!determinism.identical) {
    out.push("- 不一致的题：" + determinism.mismatches.join("、"));
  }
  out.push("");

  out.push("## 2. 结论摘要");
  out.push("");
  out.push(
    table(
      ["指标", "值"],
      [
        ["题库总数", library.total],
        ["其中 runnable", library.runnable],
        ["其中 blocked", library.blocked],
        ["PR-015 五类题数", library.pr015Total + "（runnable " + library.pr015Runnable + " / blocked " + library.pr015Blocked + "）"],
        ["本次通过", summary.cases.passed + " / " + summary.cases.runnable + "（" + pct(summary.cases.passRate) + "）"],
        ["失败题", summary.cases.failed === 0 ? "无" : summary.cases.failedIds.join("、")],
        ["工具调用总数", summary.toolCalls.total],
        ["工具调用成功率（含故意失败题）", pct(summary.toolCalls.successRate)],
        ["工具调用成功率（正常路径）", pct(summary.toolCalls.happyPath.successRate)],
        ["审批总数 / 拒绝率", summary.approvals.total + " / " + pct(summary.approvals.rejectRate)],
        ["平均步数（每 run）", fmt(summary.steps.avgStepsPerRun)],
        ["出网尝试", summary.egress.attempts],
      ],
    ),
  );
  out.push("");
  if (summary.cases.failed > 0) {
    out.push("> ⚠️ 有 " + String(summary.cases.failed) + " 道 runnable 题未通过，详见 §5 与 §8。");
    out.push("");
  }

  out.push("## 3. PR-015 七项指标覆盖");
  out.push("");
  out.push(
    table(
      ["指标", "状态", "本次值", "口径 / 采不到的原因"],
      metricCoverage.map((item) => [
        item.metric,
        item.status,
        coverageValue(item),
        item.reason,
      ]),
    ),
  );
  out.push("");
  out.push("**指标覆盖计数**：");
  const collected = metricCoverage.filter((item) => item.status === "collected").length;
  const partial = metricCoverage.filter((item) => item.status === "partial").length;
  const missing = metricCoverage.filter((item) => item.status === "not-collectable").length;
  out.push("");
  out.push(
    "- `collected` **" + String(collected) + " / 7**" +
      "；`partial` **" + String(partial) + " / 7**" +
      "；`not-collectable` **" + String(missing) + " / 7**。",
  );
  out.push(
    "- ROADMAP §6「指标覆盖」当前基线写的是 **0 / 7**；本次跑分实测为 **" +
      String(collected) + " / 7 完整采集 + " + String(partial) + " / 7 部分采集**。" +
      "这是**评测集自身**带来的覆盖，不等于内核能力提升 —— 内核侧该补的（模型 usage 透传、流式 delta）仍未变。",
  );
  out.push("");

  out.push("## 4. 汇总指标明细");
  out.push("");
  out.push("### 4.1 工具调用");
  out.push("");
  out.push(
    table(
      ["项", "值"],
      [
        ["总调用（含故意失败题）", summary.toolCalls.total],
        ["成功", summary.toolCalls.succeeded],
        ["失败", summary.toolCalls.failed],
        ["成功率（含故意失败题）", pct(summary.toolCalls.successRate)],
        ["—— 只看「不期望工具失败」的题 ——", ""],
        ["题数", summary.toolCalls.happyPath.cases],
        ["总调用", summary.toolCalls.happyPath.total],
        ["成功", summary.toolCalls.happyPath.succeeded],
        ["失败", summary.toolCalls.happyPath.failed],
        ["成功率（正常路径）", pct(summary.toolCalls.happyPath.successRate)],
      ],
    ),
  );
  out.push("");
  out.push(
    "> ⚠️ **含故意失败题的成功率不是内核质量指标**。题库里有相当一部分题**故意**让模型调不存在的工具、" +
      "传非法参数、读敏感路径、越界、被只读模式拒 —— 它们的期望结果就是失败。" +
      "所以分母里混着「设计上的失败」。正确读法是：" +
      "「内核对 " + String(summary.toolCalls.failed) + " 次失败的处理全部符合判据」，" +
      "而不是「内核 " + pct(1 - (summary.toolCalls.successRate ?? 1)) + " 的工具调用会失败」。" +
      "要拿真实成功率，得等接上真实模型后重跑。",
  );
  out.push("");
  out.push(
    "**正常路径成功率**（剔除判据里就期望工具失败的题）是 " +
      pct(summary.toolCalls.happyPath.successRate) +
      "（" + String(summary.toolCalls.happyPath.succeeded) + " / " +
      String(summary.toolCalls.happyPath.total) + "）。" +
      (summary.toolCalls.happyPath.failed === 0
        ? "正常路径上没有出现任何非预期失败。"
        : "正常路径上有 " + String(summary.toolCalls.happyPath.failed) + " 次非预期失败，需要逐题排查。"),
  );
  out.push("");
  out.push("### 4.2 失败类型分布");
  out.push("");
  out.push(
    "口径：出错 tool 消息的 JSON `error` 字段取值 + `run.failed` 的 message。共 " +
      String(summary.failureTypes.total) +
      " 次。",
  );
  out.push("");
  out.push(
    table(
      ["错误码 / 失败原因", "次数"],
      Object.entries(summary.failureTypes.distribution).map(([code, count]) => [code, count]),
    ),
  );
  out.push("");
  out.push(
    "> 本表合计 " +
      String(summary.failureTypes.total) +
      " 次，比 §4.1 的「工具调用失败 " +
      String(summary.toolCalls.failed) +
      " 次」多 " +
      String(summary.failureTypes.total - summary.toolCalls.failed) +
      " 次 —— 差额是 `run.failed` 条目（整条 run 失败，不对应任何一条 tool 消息）。",
  );
  out.push("");
  out.push("> 注意：这是**题目脚本触发的**失败分布，用来验证内核对每种失败的处理是否正确；");
  out.push("> 它**不是**真实模型会产生的失败分布。");
  out.push("");
  out.push("### 4.3 步数");
  out.push("");
  out.push(
    table(
      ["项", "值"],
      [
        ["run 总数", summary.steps.runs],
        ["模型往返总步数", summary.steps.totalSteps],
        ["平均每 run 步数", fmt(summary.steps.avgStepsPerRun)],
        ["每题步数 p50 / p95 / max", fmt(summary.steps.perCase.p50) + " / " + fmt(summary.steps.perCase.p95) + " / " + fmt(summary.steps.perCase.max)],
      ],
    ),
  );
  out.push("");
  out.push("### 4.4 token usage");
  out.push("");
  out.push(
    table(
      ["项", "值"],
      [
        ["模型侧 usage 覆盖", summary.tokenUsage.casesWithModelUsage + " / " + summary.cases.runnable + "（" + pct(summary.tokenUsage.modelSideCoverage) + "）"],
        ["内核侧估算覆盖", summary.tokenUsage.casesWithKernelEstimate + " / " + summary.cases.runnable + "（" + pct(summary.tokenUsage.kernelEstimateCoverage) + "）"],
        ["内核估算 p50 / p95 / max（token）", fmt(summary.tokenUsage.kernelEstimate.p50) + " / " + fmt(summary.tokenUsage.kernelEstimate.p95) + " / " + fmt(summary.tokenUsage.kernelEstimate.max)],
      ],
    ),
  );
  out.push("");
  out.push(
    "> 模型侧 usage 覆盖只有 " +
      String(summary.tokenUsage.casesWithModelUsage) +
      " / " +
      String(summary.cases.runnable) +
      " 题（" +
      pct(summary.tokenUsage.modelSideCoverage) +
      "）—— 缺口来自 **FakeModel 不返回 usage**，不是采集代码缺失。" +
      "那 " +
      String(summary.tokenUsage.casesWithModelUsage) +
      " 题是脚本模型人为注入 usage 的管线验证题，**数字无业务含义**。" +
      "内核侧估算覆盖 " +
      pct(summary.tokenUsage.kernelEstimateCoverage) +
      "，但它是 `estimateTokens` 的粗估，不是模型侧真实占用。",
  );
  out.push("");
  out.push("### 4.5 延迟（非确定性）");
  out.push("");
  out.push("> 以下全部是**本地墙钟毫秒**，来自内核事件时间戳，不含网络与排队。");
  out.push("> FakeModel / 脚本模型的模型段耗时接近 0，因此这些数字**不能**当作真实模型延迟。");
  out.push("> 两次跑分的指纹不含本节任何数字。");
  out.push("");
  out.push(
    table(
      ["分段", "样本数", "mean", "p50", "p95", "max"],
      [
        ["模型往返（每步）", summary.stepLatency.modelMs.count, summary.stepLatency.modelMs.mean, summary.stepLatency.modelMs.p50, summary.stepLatency.modelMs.p95, summary.stepLatency.modelMs.max],
        ["工具执行（每次）", summary.stepLatency.toolMs.count, summary.stepLatency.toolMs.mean, summary.stepLatency.toolMs.p50, summary.stepLatency.toolMs.p95, summary.stepLatency.toolMs.max],
        ["审批等待（每张）", summary.stepLatency.approvalWaitMs.count, summary.stepLatency.approvalWaitMs.mean, summary.stepLatency.approvalWaitMs.p50, summary.stepLatency.approvalWaitMs.p95, summary.stepLatency.approvalWaitMs.max],
        ["整 run", summary.stepLatency.runTotalMs.count, summary.stepLatency.runTotalMs.mean, summary.stepLatency.runTotalMs.p50, summary.stepLatency.runTotalMs.p95, summary.stepLatency.runTotalMs.max],
      ],
    ),
  );
  out.push("");
  out.push(
    "首 token 延迟：`message.delta` 覆盖 " +
      String(summary.firstTokenLatency.casesWithDelta) +
      " / " +
      String(summary.cases.runnable) +
      " 题；替代口径「首次 assistant 完成延迟」p50=" +
      fmt(summary.firstTokenLatency.firstAssistantMs.p50) +
      "ms / p95=" +
      fmt(summary.firstTokenLatency.firstAssistantMs.p95) +
      "ms。",
  );
  out.push("");

  out.push("## 5. 逐题结果");
  out.push("");
  out.push("### 5.1 runnable 题");
  out.push("");
  const runnable = report.cases.filter((item) => item.status === "runnable");
  out.push(
    table(
      ["id", "类别", "腿 / 模型", "结果", "步数", "工具序列", "失败判据"],
      runnable.map((item) => [
        "`" + item.id + "`",
        item.category,
        item.harness + " / " + item.model,
        item.passed ? "PASS" : "**FAIL**",
        item.metrics?.steps ?? "—",
        (item.toolSequence ?? []).join(" → ") || "—",
        item.failures.length ? item.failures.join(", ") : "—",
      ]),
    ),
  );
  out.push("");

  out.push("### 5.2 blocked 题（照实标注，未跑）");
  out.push("");
  const blocked = report.cases.filter((item) => item.status === "blocked");
  out.push(
    table(
      ["id", "类别", "标题", "为什么现在跑不了"],
      blocked.map((item) => ["`" + item.id + "`", item.category, item.title, item.blockedReason]),
    ),
  );
  out.push("");

  out.push("## 6. PR-015 判据可答性");
  out.push("");
  out.push(
    table(
      ["问", "可答", "说明"],
      [
        ["改一行平均几步", answerability.steps.answerable ? "是" : "**否**", answerability.steps.note],
        ["改一行平均几秒", answerability.seconds.answerable ? "是" : "**否**", answerability.seconds.note],
        ["改一行平均几分钱", answerability.cost.answerable ? "是" : "**否**", answerability.cost.note],
      ],
    ),
  );
  out.push("");

  out.push("## 7. 题目来源（R5）");
  out.push("");
  out.push("每题的 `source` 字段（`kind` + `ref` + `note`）见 `report.json` 的 `cases[].source`。");
  out.push("按来源类型统计：");
  out.push("");
  const byKind = {};
  for (const item of report.cases) {
    const kind = item.source?.kind ?? "(none)";
    byKind[kind] = (byKind[kind] ?? 0) + 1;
  }
  out.push(table(["source.kind", "题数"], Object.entries(byKind).map(([kind, count]) => [kind, count])));
  out.push("");
  out.push("> **R5 只做到一半**：题目出处可追溯（指向内核测试 / 工具源码 / ROADMAP 判据 / 契约端点），");
  out.push("> 但**没有**做到「题目分布贴合真实用户任务」—— 本基线的题目全部来自工程任务，不是用户任务抽样。");
  out.push("");

  out.push("## 8. 跑分中发现的问题");
  out.push("");
  if (report.findings.length === 0) {
    out.push("无。");
  } else {
    for (const finding of report.findings) {
      out.push("### " + finding.id + "　" + finding.title);
      out.push("");
      out.push("- **严重度**：" + finding.severity);
      out.push("- **证据**：" + finding.evidence);
      out.push("- **影响**：" + finding.impact);
      out.push("- **处置**：" + finding.handling);
      out.push("");
    }
  }
  out.push("");

  out.push("## 9. 已知限制");
  out.push("");
  for (const limitation of report.limitations) {
    out.push("- " + limitation);
  }
  out.push("");

  return out.join("\n") + "\n";
}
