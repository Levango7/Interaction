import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel, KernelError } from "../src/kernel.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient, ModelResponse } from "../src/types.js";

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 5000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out waiting for condition");
}

describe("显式续跑（resumeRun）", () => {
  let root: string;
  let store: AgentStore;
  let tools: ToolRegistry;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-explicit-resume-"));
    store = new AgentStore(path.join(root, "agent.db"));
    tools = new ToolRegistry();
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernelFor(model: ModelClient): AgentKernel {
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
    });
  }

  function session(): string {
    return store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
  }

  it("从失败 checkpoint 续跑：不追加用户消息，沿用原 mode 与审批策略", async () => {
    const id = session();
    let calls = 0;
    const seenTools: string[][] = [];
    const model: ModelClient = {
      name: "flaky-explicit",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        calls += 1;
        seenTools.push(request.tools.map((tool) => tool.name));
        if (calls === 1) throw new Error("invalid api key");
        return { content: "resumed done", toolCalls: [] };
      },
    };
    const kernel = kernelFor(model);
    await kernel.startRun(id, "refactor the module", {
      mode: "code",
      permissionMode: "acceptEdits",
    });
    await waitFor(() => (store.getSession(id)?.status === "failed" ? true : undefined));

    const checkpoint = store.getLatestRunCheckpoint(id);
    assert.equal(checkpoint?.status, "failed");
    assert.equal(checkpoint?.mode, "code");

    const resumed = kernel.resumeRun(id);
    assert.ok(resumed.runId.length > 0);
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    assert.equal(calls, 2, "失败一次 + 显式续跑一次");
    assert.equal(
      store.listMessages(id).filter((message) => message.role === "user").length,
      1,
      "续跑不应追加用户消息",
    );
    const starts = store
      .listEvents(id)
      .filter((event) => event.type === "run.started")
      .map((event) => event.payload);
    assert.equal(starts.length, 2);
    assert.equal(starts[0]?.resumed, undefined);
    assert.equal(starts[1]?.resumed, true);
    assert.equal(starts[1]?.autoResumed, undefined);
    assert.equal(starts[1]?.permissionMode, "acceptEdits");
    /* code 模式可见 git worktree 工具，但不暴露个人记忆工具；
       若续跑把 mode 回落成 work，remember 会出现、git_worktree_add 会消失。 */
    assert.equal(seenTools[1]?.includes("git_worktree_add"), true);
    assert.equal(seenTools[1]?.includes("remember"), false);
    assert.equal(store.getLatestRunCheckpoint(id), null, "完成后 checkpoint 清掉");
  });

  it("没有 checkpoint 时 409 not_resumable；非法参数 400；活动 run 期间 409 busy", async () => {
    const id = session();
    let calls = 0;
    let release: (() => void) | null = null;
    const model: ModelClient = {
      name: "flaky-errors",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) throw new Error("invalid api key");
        if (calls === 2) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return { content: "done", toolCalls: [] };
      },
    };
    const kernel = kernelFor(model);
    assert.throws(
      () => kernel.resumeRun(id),
      (error: unknown) =>
        error instanceof KernelError &&
        error.status === 409 &&
        error.code === "not_resumable",
    );

    await kernel.startRun(id, "fix the build");
    await waitFor(() => (store.getSession(id)?.status === "failed" ? true : undefined));

    assert.throws(
      () => kernel.resumeRun(id, { model: "missing-model" }),
      (error: unknown) =>
        error instanceof KernelError &&
        error.status === 400 &&
        error.code === "unknown_model",
    );
    assert.throws(
      () => kernel.resumeRun(id, { mode: "chaos" as never }),
      (error: unknown) =>
        error instanceof KernelError &&
        error.status === 400 &&
        error.code === "invalid_mode",
    );
    assert.throws(
      () => kernel.resumeRun(id, { permissionMode: "chaos" as never }),
      (error: unknown) =>
        error instanceof KernelError &&
        error.status === 400 &&
        error.code === "invalid_permission_mode",
    );

    const resumed = kernel.resumeRun(id);
    assert.throws(
      () => kernel.resumeRun(id),
      (error: unknown) =>
        error instanceof KernelError &&
        error.status === 409 &&
        error.code === "busy",
    );
    await waitFor(() => (release ? true : undefined));
    release?.();
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    assert.ok(resumed.runId.length > 0);
  });

  it("崩溃恢复的 interrupted checkpoint 保留最近一次 run 的模式/审批策略/推理档位与工作记忆", async () => {
    const id = session();
    store.recordRunSettings(id, {
      mode: "code",
      permissionMode: "acceptEdits",
      reasoningEffort: "high",
    });
    store.updateWorkingState(id, {
      goal: "refactor the module",
      addDecisions: ["keep public API"],
    });
    store.updateSession(id, { status: "running" });
    const recovered = store.recoverInterruptedRuns();
    assert.equal(recovered.running, 1);
    const checkpoint = store.getLatestRunCheckpoint(id);
    assert.equal(checkpoint?.status, "interrupted");
    assert.equal(checkpoint?.mode, "code");
    assert.equal(checkpoint?.permissionMode, "acceptEdits");
    assert.equal(checkpoint?.reasoningEffort, "high");
    assert.match(checkpoint?.workingState ?? "", /keep public API/);

    const seenTools: string[] = [];
    const model: ModelClient = {
      name: "post-crash",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        seenTools.push(...request.tools.map((tool) => tool.name));
        return { content: "resumed after crash", toolCalls: [] };
      },
    };
    const kernel = kernelFor(model);
    kernel.resumeRun(id);
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    /* code 模式可见 git worktree 工具但不暴露记忆工具；审批策略沿用 acceptEdits。 */
    assert.equal(seenTools.includes("git_worktree_add"), true);
    assert.equal(seenTools.includes("remember"), false);
    const starts = store
      .listEvents(id)
      .filter((event) => event.type === "run.started")
      .map((event) => event.payload);
    assert.equal(starts.at(-1)?.permissionMode, "acceptEdits");
    assert.equal(starts.at(-1)?.resumed, true);
  });

  it("没有 lastRun 记录的老库崩溃恢复回退到上一条 checkpoint 的模式设置", async () => {
    const id = session();
    store.updateSession(id, { status: "running" });
    store.saveRunCheckpoint({
      runId: "old-run",
      sessionId: id,
      status: "failed",
      goal: "old goal",
      mode: "design",
      permissionMode: "read-only",
      reasoningEffort: "low",
      planSteps: [],
      toolCounts: {},
      mutations: [],
      steps: 0,
    });
    store.recoverInterruptedRuns();
    const checkpoint = store.getLatestRunCheckpoint(id);
    assert.equal(checkpoint?.status, "interrupted");
    assert.equal(checkpoint?.mode, "design");
    assert.equal(checkpoint?.permissionMode, "read-only");
    assert.equal(checkpoint?.reasoningEffort, "low");
  });
});
