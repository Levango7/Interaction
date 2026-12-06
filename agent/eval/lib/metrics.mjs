/**
 * 指标采集与汇总。
 *
 * PR-015 §4.2 ① 点名 7 项指标。本文件对每一项给出三种状态之一：
 *   - `collected`        真采到了，数字来自本次跑分
 *   - `partial`          采到了替代口径，**不是**题目要的那个口径
 *   - `not-collectable`  采不到，写明原因
 *
 * 「采不到」与「采到了」在这里是两回事 —— 不用默认值冒充（`docs/prism/XINCHUANG-MATRIX.md` 验收纪律）。
 */

export function stats(values) {
  const list = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  if (list.length === 0) return { count: 0, mean: null, p50: null, p95: null, max: null, min: null };
  const sorted = [...list].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  return {
    count: sorted.length,
    mean: Number((sum / sorted.length).toFixed(3)),
    p50: pick(0.5),
    p95: pick(0.95),
    max: sorted[sorted.length - 1],
    min: sorted[0],
  };
}

/** 单题指标 —— 全部由 observation 推导，不额外打点。 */
export function caseMetrics(obs) {
  const toolCalls = obs.toolCalls.length;
  const toolFailed = obs.toolCalls.filter((call) => call.isError).length;
  const toolSucceeded = toolCalls - toolFailed;

  const failureCodes = {};
  for (const call of obs.toolCalls) {
    if (!call.isError) continue;
    const code = call.errorCode ?? "(no-code)";
    failureCodes[code] = (failureCodes[code] ?? 0) + 1;
  }
  for (const text of obs.runErrors) {
    const code = "run.failed: " + text;
    failureCodes[code] = (failureCodes[code] ?? 0) + 1;
  }

  const approvals = obs.approvals.length;
  const rejected = obs.approvals.filter((item) => item.status === "rejected").length;
  const approved = obs.approvals.filter((item) => item.status === "approved").length;

  const usage = obs.usageEvents.length
    ? obs.usageEvents[obs.usageEvents.length - 1]
    : null;

  return {
    steps: obs.steps,
    stepsPerRun: obs.stepsPerRun,
    runs: obs.runOutcomes.length,

    toolCalls,
    toolSucceeded,
    toolFailed,
    toolSuccessRate: toolCalls === 0 ? null : Number((toolSucceeded / toolCalls).toFixed(4)),
    failureCodes,

    approvals,
    approvalsApproved: approved,
    approvalsRejected: rejected,
    approvalRejectRate: approvals === 0 ? null : Number((rejected / approvals).toFixed(4)),

    /* 模型侧 usage：只有模型真的报了才有。脚本模型可以注入，但那只是管线验证。 */
    modelUsage: usage
      ? {
          inputTokens: usage.inputTokens ?? null,
          outputTokens: usage.outputTokens ?? null,
          totalTokens: usage.totalTokens ?? null,
        }
      : null,
    /* 内核侧估算：始终可得，但它是 estimateTokens 的粗估，不是模型侧真实占用。 */
    estimatedContextTokens: obs.contextSnapshot?.estimatedContextTokens ?? null,
    contextTokenBudget: obs.contextSnapshot?.contextTokenBudget ?? null,
    messagesInContext: obs.contextSnapshot?.messagesInContext ?? null,

    firstDeltaMs: obs.timing.length
      ? obs.timing[obs.timing.length - 1].firstDeltaMs
      : null,
    firstAssistantMs: obs.timing.length
      ? obs.timing[obs.timing.length - 1].firstAssistantMs
      : null,
    modelMs: obs.timing.flatMap((run) => run.modelMs),
    toolMs: obs.timing.flatMap((run) => run.toolMs),
    approvalWaitMs: obs.timing.flatMap((run) => run.approvalWaitMs),
    runTotalMs: obs.timing.reduce((sum, run) => sum + run.runTotalMs, 0),

    egressAttempts: obs.egress.length,
  };
}

function rate(numerator, denominator) {
  if (!denominator) return null;
  return Number((numerator / denominator).toFixed(4));
}

/**
 * 汇总 —— 只统计**实际跑过**的题（blocked 题不进分母）。
 */
