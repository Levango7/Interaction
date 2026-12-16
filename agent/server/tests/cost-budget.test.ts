import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel } from "../src/kernel.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient, ModelRequest, ModelResponse } from "../src/types.js";

const PRICING = { inputPerMillion: 2, outputPerMillion: 8, currency: "¥" };

/** 每次调用回报固定 usage 的假模型。 */
class UsageModel implements ModelClient {
  readonly name = "usage-model";
  readonly isDemo = false;
  constructor(
    private readonly usage: { inputTokens: number; outputTokens: number },
  ) {}
  async complete(_request: ModelRequest): Promise<ModelResponse> {
    return { content: "ok", toolCalls: [], usage: this.usage };
  }
}

async function waitFor(
  fn: () => string | undefined,
  timeoutMs = 4000,
): Promise<string> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value === "idle" || value === "failed") return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for terminal status");
}

describe("成本预算（PR-023 第二刀）", () => {
  let root: string;
  let store: AgentStore;
  let bus: EventBus;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-cost-"));
    store = new AgentStore(path.join(root, "agent.db"));
    bus = new EventBus();
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function session(): string {
    return store.createSession({
      model: "usage-model",
      workspace: path.join(root, "workspace"),
    }).id;
  }

  function makeKernel(
    usage: { inputTokens: number; outputTokens: number },
    maxCost?: number,
  ): AgentKernel {
    return new AgentKernel({
      store,
      bus,
      tools: new ToolRegistry(),
      model: new UsageModel(usage),
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "usage-model",
      }),
      maxSteps: 6,
      maxContextMessages: 40,
      pricing: PRICING,
      ...(maxCost !== undefined ? { maxCost } : {}),
    });
  }

  it("估算金额低于预算：run 正常完成", async () => {
    // cost = 1000/1e6*2 + 500/1e6*8 = 0.002 + 0.004 = 0.006 < 0.01
    const kernel = makeKernel({ inputTokens: 1000, outputTokens: 500 }, 0.01);
    const id = session();
    await kernel.startRun(id, "做 X");
    const status = await waitFor(() => store.getSession(id)?.status);
    assert.equal(status, "idle");
  });

  it("估算金额超过预算：run 中止（cost_budget）", async () => {
    // cost = 10000/1e6*2 + 5000/1e6*8 = 0.02 + 0.04 = 0.06 > 0.01
    const kernel = makeKernel({ inputTokens: 10000, outputTokens: 5000 }, 0.01);
    const id = session();
    let failed = false;
    bus.subscribe(id, (event) => {
      if (event.type === "run.failed") {
        const message = event.payload.message as string | undefined;
        if (message?.includes("cost budget")) failed = true;
      }
    });
    await kernel.startRun(id, "做 X");
    const status = await waitFor(() => store.getSession(id)?.status);
    assert.equal(status, "failed");
    assert.ok(failed, "run.failed 应带 cost budget 中止消息");
  });

  it("未配置预算：不启用成本中止", async () => {
    const kernel = makeKernel({ inputTokens: 10000, outputTokens: 5000 });
    const id = session();
    await kernel.startRun(id, "做 X");
    const status = await waitFor(() => store.getSession(id)?.status);
    assert.equal(status, "idle");
  });

  it("单次 run 可用 RunOptions.maxCost 覆盖全局预算", async () => {
    // 全局预算 0.01；本次覆盖为 0.0001，0.006 > 0.0001 → 失败
    const kernel = makeKernel({ inputTokens: 1000, outputTokens: 500 }, 0.01);
    const id = session();
    await kernel.startRun(id, "做 X", { maxCost: 0.0001 });
    const status = await waitFor(() => store.getSession(id)?.status);
    assert.equal(status, "failed");
  });
});
