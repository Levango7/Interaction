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
import type { ModelClient, ModelResponse } from "../src/types.js";

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 5000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for condition");
}

describe("run checkpoint / resume", () => {
  let root: string;
  let store: AgentStore;
  let tools: ToolRegistry;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-checkpoint-"));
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

  it("失败的 run 落 checkpoint，下一次 run 注入 resume_context，成功后清掉", async () => {
    const id = session();
    const failing: ModelClient = {
      name: "fail-test",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        throw new Error("provider exploded");
      },
    };
    await kernelFor(failing).startRun(id, "finish the quarterly report");
    await waitFor(() => (store.getSession(id)?.status === "failed" ? true : undefined));

    const checkpoint = store.getLatestRunCheckpoint(id);
    assert.ok(checkpoint, "失败后必须有 checkpoint");
    assert.equal(checkpoint.status, "failed");
    assert.equal(checkpoint.goal, "finish the quarterly report");
    assert.match(checkpoint.lastError ?? "", /provider exploded/);

    let sawResume = false;
    let sawGoal = false;
    let resumeRole = "";
    const resumeModel: ModelClient = {
      name: "resume-test",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        const text = request.messages
          .map((message) => String(message.content ?? ""))
          .join("\n");
        const holder = request.messages.find((message) =>
          String(message.content ?? "").includes("<resume_context>"),
        );
        resumeRole = holder?.role ?? "";
        sawResume = text.includes("<resume_context>");
        sawGoal = text.includes("finish the quarterly report");
        return { content: "done", toolCalls: [] };
      },
    };
    await kernelFor(resumeModel).startRun(id, "continue");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    assert.equal(sawResume, true, "下一次 run 必须看到 resume_context");
    assert.equal(sawGoal, true, "resume_context 必须带原目标");
    assert.equal(
      resumeRole,
      "system",
      "resume_context 是宿主交接，必须以 system 注入而不是伪装成用户消息",
    );
    assert.equal(
      store.getLatestRunCheckpoint(id),
      null,
      "成功后必须清掉该会话的 checkpoint",
    );
  });

  it("启动恢复会为中断的会话创建 interrupted checkpoint", () => {
    const id = session();
    store.addMessage({ sessionId: id, role: "user", content: "restore me" });
    store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "workspace_read", arguments: "{}" }],
    });
    store.addMessage({
      sessionId: id,
      role: "tool",
      content: JSON.stringify({ error: "ETIMEDOUT" }),
      toolCallId: "c1",
      toolName: "workspace_read",
    });
    store.savePlan(id, [
      { id: "step-1", title: "读配置", status: "done" },
      { id: "step-2", title: "改配置", status: "pending" },
    ]);
    store.updateSession(id, { status: "running" });

    const recovered = store.recoverInterruptedRuns();
    assert.equal(recovered.running, 1);
    assert.equal(store.getSession(id)?.status, "failed");

    const checkpoint = store.getLatestRunCheckpoint(id);
    assert.ok(checkpoint, "恢复时必须留下 checkpoint");
    assert.equal(checkpoint.status, "interrupted");
    assert.equal(checkpoint.goal, "restore me");
    assert.equal(checkpoint.toolCounts.workspace_read, 1);
    assert.match(checkpoint.lastError ?? "", /ETIMEDOUT/);
    assert.equal(checkpoint.planSteps.length, 2);
  });

  it("取消等待审批的 run 会留下 cancelled checkpoint", async () => {
    const id = session();
    const model: ModelClient = {
      name: "cancel-test",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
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
      },
    };
    const kernel = kernelFor(model);
    const { runId } = await kernel.startRun(id, "write x");
    await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    assert.equal(kernel.cancel(runId), true);
    const checkpoint = store.getLatestRunCheckpoint(id);
    assert.ok(checkpoint, "取消后必须有 checkpoint");
    assert.equal(checkpoint.status, "cancelled");
  });

  it("删除会话会连带删除 checkpoint", () => {
    const id = session();
    store.saveRunCheckpoint({
      runId: "run-1",
      sessionId: id,
      status: "failed",
      goal: "goal",
      planSteps: [],
      lastError: null,
      toolCounts: {},
      mutations: [],
      steps: 0,
    });
    assert.ok(store.getLatestRunCheckpoint(id));
    store.deleteSession(id);
    assert.equal(store.getLatestRunCheckpoint(id), null);
  });

  it("同一会话只保留最近 5 条 checkpoint", () => {
    const id = session();
    for (let index = 0; index < 7; index += 1) {
      store.saveRunCheckpoint({
        runId: "run-" + String(index),
        sessionId: id,
        status: "failed",
        goal: "goal-" + String(index),
        planSteps: [],
        lastError: null,
        toolCounts: {},
        mutations: [],
        steps: index,
      });
    }
    assert.equal(store.getRunCheckpoint("run-0"), undefined);
    assert.equal(store.getRunCheckpoint("run-1"), undefined);
    assert.ok(store.getRunCheckpoint("run-2"));
    assert.ok(store.getRunCheckpoint("run-6"));
  });
});