export function summarize(results) {
  const executed = results.filter((item) => item.status === "runnable");
  const passed = executed.filter((item) => item.passed);
  const failed = executed.filter((item) => !item.passed);

  const toolCalls = executed.reduce((sum, item) => sum + item.metrics.toolCalls, 0);
  const toolSucceeded = executed.reduce((sum, item) => sum + item.metrics.toolSucceeded, 0);
  const toolFailed = executed.reduce((sum, item) => sum + item.metrics.toolFailed, 0);

  /* 只看「不期望任何工具失败」的题 —— 剔除题库故意制造的失败路径。 */
  const happyPath = executed.filter((item) => item.intentionalFailure !== true);
  const happyCalls = happyPath.reduce((sum, item) => sum + item.metrics.toolCalls, 0);
  const happySucceeded = happyPath.reduce((sum, item) => sum + item.metrics.toolSucceeded, 0);
  const happyFailed = happyPath.reduce((sum, item) => sum + item.metrics.toolFailed, 0);

  const failureCodes = {};
  for (const item of executed) {
    for (const [code, count] of Object.entries(item.metrics.failureCodes)) {
      failureCodes[code] = (failureCodes[code] ?? 0) + count;
    }
  }

  const approvals = executed.reduce((sum, item) => sum + item.metrics.approvals, 0);
  const approvalsRejected = executed.reduce(
    (sum, item) => sum + item.metrics.approvalsRejected,
    0,
  );

  const runs = executed.reduce((sum, item) => sum + item.metrics.runs, 0);
  const steps = executed.reduce((sum, item) => sum + item.metrics.steps, 0);

  const withUsage = executed.filter((item) => item.metrics.modelUsage !== null);
  const withDelta = executed.filter((item) => item.metrics.firstDeltaMs !== null);
  const withEstimate = executed.filter(
    (item) => typeof item.metrics.estimatedContextTokens === "number",
  );

  return {
    cases: {
      total: results.length,
      runnable: executed.length,
      blocked: results.length - executed.length,
      passed: passed.length,
      failed: failed.length,
      passRate: rate(passed.length, executed.length),
      failedIds: failed.map((item) => item.id),
    },
    toolCalls: {
      total: toolCalls,
      succeeded: toolSucceeded,
      failed: toolFailed,
      successRate: rate(toolSucceeded, toolCalls),
      /* 剔除「判据里就期望工具失败」的题之后的成功率 —— 更接近「内核正常路径是否可靠」。 */
      happyPath: {
        cases: happyPath.length,
        total: happyCalls,
        succeeded: happySucceeded,
        failed: happyFailed,
        successRate: rate(happySucceeded, happyCalls),
      },
    },
    failureTypes: {
      total: Object.values(failureCodes).reduce((sum, count) => sum + count, 0),
      distribution: Object.fromEntries(
        Object.entries(failureCodes).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
      ),
    },
    approvals: {
      total: approvals,
      rejected: approvalsRejected,
      rejectRate: rate(approvalsRejected, approvals),
    },
    steps: {
      runs,
      totalSteps: steps,
      avgStepsPerRun: runs === 0 ? null : Number((steps / runs).toFixed(3)),
      perCase: stats(executed.map((item) => item.metrics.steps)),
    },
    tokenUsage: {
      modelSideCoverage: rate(withUsage.length, executed.length),
      casesWithModelUsage: withUsage.length,
      casesWithKernelEstimate: withEstimate.length,
      kernelEstimateCoverage: rate(withEstimate.length, executed.length),
      kernelEstimate: stats(withEstimate.map((item) => item.metrics.estimatedContextTokens)),
      modelSide: stats(
        withUsage
          .map((item) => item.metrics.modelUsage?.totalTokens)
          .filter((value) => typeof value === "number"),
      ),
    },
    firstTokenLatency: {
      coverage: rate(withDelta.length, executed.length),
      casesWithDelta: withDelta.length,
      firstDeltaMs: stats(withDelta.map((item) => item.metrics.firstDeltaMs)),
      firstAssistantMs: stats(
        executed
          .map((item) => item.metrics.firstAssistantMs)
          .filter((value) => typeof value === "number"),
      ),
    },
    stepLatency: {
      modelMs: stats(executed.flatMap((item) => item.metrics.modelMs)),
      toolMs: stats(executed.flatMap((item) => item.metrics.toolMs)),
      approvalWaitMs: stats(executed.flatMap((item) => item.metrics.approvalWaitMs)),
      runTotalMs: stats(executed.map((item) => item.metrics.runTotalMs)),
    },
    egress: {
      attempts: executed.reduce((sum, item) => sum + item.metrics.egressAttempts, 0),
    },
  };
}

