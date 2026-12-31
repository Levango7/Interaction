import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel, type RunState } from "../src/kernel.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient, ModelResponse } from "../src/types.js";

const PRICING = { inputPerMillion: 2, outputPerMillion: 8, currency: "¥" };

function usageModel(
  usage: { inputTokens: number; outputTokens: number },
  onCall?: () => void,
): ModelClient {
  return {
    name: "child-model",
    isDemo: true,
    async complete(): Promise<ModelResponse> {
      onCall?.();
      return { content: "done", toolCalls: [], usage };
    },
  };
}

describe("子代理成本边界", () => {
  let root: string;
  let store: AgentStore;
  let sessionId: string;
  let workspaceRoot: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-sub-budget-"));
    store = new AgentStore(path.join(root, "agent.db"));
    workspaceRoot = path.join(root, "workspace");
    await fs.mkdir(workspaceRoot, { recursive: true });
    sessionId = store.createSession({
      model: "child-model",
      workspace: workspaceRoot,
    }).id;
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function parentRun(overrides: Partial<RunState> = {}): RunState {
    return {
      id: "parent-run",
      sessionId,
      controller: new AbortController(),
      status: "running",
      modelName: "child-model",
      reasoningEffort: "medium",
      contextLimit: 40,
      permissionMode: "ask",
      workspaceRoot,
      mode: "work",
      goal: "parent goal",
      startedAt: Date.now(),
      steps: 0,
      resumeContext: null,
      toolCallCounts: new Map(),
      countedCalls: new Set(),
      inFlightToolCalls: new Set(),
      duplicateCalls: new Map(),
      consecutiveFailures: 0,
      lastError: null,
      verificationRounds: 0,
      pendingVerification: null,
      emptyResponses: 0,
      lastVerification: null,
      waitingSince: null,
      mutations: [],
      depth: 0,
      ...overrides,
    } as RunState;
  }

  function kernelFor(model: ModelClient): AgentKernel {
    return new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model,
      workspaceRoot,
      systemPrompt: buildSystemPrompt({
        workspaceRoot,
        modelName: model.name,
      }),
      maxSteps: 6,
      maxContextMessages: 40,
      pricing: PRICING,
    });
  }

  function spawn(kernel: AgentKernel, parent: RunState) {
    return kernel["spawnSubagent"](parent, {
      goal: "收集资料",
      readOnly: true,
      maxSteps: 3,
    });
  }

  it("子代理 usage 落库并累计到父 run 成本", async () => {
    const kernel = kernelFor(
      usageModel({ inputTokens: 1000, outputTokens: 500 }),
    );
    const parent = parentRun();
    const report = await spawn(kernel, parent);
    assert.equal(report.report, "done");

    const agg = store.getUsageAggregate();
    assert.equal(agg.modelCalls, 1);
    assert.equal(agg.inputTokens, 1000);
    assert.equal(agg.outputTokens, 500);
    assert.equal(agg.totalTokens, 1500);
    assert.ok(
      Math.abs((parent.accumulatedCost ?? 0) - 0.006) < 1e-9,
      "1000×2/M + 500×8/M = 0.006",
    );
    const sideEvents = store
      .listEvents(sessionId)
      .filter((event) => event.type === "usage.side");
    assert.equal(sideEvents.length, 1, "子代理 side-call 应发 usage.side");
    const sideUsage = sideEvents[0]!.payload.usage as {
      source?: string;
      model?: string;
      cost?: { total?: number };
    };
    assert.equal(sideUsage.source, "subagent");
    assert.equal(sideUsage.model, "child-model");
    assert.ok(
      Math.abs((sideUsage.cost?.total ?? 0) - 0.006) < 1e-9,
      "usage.side 金额应与父 run 累计一致",
    );
  });

  it("子代理把父 run 预算花超：中止子代理、不再调用模型、用量仍落库", async () => {
    let calls = 0;
    const kernel = kernelFor(
      usageModel({ inputTokens: 10_000, outputTokens: 5_000 }, () => {
        calls += 1;
      }),
    );
    const parent = parentRun({ costBudget: 0.001 });
    const report = await spawn(kernel, parent);
    assert.match(report.report, /预算/);
    assert.equal(calls, 1, "超预算后不应继续下一轮子代理模型调用");
    assert.ok((parent.accumulatedCost ?? 0) > 0.001);
    const agg = store.getUsageAggregate();
    assert.equal(agg.modelCalls, 1);
    assert.equal(agg.inputTokens, 10_000);
    assert.equal(agg.outputTokens, 5_000);
  });

  it("父 run 预算已超限时不再发起子代理模型调用", async () => {
    let calls = 0;
    const kernel = kernelFor(
      usageModel({ inputTokens: 1000, outputTokens: 500 }, () => {
        calls += 1;
      }),
    );
    const parent = parentRun({ costBudget: 0.001, accumulatedCost: 0.002 });
    const report = await spawn(kernel, parent);
    assert.match(report.report, /预算/);
    assert.equal(calls, 0);
    assert.equal(store.getUsageAggregate().modelCalls, 0);
  });
});
