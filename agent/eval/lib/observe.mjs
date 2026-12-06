/**
 * 观测构造 —— 把两个 harness 采到的原始数据整成同一份 observation，
 * 让 `assertions.mjs` 的判据对 inproc / http 两条腿完全通用。
 *
 * 这里的口径定义就是报告里指标的口径定义，README 里的「指标口径」一节照抄本文件的语义。
 */

const TERMINAL = new Map([
  ["run.completed", "completed"],
  ["run.failed", "failed"],
  ["run.cancelled", "cancelled"],
]);

function parseJson(text) {
  if (typeof text !== "string" || !text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * 按 run 切分事件流。
 *
 * 内核里 `message.created`（用户消息）与 `session.updated` 的 runId 是 undefined，
 * 所以不能只按 runId 分组 —— 这里按 `run.started` 开窗，窗口内的无 runId 事件归当前窗口。
 */
export function splitRuns(events) {
  const runs = [];
  let current = null;
  for (const event of events) {
    if (event.type === "run.started") {
      current = {
        runId: event.runId ?? null,
        startedAt: event.createdAt,
        events: [],
        outcome: "running",
        error: null,
        steps: 0,
      };
      runs.push(current);
    }
    if (!current) continue;
    current.events.push(event);
    if (event.type === "message.completed") current.steps += 1;
    const terminal = TERMINAL.get(event.type);
    if (terminal) {
      current.outcome = terminal;
      if (event.type === "run.failed") {
        current.error = String(event.payload?.message ?? "");
      }
    }
  }
  for (const run of runs) {
    if (run.outcome === "running") run.outcome = "waiting_approval";
  }
  return runs;
}

/**
 * 每步延迟分解 —— 全部用**内核侧时间戳**（`event.createdAt`），
 * 因此 http 腿的分解不含 loopback 传输与 SSE 分帧抖动。
 *
 * 分解依据是内核循环的顺序性（`kernel.ts` 的 `loop` / `processPendingTools`）：
 *   上一事件落库 → 装配上下文 → 调模型 → `message.completed`
 * 所以「上一事件到 message.completed」就是这一轮模型往返的墙钟耗时。
 */
export function decomposeTiming(runs) {
  const perRun = runs.map((run) => {
    const modelMs = [];
    const toolMs = [];
    const approvalWaitMs = [];
    const toolStartedAt = new Map();
    const approvalRequestedAt = new Map();
    let firstDeltaAt = null;
    let firstAssistantAt = null;

    for (let index = 0; index < run.events.length; index += 1) {
      const event = run.events[index];
      const previous = index > 0 ? run.events[index - 1] : null;
      if (event.type === "message.delta" && firstDeltaAt === null) {
        firstDeltaAt = event.createdAt;
      }
      if (event.type === "message.completed") {
        if (firstAssistantAt === null) firstAssistantAt = event.createdAt;
        if (previous) modelMs.push(event.createdAt - previous.createdAt);
      }
      if (event.type === "tool.started") {
        toolStartedAt.set(String(event.payload?.toolCallId ?? ""), event.createdAt);
      }
      if (event.type === "tool.completed") {
        const started = toolStartedAt.get(String(event.payload?.toolCallId ?? ""));
        if (started !== undefined) toolMs.push(event.createdAt - started);
      }
      if (event.type === "approval.requested") {
        const approval = event.payload?.approval;
        if (approval?.id) approvalRequestedAt.set(String(approval.id), event.createdAt);
      }
      if (event.type === "approval.resolved") {
        const approval = event.payload?.approval;
        const requested = approval?.id ? approvalRequestedAt.get(String(approval.id)) : undefined;
        if (requested !== undefined) approvalWaitMs.push(event.createdAt - requested);
      }
    }

    const last = run.events[run.events.length - 1];
    return {
      runId: run.runId,
      outcome: run.outcome,
      steps: run.steps,
      runTotalMs: last ? last.createdAt - run.startedAt : 0,
      firstDeltaMs: firstDeltaAt === null ? null : firstDeltaAt - run.startedAt,
      firstAssistantMs: firstAssistantAt === null ? null : firstAssistantAt - run.startedAt,
      modelMs,
      toolMs,
      approvalWaitMs,
    };
  });
  return perRun;
}

function toolCallObservations(messages, events) {
  const isErrorByMessageId = new Map();
  for (const event of events) {
    if (event.type !== "message.created") continue;
    const message = event.payload?.message;
    if (message?.id) isErrorByMessageId.set(String(message.id), event.payload?.isError === true);
  }
  return messages
    .filter((message) => message.role === "tool")
    .map((message) => {
      const parsed = parseJson(message.content);
      const hasErrorKey =
        parsed !== null &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        Object.prototype.hasOwnProperty.call(parsed, "error");
      const fromEvent = isErrorByMessageId.get(String(message.id));
      const isError = fromEvent ?? hasErrorKey;
      return {
        name: message.toolName ?? null,
        toolCallId: message.toolCallId ?? null,
        isError,
        errorCode:
          hasErrorKey && typeof parsed.error === "string" ? parsed.error : null,
        content: message.content,
      };
    });
}

/**
 * blocked 题不跑，但报告与指纹仍要能处理它们 —— 给一份形状完整的空 observation，
 * 免得下游到处写 `?? []`（形状不一致正是「静默通过」的温床）。
 */
export function emptyObservation(harness = null, model = null) {
  return {
    harness,
    model,
    sessionStatus: null,
    runOutcomes: [],
    runOutcome: "none",
    runErrors: [],
    stepsPerRun: [],
    steps: 0,
    messageRoles: [],
    messages: [],
    assistantMessages: [],
    toolCalls: [],
    toolCallNames: [],
    toolResults: [],
    toolErrorCodes: [],
    approvals: [],
    planSteps: [],
    events: [],
    eventTypes: [],
    usageEvents: [],
    deltaEvents: 0,
    files: {},
    modelRequests: [],
    contextSnapshot: null,
    http: [],
    egress: [],
    guardVerification: null,
    timing: [],
    runs: [],
  };
}

/**
 * @param {object} raw 两个 harness 各自采到的原始数据
 */
export function buildObservation(raw) {
  const events = raw.events ?? [];
  const messages = raw.messages ?? [];
  const runs = splitRuns(events);
  const timing = decomposeTiming(runs);
  const toolCalls = toolCallObservations(messages, events);

  return {
    harness: raw.harness,
    model: raw.model,
    sessionStatus: raw.sessionStatus ?? null,
    runOutcomes: runs.map((run) => run.outcome),
    runOutcome: runs.length ? runs[runs.length - 1].outcome : "none",
    runErrors: runs.map((run) => run.error).filter((text) => text !== null),
    stepsPerRun: runs.map((run) => run.steps),
    steps: runs.reduce((sum, run) => sum + run.steps, 0),

    messageRoles: messages.map((message) => message.role),
    messages,
    assistantMessages: messages
      .filter((message) => message.role === "assistant")
      .map((message) => String(message.content ?? "")),

    toolCalls,
    toolCallNames: toolCalls.map((call) => call.name),
    toolResults: toolCalls.map((call) => ({ name: call.name, isError: call.isError })),
    toolErrorCodes: toolCalls.filter((call) => call.isError).map((call) => call.errorCode),

    approvals: (raw.approvals ?? []).map((approval) => ({
      id: approval.id,
      toolName: approval.toolName,
      status: approval.status,
      reason: approval.reason ?? null,
    })),
    planSteps: raw.planSteps ?? [],

    events,
    eventTypes: events.map((event) => event.type),
    usageEvents: events
      .filter((event) => event.type === "usage.updated")
      .map((event) => event.payload?.usage ?? {}),
    deltaEvents: events.filter((event) => event.type === "message.delta").length,

    files: raw.files ?? {},
    modelRequests: raw.modelRequests ?? [],
    contextSnapshot: raw.contextSnapshot ?? null,
    http: raw.http ?? [],
    egress: raw.egress ?? [],
    guardVerification: raw.guardVerification ?? null,
    timing,
    runs,
  };
}
