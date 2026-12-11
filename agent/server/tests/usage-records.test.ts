import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel } from "../src/kernel.js";
import { estimateCost, readPricing, type ModelPricing } from "../src/pricing.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient, ModelRequest, ModelResponse } from "../src/types.js";

const PRICING: ModelPricing = {
  inputPerMillion: 2,
  outputPerMillion: 8,
  currency: "¥",
};

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for condition");
}

class UsageModel implements ModelClient {
  readonly name = "usage-model";
  readonly isDemo = false;
  constructor(private readonly usage?: { inputTokens?: number; outputTokens?: number }) {}

  async complete(_request: ModelRequest): Promise<ModelResponse> {
    return { content: "ok", toolCalls: [], ...(this.usage ? { usage: this.usage } : {}) };
  }
}

describe("usage_records 持久化与聚合", () => {
  let root: string;
  let dbPath: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-usage-records-"));
    dbPath = path.join(root, "agent.db");
    store = new AgentStore(dbPath);
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("空表聚合返回全 0（路由据此 hasUsage=false，不显示假 0）", () => {
    assert.deepEqual(store.getUsageAggregate(), {
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    });
  });

  it("聚合 total = input + output，跨消息累加", () => {
    store.recordUsage({
      messageId: "m1",
      sessionId: "s1",
      runId: "r1",
      model: "usage-model",
      inputTokens: 100,
      outputTokens: 50,
    });
    store.recordUsage({
      messageId: "m2",
      sessionId: "s2",
      runId: "r2",
      model: "usage-model",
      inputTokens: 7,
      outputTokens: 3,
    });
    const agg = store.getUsageAggregate();
    assert.equal(agg.modelCalls, 2);
    assert.equal(agg.inputTokens, 107);
    assert.equal(agg.outputTokens, 53);
    assert.equal(agg.totalTokens, 160);
    assert.equal(agg.totalTokens, agg.inputTokens + agg.outputTokens);
  });

  it("幂等：同一 message_id 写两次，只计一次（INSERT OR IGNORE）", () => {
    const input = {
      messageId: "same-assistant-id",
      sessionId: "s1",
      runId: "r1",
      model: "usage-model",
      inputTokens: 100,
      outputTokens: 50,
    };
    store.recordUsage(input);
    store.recordUsage({ ...input }); // 重放：content 相同、messageId 相同
    const agg = store.getUsageAggregate();
    assert.equal(agg.modelCalls, 1);
    assert.equal(agg.inputTokens, 100);
    assert.equal(agg.outputTokens, 50);
    assert.equal(agg.totalTokens, 150);
  });

  it("非负：负 token 行被拒绝，不污染聚合；缺失的一侧按 0 计", () => {
    // CHECK 约束拒绝负数（OR IGNORE 跳过该行），不抛异常、不影响主链路。
    store.recordUsage({
      messageId: "negative",
      sessionId: "s1",
      runId: "r1",
      model: "usage-model",
      inputTokens: -5,
      outputTokens: 10,
    });
    assert.deepEqual(store.getUsageAggregate(), {
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    });
    // 只有一侧 token：另一侧 ?? 0，total 仍等于两侧之和。
    store.recordUsage({
      messageId: "one-sided",
      sessionId: "s1",
      runId: "r1",
      model: "usage-model",
      inputTokens: 42,
    });
    const agg = store.getUsageAggregate();
    assert.equal(agg.modelCalls, 1);
    assert.equal(agg.inputTokens, 42);
    assert.equal(agg.outputTokens, 0);
    assert.equal(agg.totalTokens, 42);
  });

  it("重启后同一 dbPath 聚合仍在（跨会话持久，A2）", () => {
    store.recordUsage({
      messageId: "persist-1",
      sessionId: "s1",
      runId: "r1",
      model: "usage-model",
      inputTokens: 100,
      outputTokens: 50,
    });
    store.close();
    // 重新指向新实例：既验证同 dbPath 重开可见，又避免 afterEach 二次 close 已关闭的句柄。
    store = new AgentStore(dbPath);
    const agg = store.getUsageAggregate();
    assert.equal(agg.modelCalls, 1);
    assert.ok(agg.inputTokens >= 100);
    assert.ok(agg.outputTokens >= 50);
    assert.equal(agg.totalTokens, agg.inputTokens + agg.outputTokens);
  });
});