/**
 * PR-015 的 7 项指标逐项状态。
 * `reason` 一律写清「为什么采不到 / 采到的是什么口径」。
 */
export function metricCoverage(summary) {
  return [
    {
      metric: "token usage",
      status: "not-collectable",
      reason:
        "模型侧 usage 需模型在响应里回报。FakeModel（`agent/server/src/model.ts:279`）" +
        "的 complete() 从不返回 usage，`kernel.ts:459` 只在 `response.usage` 存在时才发 " +
        "`usage.updated` —— 因此 FakeModel 路径下 usage 恒缺。评测集用脚本模型注入 usage " +
        "只验证了「内核收到 usage 会正确合并并下发」这条管线，**不是**真实 token 消耗。",
      partial: {
        what: "内核侧估算上下文占用（`estimateTokens`，CJK 1 字≈1 token，其余 4 字符≈1 token）",
        coverage: summary.tokenUsage.kernelEstimateCoverage,
        stats: summary.tokenUsage.kernelEstimate,
      },
    },
    {
      metric: "工具调用成功率",
      status: "collected",
      reason: "口径：tool 消息里 isError=false 的条数 / tool 消息总条数。",
      value: summary.toolCalls.successRate,
      detail: summary.toolCalls,
    },
    {
      metric: "失败类型分布",
      status: "collected",
      reason:
        "口径：出错 tool 消息的 JSON `error` 字段取值计数 + `run.failed` 的 message 计数。" +
        "注意这是**内核已定义**的错误码分布，不代表真实模型会触发的失败分布。",
      value: summary.failureTypes,
    },
    {
      metric: "审批拒绝率",
      status: "collected",
      reason:
        "口径：status=rejected 的审批 / 审批总数。**基线失真**：拒绝与否由评测脚本的 " +
        "approvalPolicy 决定，不是用户真实决策 —— 它量的是「拒绝后内核行为是否正确」，不是「用户多久拒一次」。",
      value: summary.approvals.rejectRate,
      detail: summary.approvals,
    },
    {
      metric: "平均步数",
      status: "collected",
      reason:
        "口径：一次 run 内 `message.completed`（assistant）事件数 = 模型往返次数。" +
        "**基线失真**：脚本模型/FakeModel 的步数由题目脚本决定，不反映真实模型的规划能力。",
      value: summary.steps.avgStepsPerRun,
      detail: summary.steps,
    },
    {
      metric: "首 token 延迟",
      status: "not-collectable",
      reason:
        "需模型流式输出。FakeModel 不调用 `request.onDelta`，内核因此不发 `message.delta` " +
        "事件，无从测量。脚本模型可人为发 delta，但那验证的是「delta 事件管线」，不是真实 TTFT。",
      partial: {
        what: "首次 assistant 消息完成延迟（run.started → 首个 message.completed）",
        stats: summary.firstTokenLatency.firstAssistantMs,
      },
    },
    {
      metric: "每步延迟分解",
      status: "partial",
      reason:
        "可分解为「模型往返 / 工具执行 / 审批等待」三段墙钟，但：① 全部是**本地墙钟**，不含网络与排队；" +
        "② FakeModel 与脚本模型的模型段耗时接近 0，分解结果对真实模型没有参考价值；" +
        "③ 内核事件时间戳是毫秒级，同毫秒事件差为 0。",
      value: summary.stepLatency,
    },
  ];
}

/**
 * PR-015 判据「能回答『改一行平均几步、几秒、几分钱』」的可答性。
 */
export function answerability() {
  return {
    steps: {
      answerable: false,
      note:
        "「改一行平均几步」在**当前**能力下不可答：内核没有 `workspace_edit`（PR-005），" +
        "改一行只能整文件重写；题库里对应的题（`refactor-005-minimal-single-line-edit` 等）全部标 blocked。" +
        "因此本次基线**不给**这个数字 —— 给了就是拿整文件重写的步数冒充「改一行」。",
    },
    seconds: {
      answerable: false,
      note:
        "「几秒」需要真实模型延迟。FakeModel/脚本模型的模型段耗时接近 0，" +
        "本次只采到本地墙钟，不能当作真实耗时。",
    },
    cost: {
      answerable: false,
      note: "「几分钱」需要模型侧 token usage × 单价。token usage 不可采（见指标覆盖表），故不可答。",
    },
  };
}
