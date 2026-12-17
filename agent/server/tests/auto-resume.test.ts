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
import type { ModelClient, ModelResponse, ToolDefinition } from "../src/types.js";

async function waitFor<T>(
  fn: () => T | undefined,
  timeoutMs = 5000,
): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out waiting for condition");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("控制面自动续跑", () => {
  let root: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-auto-resume-"));
    store = new AgentStore(path.join(root, "agent.db"));
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernelFor(
    model: ModelClient,
    autoResume: { maxAttempts: number; delayMs: number },
    tools: ToolRegistry = new ToolRegistry(),
  ): AgentKernel {
    return new AgentKernel({
      store,
      bus: new EventBus(),
      tools,
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: model.name,
      }),
      maxSteps: 8,
      maxContextMessages: 80,
      autoResume,
    });
  }

  function session(): string {
    return store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
  }

  function startedPayloads(id: string): Array<Record<string, unknown>> {
    return store
      .listEvents(id)
      .filter((event) => event.type === "run.started")
      .map((event) => event.payload);
  }

  it("瞬态失败后按 checkpoint 自动续跑，且不追加用户消息", async () => {
    const id = session();
    let calls = 0;
    const model: ModelClient = {
      name: "flaky",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) throw new Error("ECONNRESET while calling provider");
        return { content: "done", toolCalls: [] };
      },
    };

    const kernel = kernelFor(model, { maxAttempts: 1, delayMs: 10 });
    await kernel.startRun(id, "summarize the repository");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    assert.equal(calls, 2, "一次失败 + 一次自动续跑");
    const userMessages = store
      .listMessages(id)
      .filter((message) => message.role === "user");
    assert.equal(userMessages.length, 1, "续跑不应追加用户消息");
    const starts = startedPayloads(id);
    assert.equal(starts.length, 2);
    assert.equal(starts[1]?.autoResumed, true);
    assert.equal(store.getLatestRunCheckpoint(id), null);
  });

  it("自动续跑的 run.started 也带生效模式（含单次覆盖值）", async () => {
    const id = session();
    let calls = 0;
    const model: ModelClient = {
      name: "flaky-mode",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) throw new Error("ECONNRESET while calling provider");
        return { content: "done", toolCalls: [] };
      },
    };

    await kernelFor(model, { maxAttempts: 1, delayMs: 10 }).startRun(
      id,
      "summarize",
      { permissionMode: "acceptEdits" },
    );
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    const starts = startedPayloads(id);
    assert.equal(starts.length, 2);
    assert.equal(starts[0]?.permissionMode, "acceptEdits");
    assert.equal(starts[1]?.autoResumed, true);
    assert.equal(starts[1]?.permissionMode, "acceptEdits");
    assert.equal(store.getSession(id)?.permissionMode, "ask");
  });

  it("非瞬态错误不自动续跑", async () => {
    const id = session();
    let calls = 0;
    const model: ModelClient = {
      name: "auth-error",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        throw new Error("invalid api key");
      },
    };

    await kernelFor(model, { maxAttempts: 1, delayMs: 10 }).startRun(
      id,
      "do work",
    );
    await waitFor(() =>
      store.getSession(id)?.status === "failed" ? true : undefined,
    );
    await sleep(60);

    assert.equal(calls, 1);
    assert.equal(startedPayloads(id).length, 1);
  });

  it("已经发生写变更时不自动续跑，避免重复副作用", async () => {
    const id = session();
    let calls = 0;
    const model: ModelClient = {
      name: "write-then-fail",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              {
                id: "w1",
                name: "workspace_write",
                arguments: JSON.stringify({ path: "x.txt", content: "x" }),
              },
            ],
          };
        }
        throw new Error("ECONNRESET after write");
      },
    };

    const kernel = kernelFor(model, { maxAttempts: 1, delayMs: 10 });
    await kernel.startRun(id, "write x");
    const approval = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    await kernel.resolveApproval(approval.id, "approved");
    await waitFor(() =>
      store.getSession(id)?.status === "failed" ? true : undefined,
    );
    await sleep(60);

    assert.equal(calls, 2);
    assert.equal(
      startedPayloads(id).filter((payload) => payload.autoResumed).length,
      0,
    );
  });

  it("续跑次数受 maxAttempts 限制", async () => {
    const id = session();
    let calls = 0;
    const model: ModelClient = {
      name: "always-timeout",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        throw new Error("ETIMEDOUT calling provider");
      },
    };

    await kernelFor(model, { maxAttempts: 1, delayMs: 10 }).startRun(
      id,
      "do work",
    );
    await waitFor(() =>
      store.getSession(id)?.status === "failed" ? true : undefined,
    );
    await sleep(80);

    assert.equal(calls, 2, "初次 + 一次续跑，不会无限重试");
    assert.equal(store.getSession(id)?.status, "failed");
  });

  it("用户主动发消息会取消待执行的续跑", async () => {
    const id = session();
    let calls = 0;
    const model: ModelClient = {
      name: "fail-once",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) throw new Error("ECONNRESET once");
        return { content: "done", toolCalls: [] };
      },
    };

    const kernel = kernelFor(model, { maxAttempts: 1, delayMs: 800 });
    await kernel.startRun(id, "first try");
    await waitFor(() =>
      store.getSession(id)?.status === "failed" ? true : undefined,
    );
    await kernel.startRun(id, "manual retry");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    await sleep(900);

    assert.equal(calls, 2, "手动重试后不能再被定时器补一刀");
    assert.equal(
      startedPayloads(id).filter((payload) => payload.autoResumed).length,
      0,
    );
  });

  it("工具返回错误但副作用可能已发生时也不自动续跑", async () => {
    const id = session();
    let calls = 0;
    const model: ModelClient = {
      name: "side-effect-then-fail",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              { id: "fx1", name: "fake_write", arguments: "{}" },
            ],
          };
        }
        throw new Error("ECONNRESET after tool error");
      },
    };
    const fakeWrite: ToolDefinition = {
      name: "fake_write",
      description: "simulates a side effect that then reports failure",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      requiresApproval: false,
      readOnly: false,
      parse(input) {
        return input as Record<string, unknown>;
      },
      async invoke() {
        throw new Error("write failed after its side effect");
      },
    };

    await kernelFor(
      model,
      { maxAttempts: 1, delayMs: 10 },
      new ToolRegistry([fakeWrite]),
    ).startRun(id, "perform the side effect");
    await waitFor(() =>
      store.getSession(id)?.status === "failed" ? true : undefined,
    );
    await sleep(60);

    assert.equal(calls, 2);
    assert.equal(
      startedPayloads(id).filter((payload) => payload.autoResumed).length,
      0,
      "发起了非只读调用就不能假设没有副作用",
    );
  });
});
