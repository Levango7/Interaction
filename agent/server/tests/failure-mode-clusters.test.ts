import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel } from "../src/kernel.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient } from "../src/types.js";

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for condition");
}

let tmpDir: string;
let store: AgentStore;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "prism-fclusters-"));
  store = new AgentStore(path.join(tmpDir, "agent.db"), tmpDir);
});

afterEach(async () => {
  store.close();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("AgentStore failureModeClusters", () => {
  it("按语义类别聚成一簇，跨工具", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
      errorKind: "arguments",
    });
    store.recordToolOutcome({
      toolCallId: "c2",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_edit",
      outcome: "error",
      errorCode: "invalid_arguments",
      errorKind: "arguments",
    });
    store.recordToolOutcome({
      toolCallId: "c3",
      sessionId: "s2",
      runId: "r2",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
      errorKind: "arguments",
    });

    const clusters = store.failureModeClusters();
    assert.equal(clusters.length, 1);
    const cluster = clusters[0];
    assert.equal(cluster?.kind, "arguments");
    assert.equal(cluster?.count, 3);
    assert.equal(cluster?.toolCount, 2);
    assert.deepEqual(cluster?.toolNames, ["workspace_edit", "workspace_read"]);
    assert.equal(cluster?.sessions, 2);
    assert.equal(cluster?.exampleTool, "workspace_read");
    assert.ok(cluster?.firstSeenAt <= cluster?.lastSeenAt);
  });

  it("不同语义类别分成不同簇，按次数降序", () => {
    for (let i = 0; i < 3; i += 1) {
      store.recordToolOutcome({
        toolCallId: `p${i}`,
        sessionId: "s1",
        runId: "r1",
        toolName: "workspace_read",
        outcome: "error",
        errorCode: "tool_failed",
        errorKind: "permission",
      });
    }
    store.recordToolOutcome({
      toolCallId: "t1",
      sessionId: "s1",
      runId: "r1",
      toolName: "shell_run",
      outcome: "error",
      errorCode: "timeout",
      errorKind: "transient",
    });

    const clusters = store.failureModeClusters();
    assert.equal(clusters.length, 2);
    assert.equal(clusters[0]?.kind, "permission");
    assert.equal(clusters[0]?.count, 3);
    assert.equal(clusters[1]?.kind, "transient");
    assert.equal(clusters[1]?.count, 1);
  });

  it("error_kind 为 NULL 的存量失败归入 unknown 桶", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
    });

    const clusters = store.failureModeClusters();
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0]?.kind, "unknown");
    assert.equal(clusters[0]?.count, 1);
  });

  it("成功调用不进聚类", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "ok",
      errorKind: "arguments",
    });
    assert.deepEqual(store.failureModeClusters(), []);
  });

  it("按 sessionId 过滤", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
      errorKind: "arguments",
    });
    store.recordToolOutcome({
      toolCallId: "c2",
      sessionId: "s2",
      runId: "r2",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
      errorKind: "arguments",
    });
    const clusters = store.failureModeClusters("s1");
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0]?.count, 1);
    assert.equal(clusters[0]?.sessions, 1);
  });

  it("按 toolName 过滤", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
      errorKind: "arguments",
    });
    store.recordToolOutcome({
      toolCallId: "c2",
      sessionId: "s1",
      runId: "r1",
      toolName: "shell_run",
      outcome: "error",
      errorCode: "timeout",
      errorKind: "transient",
    });
    const clusters = store.failureModeClusters(undefined, "shell_run");
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0]?.kind, "transient");
  });

  it("空表返回空数组", () => {
    assert.deepEqual(store.failureModeClusters(), []);
  });
});

describe("kernel failureModeClusters + recording hook", () => {
  function makeKernel(model: ModelClient): AgentKernel {
    return new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model,
      workspaceRoot: path.join(tmpDir, "workspace"),
      systemPrompt: "test",
      maxSteps: 6,
      maxContextMessages: 40,
    });
  }

  async function makeSession(): Promise<string> {
    await fs.mkdir(path.join(tmpDir, "workspace"), { recursive: true });
    return store.createSession({
      model: "fake",
      workspace: path.join(tmpDir, "workspace"),
    }).id;
  }

  function scriptedModel(toolName: string, args: string): ModelClient {
    let seq = 0;
    return {
      name: "scripted",
      isDemo: true,
      async complete(request) {
        const last = request.messages[request.messages.length - 1];
        if (last?.role === "user") {
          seq += 1;
          return {
            content: "",
            toolCalls: [
              { id: "t" + String(seq), name: toolName, arguments: args },
            ],
          };
        }
        return { content: "done", toolCalls: [] };
      },
    };
  }

  it("工具执行失败被按语义类别聚类", async () => {
    const sessionId = await makeSession();
    // 读一个目录 → "not a file" → kind=arguments
    await fs.mkdir(path.join(tmpDir, "workspace", "subdir"), {
      recursive: true,
    });
    const kernel = makeKernel(
      scriptedModel("workspace_read", '{"path":"subdir"}'),
    );
    await kernel.startRun(sessionId, "read a directory");
    await waitFor(() =>
      store.getSession(sessionId)?.status === "idle" ? true : undefined,
    );

    const clusters = kernel.failureModeClusters();
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0]?.kind, "arguments");
    assert.equal(clusters[0]?.count, 1);
    assert.equal(clusters[0]?.exampleTool, "workspace_read");
  });

  it("同一语义类别跨会话聚成一簇", async () => {
    await fs.mkdir(path.join(tmpDir, "workspace", "subdir"), {
      recursive: true,
    });
    // 两轮：不同会话都读目录 → "not a file" → arguments
    const kernel = makeKernel(
      scriptedModel("workspace_read", '{"path":"subdir"}'),
    );
    const sessionId = await makeSession();
    await kernel.startRun(sessionId, "read a directory");
    await waitFor(() =>
      store.getSession(sessionId)?.status === "idle" ? true : undefined,
    );
    const sessionId2 = await makeSession();
    await kernel.startRun(sessionId2, "read a directory again");
    await waitFor(() =>
      store.getSession(sessionId2)?.status === "idle" ? true : undefined,
    );

    const clusters = kernel.failureModeClusters();
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0]?.kind, "arguments");
    assert.equal(clusters[0]?.count, 2);
    assert.equal(clusters[0]?.sessions, 2);
  });

  it("failureModeClusters 可按会话过滤", async () => {
    await fs.mkdir(path.join(tmpDir, "workspace", "subdir"), {
      recursive: true,
    });
    const kernel = makeKernel(
      scriptedModel("workspace_read", '{"path":"subdir"}'),
    );
    const sessionId = await makeSession();
    await kernel.startRun(sessionId, "read a directory");
    await waitFor(() =>
      store.getSession(sessionId)?.status === "idle" ? true : undefined,
    );

    const clusters = kernel.failureModeClusters(sessionId);
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0]?.count, 1);
    assert.equal(clusters[0]?.sessions, 1);
  });
});
