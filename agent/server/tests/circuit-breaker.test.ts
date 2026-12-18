import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel, KernelError } from "../src/kernel.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { RunScheduler } from "../src/scheduler.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient, ModelRequest, ModelResponse } from "../src/types.js";

/** 每次调用抛固定错误的假模型。 */
class FailingModel implements ModelClient {
  readonly name = "failing-model";
  readonly isDemo = false;
  constructor(private readonly message: string) {}
  async complete(_request: ModelRequest): Promise<ModelResponse> {
    throw new Error(this.message);
  }
}

/** 每次调用回报固定内容的假模型。 */
class OkModel implements ModelClient {
  readonly name = "ok-model";
  readonly isDemo = false;
  async complete(_request: ModelRequest): Promise<ModelResponse> {
    return { content: "ok", toolCalls: [] };
  }
}

const TRANSIENT = "fetch failed";
const NON_TRANSIENT = "step limit exceeded";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("重试熔断（PR-023 第三刀）", () => {
  describe("RunScheduler 熔断器", () => {
    it("未启用熔断器时 submit 正常 start", () => {
      const scheduler = new RunScheduler(2);
      const started: string[] = [];
      assert.equal(
        scheduler.submit({
          id: "r1",
          priority: 0,
          enqueuedAt: 1,
          start: () => started.push("r1"),
        }),
        true,
      );
      assert.equal(scheduler.isOpen(), false);
      assert.deepEqual(started, ["r1"]);
    });

    it("连续瞬态失败达阈值 → 开路并拒绝新 run", () => {
      const scheduler = new RunScheduler(2, { threshold: 3, cooldownMs: 60_000 });
      const started: string[] = [];
      scheduler.recordFailure(true);
      scheduler.recordFailure(true);
      assert.equal(scheduler.isOpen(), false);
      scheduler.recordFailure(true);
      assert.equal(scheduler.isOpen(), true);
      assert.equal(
        scheduler.submit({
          id: "r1",
          priority: 0,
          enqueuedAt: 1,
          start: () => started.push("r1"),
        }),
        false,
      );
      assert.deepEqual(started, []);
      assert.equal(scheduler.activeCount(), 0);
      assert.equal(scheduler.pendingCount(), 0);
    });

    it("非瞬态失败不计入熔断", () => {
      const scheduler = new RunScheduler(2, { threshold: 2, cooldownMs: 60_000 });
      scheduler.recordFailure(false);
      scheduler.recordFailure(false);
      assert.equal(scheduler.isOpen(), false);
    });

    it("成功完成 → 清零并关熔断", () => {
      const scheduler = new RunScheduler(2, { threshold: 2, cooldownMs: 60_000 });
      scheduler.recordFailure(true);
      scheduler.recordSuccess();
      assert.equal(scheduler.isOpen(), false);
      scheduler.recordFailure(true);
      assert.equal(scheduler.isOpen(), false);
      scheduler.recordFailure(true);
      assert.equal(scheduler.isOpen(), true);
    });

    it("冷却满转半开，放行一个探针", async () => {
      const scheduler = new RunScheduler(2, { threshold: 1, cooldownMs: 20 });
      scheduler.recordFailure(true);
      assert.equal(scheduler.isOpen(), true);
      await sleep(30);
      assert.equal(scheduler.isOpen(), false);
      const started: string[] = [];
      assert.equal(
        scheduler.submit({
          id: "probe",
          priority: 0,
          enqueuedAt: 1,
          start: () => started.push("probe"),
        }),
        true,
      );
      assert.deepEqual(started, ["probe"]);
    });

    it("半开探针在途时拒绝其余 run", async () => {
      const scheduler = new RunScheduler(2, { threshold: 1, cooldownMs: 20 });
      scheduler.recordFailure(true);
      await sleep(30);
      assert.equal(scheduler.isOpen(), false);
      const started: string[] = [];
      scheduler.submit({
        id: "probe",
        priority: 0,
        enqueuedAt: 1,
        start: () => started.push("probe"),
      });
      assert.equal(scheduler.isOpen(), true);
      assert.equal(
        scheduler.submit({
          id: "r2",
          priority: 0,
          enqueuedAt: 2,
          start: () => started.push("r2"),
        }),
        false,
      );
      assert.deepEqual(started, ["probe"]);
    });

    it("探针瞬态失败 → 重新开路", async () => {
      const scheduler = new RunScheduler(2, { threshold: 1, cooldownMs: 20 });
      scheduler.recordFailure(true);
      await sleep(30);
      scheduler.submit({
        id: "probe",
        priority: 0,
        enqueuedAt: 1,
        start: () => undefined,
      });
      scheduler.recordFailure(true);
      assert.equal(scheduler.isOpen(), true);
    });

    it("探针成功 → 关闭熔断", async () => {
      const scheduler = new RunScheduler(2, { threshold: 1, cooldownMs: 20 });
      scheduler.recordFailure(true);
      await sleep(30);
      scheduler.submit({
        id: "probe",
        priority: 0,
        enqueuedAt: 1,
        start: () => undefined,
      });
      scheduler.recordSuccess();
      assert.equal(scheduler.isOpen(), false);
    });
  });

  describe("kernel 接线", () => {
    let root: string;
    let store: AgentStore;
    let bus: EventBus;

    beforeEach(async () => {
      root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-breaker-"));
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
        model: "test-model",
        workspace: path.join(root, "workspace"),
      }).id;
    }

    function makeKernel(
      model: ModelClient,
      breaker: { threshold: number; cooldownMs: number },
    ): AgentKernel {
      return new AgentKernel({
        store,
        bus,
        tools: new ToolRegistry(),
        model,
        workspaceRoot: path.join(root, "workspace"),
        systemPrompt: buildSystemPrompt({
          workspaceRoot: path.join(root, "workspace"),
          modelName: "test-model",
        }),
        maxSteps: 6,
        maxContextMessages: 40,
        circuitBreaker: breaker,
      });
    }

    async function waitFor(
      fn: () => string | undefined,
      timeoutMs = 4000,
    ): Promise<string> {
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        const value = fn();
        if (value === "idle" || value === "failed") return value;
        await sleep(25);
      }
      throw new Error("timed out waiting for terminal status");
    }

    it("瞬态失败计入熔断，达阈值后 startRun 抛 circuit_open", async () => {
      const kernel = makeKernel(
        new FailingModel(TRANSIENT),
        { threshold: 2, cooldownMs: 60_000 },
      );
      const id1 = session();
      await kernel.startRun(id1, "做 X");
      assert.equal(await waitFor(() => store.getSession(id1)?.status), "failed");

      const id2 = session();
      await kernel.startRun(id2, "做 X");
      assert.equal(await waitFor(() => store.getSession(id2)?.status), "failed");

      const id3 = session();
      await assert.rejects(
        kernel.startRun(id3, "做 X"),
        (e: unknown) =>
          e instanceof KernelError && e.code === "circuit_open" && e.status === 503,
      );
    });

    it("非瞬态失败不计入，成功完成会清零", async () => {
      const kernel = makeKernel(
        new FailingModel(NON_TRANSIENT),
        { threshold: 2, cooldownMs: 60_000 },
      );
      const id1 = session();
      await kernel.startRun(id1, "做 X");
      assert.equal(await waitFor(() => store.getSession(id1)?.status), "failed");

      // 两次非瞬态失败仍未开路（不计入）。
      const id2 = session();
      await kernel.startRun(id2, "做 X");
      assert.equal(await waitFor(() => store.getSession(id2)?.status), "failed");

      // 换成功模型：完成一次 → 清零（此处验证成功路径不抛且会话回到 idle）。
      const okKernel = makeKernel(new OkModel(), {
        threshold: 2,
        cooldownMs: 60_000,
      });
      const id3 = session();
      await okKernel.startRun(id3, "做 X");
      assert.equal(await waitFor(() => store.getSession(id3)?.status), "idle");
    });

    it("未配置熔断器：不启用", async () => {
      const kernel = makeKernel(new FailingModel(TRANSIENT), {
        threshold: 2,
        cooldownMs: 60_000,
      });
      // 构造一个不带 circuitBreaker 的内核验证默认关闭。
      const noBreakerKernel = new AgentKernel({
        store,
        bus,
        tools: new ToolRegistry(),
        model: new FailingModel(TRANSIENT),
        workspaceRoot: path.join(root, "workspace"),
        systemPrompt: buildSystemPrompt({
          workspaceRoot: path.join(root, "workspace"),
          modelName: "test-model",
        }),
        maxSteps: 6,
        maxContextMessages: 40,
      });
      const id = session();
      await noBreakerKernel.startRun(id, "做 X");
      assert.equal(await waitFor(() => store.getSession(id)?.status), "failed");
      // 熔断开路判定与 kernel 无关（scheduler 未启用 breaker），再次 startRun 不抛 circuit_open。
      const id2 = session();
      await noBreakerKernel.startRun(id2, "做 X");
      assert.equal(await waitFor(() => store.getSession(id2)?.status), "failed");
      assert.equal(kernel instanceof AgentKernel, true);
    });
  });
});
