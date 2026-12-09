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

describe("单价配置读取（不给假数）", () => {
  it("两档单价都配齐才返回配置，币种缺省 ¥", () => {
    const pricing = readPricing({
      AGENT_MODEL_PRICE_INPUT: "2",
      AGENT_MODEL_PRICE_OUTPUT: "8",
    });
    assert.deepEqual(pricing, {
      inputPerMillion: 2,
      outputPerMillion: 8,
      currency: "¥",
    });
  });

  it("只配 input 不配 output ⇒ undefined（拒绝半配置）", () => {
    assert.equal(
      readPricing({ AGENT_MODEL_PRICE_INPUT: "2" }),
      undefined,
      "半配置必须整块失效，不能把 output 当 0 算",
    );
  });

  it("只配 output 不配 input ⇒ undefined", () => {
    assert.equal(readPricing({ AGENT_MODEL_PRICE_OUTPUT: "8" }), undefined);
  });

  it("负数 / NaN / Infinity / 非数字单价一律无效", () => {
    for (const bad of ["-1", "NaN", "Infinity", "abc", "  "]) {
      assert.equal(
        readPricing({ AGENT_MODEL_PRICE_INPUT: bad, AGENT_MODEL_PRICE_OUTPUT: "8" }),
        undefined,
        `非法单价 ${bad} 必须被拒`,
      );
    }
  });

  it("单价 0 合法（免费额度），币种可自定义并截到 8 字符", () => {
    assert.deepEqual(
      readPricing({
        AGENT_MODEL_PRICE_INPUT: "0",
        AGENT_MODEL_PRICE_OUTPUT: "0",
        AGENT_MODEL_PRICE_CURRENCY: "USDCoinXYZ",
      }),
      { inputPerMillion: 0, outputPerMillion: 0, currency: "USDCoinX" },
    );
  });
});

describe("估算金额计算（真实 token × 单价）", () => {
  it("没配单价 ⇒ undefined，绝不编造金额", () => {
    assert.equal(estimateCost({ inputTokens: 2095, outputTokens: 121 }, undefined), undefined);
  });

  it("usage 两档 token 都没报 ⇒ undefined，不拿 0 冒充真实用量", () => {
    assert.equal(estimateCost({}, PRICING), undefined);
    assert.equal(estimateCost(undefined, PRICING), undefined);
  });

  it("按每百万 token 折算，input/output/total 与单价都带回，estimated 恒 true", () => {
    const cost = estimateCost({ inputTokens: 2095, outputTokens: 121 }, PRICING);
    assert.deepEqual(cost, {
      currency: "¥",
      input: (2095 / 1_000_000) * 2,
      output: (121 / 1_000_000) * 8,
      total: (2095 / 1_000_000) * 2 + (121 / 1_000_000) * 8,
      priceInputPerMillion: 2,
      priceOutputPerMillion: 8,
      estimated: true,
    });
    const expectedTotal = (2095 / 1_000_000) * 2 + (121 / 1_000_000) * 8;
    assert.equal(cost?.total, expectedTotal, "total 必须严格等于 input + output");
  });

  it("单边 token 缺失时按 0 计（usage 本身是权威，缺的那边确实没用）", () => {
    const cost = estimateCost({ outputTokens: 1_000_000 }, PRICING);
    assert.equal(cost?.input, 0);
    assert.equal(cost?.output, 8);
  });
});

describe("内核接线：cost 随 usage 落到快照与事件", () => {
  let root: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-pricing-"));
    store = new AgentStore(path.join(root, "agent.db"));
  });
  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function makeKernel(pricing?: ModelPricing, usage?: { inputTokens: number; outputTokens: number }) {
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
      ...(pricing ? { pricing } : {}),
    });
    return { kernel, bus };
  }

  it("配了单价：usage.updated 事件与 contextSnapshot 都带 cost", async () => {
    const { kernel, bus } = makeKernel(PRICING, { inputTokens: 1234, outputTokens: 56 });
    const id = store.createSession({
      model: "usage-model",
      workspace: path.join(root, "workspace"),
    }).id;
    let costFromEvent: unknown;
    bus.subscribe(id, (event) => {
      if (event.type === "usage.updated") {
        costFromEvent = (event.payload as { usage: { cost?: unknown } }).usage.cost;
      }
    });
    await kernel.startRun(id, "hello");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    const snap = kernel.contextSnapshot(id, 40);
    assert.ok(snap.cost, "快照必须有 cost");
    assert.equal(snap.cost.total, (1234 / 1_000_000) * 2 + (56 / 1_000_000) * 8);
    assert.equal(snap.cost.estimated, true);
    assert.deepEqual(costFromEvent, snap.cost, "事件里的 cost 必须与快照一致");
  });

  it("没配单价：即使模型回报 usage，快照也没有 cost 字段", async () => {
    const { kernel } = makeKernel(undefined, { inputTokens: 1234, outputTokens: 56 });
    const id = store.createSession({
      model: "usage-model",
      workspace: path.join(root, "workspace"),
    }).id;
    await kernel.startRun(id, "hello");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    const snap = kernel.contextSnapshot(id, 40);
    assert.equal(snap.inputTokens, 1234, "token 仍要透传");
    assert.equal("cost" in snap, false, "未配单价时 cost 字段必须整个不存在");
  });
});