describe("kernel 写入点：只有真实 usage 落库", () => {
  let root: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-usage-kernel-"));
    store = new AgentStore(path.join(root, "agent.db"));
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function makeKernel(usage?: { inputTokens: number; outputTokens: number }) {
    const bus = new EventBus();
    const kernel = new AgentKernel({
      store,
      bus,
      tools: new ToolRegistry(),
      model: new UsageModel(usage),
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "usage-model",
      }),
      maxSteps: 3,
      maxContextMessages: 40,
    });
    return { kernel, bus };
  }

  async function runOneTurn(kernel: AgentKernel): Promise<string> {
    const id = store.createSession({
      model: "usage-model",
      workspace: path.join(root, "workspace"),
    }).id;
    await kernel.startRun(id, "hello");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    return id;
  }

  it("模型回报 usage → 落一条；messageId 为 assistantId（幂等键）", async () => {
    const { kernel } = makeKernel({ inputTokens: 1234, outputTokens: 56 });
    await runOneTurn(kernel);
    const agg = store.getUsageAggregate();
    assert.equal(agg.modelCalls, 1);
    assert.equal(agg.inputTokens, 1234);
    assert.equal(agg.outputTokens, 56);
    assert.equal(agg.totalTokens, 1290);
  });

  it("模型无 usage → 不写库（A1：不拿估算值冒充真实用量）", async () => {
    const { kernel } = makeKernel(undefined);
    await runOneTurn(kernel);
    assert.equal(store.getUsageAggregate().modelCalls, 0);
  });

  it("两次成功调用累加，口径 = 成功回报 usage 的调用次数（A9）", async () => {
    const { kernel } = makeKernel({ inputTokens: 10, outputTokens: 5 });
    await runOneTurn(kernel);
    await runOneTurn(kernel);
    const agg = store.getUsageAggregate();
    assert.equal(agg.modelCalls, 2);
    assert.equal(agg.inputTokens, 20);
    assert.equal(agg.outputTokens, 10);
  });
});

describe("金额估算分支：未配 / 半配单价无 cost（A4/A5）", () => {
  it("无 pricing → estimateCost undefined（路由不渲染 cost 字段）", () => {
    const agg = { inputTokens: 15200, outputTokens: 3800 };
    assert.equal(estimateCost(agg, undefined), undefined);
    assert.equal(estimateCost(agg, readPricing({})), undefined);
  });

  it("半配单价 → readPricing undefined → 无 cost", () => {
    assert.equal(readPricing({ AGENT_MODEL_PRICE_INPUT: "2" }), undefined);
    assert.equal(readPricing({ AGENT_MODEL_PRICE_OUTPUT: "8" }), undefined);
    assert.equal(
      estimateCost({ inputTokens: 100, outputTokens: 50 }, readPricing({ AGENT_MODEL_PRICE_INPUT: "2" })),
      undefined,
    );
  });

  it("合法单价 → cost.total 严格等于 in/1e6×Pin + out/1e6×Pout（与 #38 同源）", () => {
    const agg = { inputTokens: 15200, outputTokens: 3800 };
    const cost = estimateCost(agg, PRICING);
    assert.ok(cost);
    assert.equal(cost.input, (15200 / 1_000_000) * 2);
    assert.equal(cost.output, (3800 / 1_000_000) * 8);
    assert.equal(cost.total, cost.input + cost.output);
    assert.equal(cost.estimated, true);
  });
});
