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
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "prism-fmodes-"));
  store = new AgentStore(path.join(tmpDir, "agent.db"), tmpDir);
});

afterEach(async () => {
  store.close();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("AgentStore failureModes", () => {
  it("按 工具名 × 失败码 聚合成一个模式", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
    });
    store.recordToolOutcome({
      toolCallId: "c2",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
    });
    store.recordToolOutcome({
      toolCallId: "c3",
      sessionId: "s2",
      runId: "r2",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
    });

    const modes = store.failureModes();
    assert.equal(modes.length, 1);
    const mode = modes[0];
    assert.equal(mode?.toolName, "workspace_read");
    assert.equal(mode?.errorCode, "tool_failed");
    assert.equal(mode?.count, 3);
    assert.equal(mode?.sessions, 2);
    assert.equal(mode?.exampleSessionId, "s2");
    assert.ok(mode?.firstSeenAt <= mode?.lastSeenAt);
  });

  it("不同失败码分成不同模式，按次数降序", () => {
    for (let i = 0; i < 2; i += 1) {
      store.recordToolOutcome({
        toolCallId: `a${i}`,
        sessionId: "s1",
        runId: "r1",
        toolName: "shell_run",
        outcome: "error",
        errorCode: "timeout",
      });
    }
    store.recordToolOutcome({
      toolCallId: "b1",
      sessionId: "s1",
      runId: "r1",
      toolName: "shell_run",
      outcome: "error",
      errorCode: "tool_failed",
    });

    const modes = store.failureModes();
    assert.equal(modes.length, 2);
    assert.equal(modes[0]?.errorCode, "timeout");
    assert.equal(modes[0]?.count, 2);
    assert.equal(modes[1]?.errorCode, "tool_failed");
    assert.equal(modes[1]?.count, 1);
  });

  it("成功调用与无失败码的错误都不进聚类", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "ok",
    });
    store.recordToolOutcome({
      toolCallId: "c2",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "error",
    });
    assert.deepEqual(store.failureModes(), []);
  });

  it("按 sessionId 过滤", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
    });
    store.recordToolOutcome({
      toolCallId: "c2",
      sessionId: "s2",
      runId: "r2",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
    });
    const modes = store.failureModes("s1");
    assert.equal(modes.length, 1);
    assert.equal(modes[0]?.count, 1);
    assert.equal(modes[0]?.sessions, 1);
    assert.equal(modes[0]?.exampleSessionId, "s1");
  });

  it("按 toolName 过滤", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
    });
    store.recordToolOutcome({
      toolCallId: "c2",
      sessionId: "s1",
      runId: "r1",
      toolName: "shell_run",
      outcome: "error",
      errorCode: "timeout",
    });
    const modes = store.failureModes(undefined, "shell_run");
    assert.equal(modes.length, 1);
    assert.equal(modes[0]?.toolName, "shell_run");
    assert.equal(modes[0]?.errorCode, "timeout");
  });

  it("空表返回空数组", () => {
    assert.deepEqual(store.failureModes(), []);
  });
});

describe("kernel failureModes + recording hook", () => {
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

  it("工具执行失败被聚类为失败模式", async () => {
    const sessionId = await makeSession();
    const kernel = makeKernel(
      scriptedModel("workspace_read", '{"path":"missing.md"}'),
    );
    await kernel.startRun(sessionId, "read missing");
    await waitFor(() =>
      kernel.failureModes(sessionId).length > 0 ? true : undefined,
    );
    await waitFor(() =>
      store.getSession(sessionId)?.status === "idle" ? true : undefined,
    );

    const modes = kernel.failureModes(sessionId);
    assert.equal(modes.length, 1);
    assert.equal(modes[0]?.toolName, "workspace_read");
    assert.equal(modes[0]?.errorCode, "tool_failed");
    assert.equal(modes[0]?.count, 1);
    assert.equal(modes[0]?.sessions, 1);
    assert.equal(modes[0]?.exampleSessionId, sessionId);
  });

  it("跨会话聚合同一失败模式", async () => {
    const s1 = await makeSession();
    const s2 = await makeSession();
    const kernel = makeKernel(
      scriptedModel("workspace_read", '{"path":"missing.md"}'),
    );
    await kernel.startRun(s1, "read missing");
    await waitFor(() =>
      kernel.failureModes(s1).length > 0 ? true : undefined,
    );
    await kernel.startRun(s2, "read missing");
    await waitFor(() =>
      kernel.failureModes(s2).length > 0 ? true : undefined,
    );
    await waitFor(() =>
      store.getSession(s1)?.status === "idle" &&
      store.getSession(s2)?.status === "idle"
        ? true
        : undefined,
    );

    const all = kernel.failureModes();
    assert.equal(all.length, 1);
    assert.equal(all[0]?.count, 2);
    assert.equal(all[0]?.sessions, 2);
    assert.equal(all[0]?.exampleSessionId, s2);
    assert.equal(kernel.failureModes(s1)[0]?.count, 1);
    assert.equal(kernel.failureModes(s2)[0]?.count, 1);
  });
});
