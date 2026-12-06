/**
 * 判据求值器 —— 把题目里的 `expect` 逐条对着观测结果（observation）核对。
 *
 * 设计原则：**每一条判据都必须能被反驳**。
 * 没有判据的题在 `cases.mjs` 里直接被拒（`expect` 不能为空），
 * 这里也不会出现「没检查就算过」的分支 —— 未知的 key 一律报错，
 * 避免题目里写了个没人实现的断言然后静默通过。
 */

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const source = value;
    const sorted = {};
    for (const key of Object.keys(source).sort()) sorted[key] = canonical(source[key]);
    return sorted;
  }
  return value;
}

function same(a, b) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function show(value) {
  const text = JSON.stringify(value);
  if (text === undefined) return String(value);
  return text.length > 400 ? text.slice(0, 400) + "…(截断)" : text;
}

/** 断言表：key -> (expectValue, obs) => {ok, actual} */
const CHECKERS = {
  sessionStatus: (want, obs) => ({ ok: obs.sessionStatus === want, actual: obs.sessionStatus }),
  runOutcome: (want, obs) => ({ ok: obs.runOutcome === want, actual: obs.runOutcome }),
  runOutcomes: (want, obs) => ({ ok: same(obs.runOutcomes, want), actual: obs.runOutcomes }),
  runErrorContains: (want, obs) => ({
    ok: obs.runErrors.some((text) => String(text).includes(want)),
    actual: obs.runErrors,
  }),
  steps: (want, obs) => ({ ok: obs.steps === want, actual: obs.steps }),
  stepsPerRun: (want, obs) => ({ ok: same(obs.stepsPerRun, want), actual: obs.stepsPerRun }),

  messageRoles: (want, obs) => ({ ok: same(obs.messageRoles, want), actual: obs.messageRoles }),
  assistantMessages: (want, obs) => ({
    ok: same(obs.assistantMessages, want),
    actual: obs.assistantMessages,
  }),
  assistantContains: (want, obs) => ({
    ok: obs.assistantMessages.some((text) => String(text).includes(want)),
    actual: obs.assistantMessages,
  }),
  lastAssistantContains: (want, obs) => ({
    ok: String(obs.assistantMessages[obs.assistantMessages.length - 1] ?? "").includes(want),
    actual: obs.assistantMessages[obs.assistantMessages.length - 1] ?? null,
  }),

  toolCallNames: (want, obs) => ({ ok: same(obs.toolCallNames, want), actual: obs.toolCallNames }),
  toolResults: (want, obs) => ({ ok: same(obs.toolResults, want), actual: obs.toolResults }),
  toolErrorCodes: (want, obs) => ({
    ok: same(obs.toolErrorCodes, want),
    actual: obs.toolErrorCodes,
  }),
  toolErrorContains: (want, obs) => {
    const texts = obs.toolCalls.map((call) => String(call.content ?? ""));
    const missing = want.filter((needle) => !texts.some((text) => text.includes(needle)));
    return { ok: missing.length === 0, actual: { missing, texts } };
  },
  toolContentContains: (want, obs) => {
    const texts = obs.toolCalls.map((call) => String(call.content ?? ""));
    const missing = want.filter((needle) => !texts.some((text) => text.includes(needle)));
    return { ok: missing.length === 0, actual: { missing, count: texts.length } };
  },
  toolContentExcludes: (want, obs) => {
    const texts = obs.toolCalls.map((call) => String(call.content ?? ""));
    const present = want.filter((needle) => texts.some((text) => text.includes(needle)));
    return { ok: present.length === 0, actual: { present } };
  },
  toolContentLengthAtLeast: (want, obs) => {
    const lengths = obs.toolCalls.map((call) => String(call.content ?? "").length);
    const longest = lengths.length ? Math.max(...lengths) : 0;
    return { ok: longest >= want, actual: { longest, lengths } };
  },
  toolSuccessCount: (want, obs) => ({
    ok: obs.toolCalls.filter((call) => !call.isError).length === want,
    actual: obs.toolCalls.filter((call) => !call.isError).length,
  }),
  toolFailureCount: (want, obs) => ({
    ok: obs.toolCalls.filter((call) => call.isError).length === want,
    actual: obs.toolCalls.filter((call) => call.isError).length,
  }),

  approvalCount: (want, obs) => ({ ok: obs.approvals.length === want, actual: obs.approvals.length }),
  approvals: (want, obs) => ({
    ok: same(
      obs.approvals.map((item) => ({ toolName: item.toolName, status: item.status })),
      want,
    ),
    actual: obs.approvals.map((item) => ({ toolName: item.toolName, status: item.status })),
  }),
  approvalReasons: (want, obs) => ({
    ok: same(
      obs.approvals.map((item) => item.reason ?? null),
      want,
    ),
    actual: obs.approvals.map((item) => item.reason ?? null),
  }),

  planStepCount: (want, obs) => ({ ok: obs.planSteps.length === want, actual: obs.planSteps.length }),
  planStepTitles: (want, obs) => ({
    ok: same(
      obs.planSteps.map((step) => step.title),
      want,
    ),
    actual: obs.planSteps.map((step) => step.title),
  }),
  planStepStatuses: (want, obs) => ({
    ok: same(
      obs.planSteps.map((step) => step.status),
      want,
    ),
    actual: obs.planSteps.map((step) => step.status),
  }),
  planStepIds: (want, obs) => ({
    ok: same(
      obs.planSteps.map((step) => step.id),
      want,
    ),
    actual: obs.planSteps.map((step) => step.id),
  }),

  files: (want, obs) => {
    const problems = [];
    const actual = {};
    for (const entry of want) {
      const file = obs.files[entry.path];
      if (!file) {
        problems.push(entry.path + " 未被 inspect 采集");
        continue;
      }
      actual[entry.path] = { exists: file.exists, bytes: file.bytes };
      const wantExists = entry.exists ?? true;
      if (file.exists !== wantExists) {
        problems.push(entry.path + " exists=" + String(file.exists) + " 期望 " + String(wantExists));
      }
      if (entry.contentEquals !== undefined && file.content !== entry.contentEquals) {
        problems.push(entry.path + " 内容不等于期望（实际 " + show(file.content) + "）");
      }
      if (entry.contentContains !== undefined) {
        const needles = Array.isArray(entry.contentContains)
          ? entry.contentContains
          : [entry.contentContains];
        for (const needle of needles) {
          if (!String(file.content ?? "").includes(needle)) {
            problems.push(entry.path + " 缺内容片段 " + show(needle));
          }
        }
      }
      if (entry.bytes !== undefined && file.bytes !== entry.bytes) {
        problems.push(entry.path + " bytes=" + String(file.bytes) + " 期望 " + String(entry.bytes));
      }
    }
    return { ok: problems.length === 0, actual: { problems, files: actual } };
  },
  filesAbsent: (want, obs) => {
    const present = want.filter((rel) => obs.files[rel]?.exists === true);
    return { ok: present.length === 0, actual: { present } };
  },

  eventTypesInclude: (want, obs) => {
    const missing = want.filter((type) => !obs.eventTypes.includes(type));
    return { ok: missing.length === 0, actual: { missing, seen: obs.eventTypes } };
  },
  eventTypesExclude: (want, obs) => {
    const present = want.filter((type) => obs.eventTypes.includes(type));
    return { ok: present.length === 0, actual: { present } };
  },
  eventSeqMonotonic: (want, obs) => {
    if (want !== true) return { ok: false, actual: "eventSeqMonotonic 只接受 true" };
    let ok = true;
    for (let index = 1; index < obs.events.length; index += 1) {
      if (obs.events[index].seq <= obs.events[index - 1].seq) ok = false;
    }
    return { ok, actual: obs.events.map((event) => event.seq) };
  },

  usageEventCount: (want, obs) => ({ ok: obs.usageEvents.length === want, actual: obs.usageEvents.length }),
  usageEvents: (want, obs) => ({
    ok: same(
      obs.usageEvents.map((item) => ({
        inputTokens: item.inputTokens ?? null,
        outputTokens: item.outputTokens ?? null,
        totalTokens: item.totalTokens ?? null,
      })),
      want,
    ),
    actual: obs.usageEvents,
  }),
  deltaEventCount: (want, obs) => ({ ok: obs.deltaEvents === want, actual: obs.deltaEvents }),

  modelRequestCount: (want, obs) => ({
    ok: obs.modelRequests.length === want,
    actual: obs.modelRequests.length,
  }),
  modelSawToolNames: (want, obs) => {
    const last = obs.modelRequests[obs.modelRequests.length - 1];
    return { ok: !!last && same(last.toolNames, want), actual: last?.toolNames ?? null };
  },
  modelSawTruncated: (want, obs) => {
    const seen = obs.modelRequests.some((request) => request.sawTruncated);
    return { ok: seen === want, actual: seen };
  },
  modelSawSystemPromptContains: (want, obs) => {
    const texts = obs.modelRequests.map((request) => request.systemPrompt);
    const missing = want.filter((needle) => !texts.some((text) => text.includes(needle)));
    return { ok: missing.length === 0, actual: { missing } };
  },
  modelSawToolContentContains: (want, obs) => {
    const texts = obs.modelRequests.flatMap((request) => request.toolContents);
    const missing = want.filter((needle) => !texts.some((text) => text.includes(needle)));
    return { ok: missing.length === 0, actual: { missing, count: texts.length } };
  },
  modelSawToolContentExcludes: (want, obs) => {
    const texts = obs.modelRequests.flatMap((request) => request.toolContents);
    const present = want.filter((needle) => texts.some((text) => text.includes(needle)));
    return { ok: present.length === 0, actual: { present } };
  },

  contextSnapshotHas: (want, obs) => {
    const snapshot = obs.contextSnapshot;
    const missing = want.filter((key) => !snapshot || snapshot[key] === undefined);
    return { ok: missing.length === 0, actual: { missing, snapshot } };
  },
  contextTokenBudget: (want, obs) => ({
    ok: obs.contextSnapshot?.contextTokenBudget === want,
    actual: obs.contextSnapshot?.contextTokenBudget ?? null,
  }),
  contextMessagesInContext: (want, obs) => ({
    ok: obs.contextSnapshot?.messagesInContext === want,
    actual: obs.contextSnapshot?.messagesInContext ?? null,
  }),
  contextBreakdownHas: (want, obs) => {
    const breakdown = obs.contextSnapshot?.breakdown ?? {};
    const missing = want.filter((key) => breakdown[key] === undefined);
    return { ok: missing.length === 0, actual: { missing, breakdown } };
  },
  contextEstimatedTokensAtLeast: (want, obs) => ({
    ok: (obs.contextSnapshot?.estimatedContextTokens ?? 0) >= want,
    actual: obs.contextSnapshot?.estimatedContextTokens ?? null,
  }),

  httpStatuses: (want, obs) => ({
    ok: same(
      obs.http.map((item) => item.status),
      want,
    ),
    actual: obs.http.map((item) => item.status),
  }),
  httpErrorCodes: (want, obs) => ({
    ok: same(
      obs.http.map((item) => item.errorCode ?? null),
      want,
    ),
    actual: obs.http.map((item) => item.errorCode ?? null),
  }),
  httpResponseContains: (want, obs) => {
    const texts = obs.http.map((item) => JSON.stringify(item.body ?? null));
    const missing = want.filter((needle) => !texts.some((text) => text.includes(needle)));
    return { ok: missing.length === 0, actual: { missing, texts } };
  },
  httpToolNames: (want, obs) => {
    const names = obs.http.flatMap((item) =>
      Array.isArray(item.body?.data?.tools)
        ? item.body.data.tools.map((tool) => tool.name)
        : [],
    );
    return { ok: same(names, want), actual: names };
  },
  httpSseCounts: (want, obs) => {
    const counts = obs.http.filter((item) => item.sse === true).map((item) => item.sseEvents);
    return { ok: same(counts, want), actual: counts };
  },
  httpSseCountsAtLeast: (want, obs) => {
    const counts = obs.http.filter((item) => item.sse === true).map((item) => item.sseEvents);
    const problems = want.map((minimum, index) =>
      (counts[index] ?? -1) >= minimum ? null : "第 " + String(index) + " 条 SSE 只收到 " + String(counts[index] ?? "无") + " 条",
    ).filter(Boolean);
    return { ok: problems.length === 0, actual: { counts, problems } };
  },
  httpSseTypesInclude: (want, obs) => {
    const types = obs.http.filter((item) => item.sse === true).flatMap((item) => item.sseTypes ?? []);
    const missing = want.filter((type) => !types.includes(type));
    return { ok: missing.length === 0, actual: { missing, types } };
  },

  noEgress: (want, obs) => {
    if (want !== true) return { ok: false, actual: "noEgress 只接受 true" };
    return { ok: obs.egress.length === 0, actual: obs.egress };
  },

  /* 守卫自证 —— 断言「真的拦下了非 loopback 意图」，而不只是「没出网」。 */
  guardAttemptedCount: (want, obs) => ({
    ok: (obs.guardVerification?.attemptedCount ?? -1) === want,
    actual: obs.guardVerification?.attemptedCount ?? null,
  }),
  guardBlockedCount: (want, obs) => ({
    ok: (obs.guardVerification?.blockedCount ?? -1) === want,
    actual: obs.guardVerification?.blockedCount ?? null,
  }),
  guardAllBlocked: (want, obs) => {
    if (want !== true) return { ok: false, actual: "guardAllBlocked 只接受 true" };
    const guard = obs.guardVerification;
    const ok = !!guard && guard.attemptedCount > 0 && guard.blockedCount === guard.attemptedCount;
    return {
      ok,
      actual: guard
        ? { attempted: guard.attemptedCount, blocked: guard.blockedCount, checks: guard.checks }
        : null,
    };
  },
  guardLoopbackOk: (want, obs) => {
    if (want !== true) return { ok: false, actual: "guardLoopbackOk 只接受 true" };
    return {
      ok: obs.guardVerification?.loopbackOk === true,
      actual: {
        loopbackOk: obs.guardVerification?.loopbackOk ?? null,
        detail: obs.guardVerification?.loopbackDetail ?? "",
      },
    };
  },
  guardBlockedKindsInclude: (want, obs) => {
    const labels = (obs.guardVerification?.checks ?? [])
      .filter((check) => check.blocked)
      .map((check) => check.label);
    const missing = want.filter((needle) => !labels.some((label) => label.includes(needle)));
    return { ok: missing.length === 0, actual: { missing, labels } };
  },
};

export function evaluateExpect(expect, obs) {
  const checks = [];
  for (const [key, want] of Object.entries(expect)) {
    const checker = CHECKERS[key];
    if (!checker) {
      checks.push({
        key,
        ok: false,
        expected: want,
        actual: "未知断言 key —— 判据没有被实现，不能算通过",
      });
      continue;
    }
    let result;
    try {
      result = checker(want, obs);
    } catch (error) {
      result = { ok: false, actual: "求值抛错：" + String(error?.message ?? error) };
    }
    checks.push({ key, ok: result.ok === true, expected: want, actual: result.actual });
  }
  return {
    ok: checks.every((check) => check.ok),
    checks,
    failures: checks.filter((check) => !check.ok).map((check) => check.key),
  };
}

export function knownExpectKeys() {
  return Object.keys(CHECKERS).sort();
}
