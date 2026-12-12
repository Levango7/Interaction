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
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "prism-toolstats-"));
  store = new AgentStore(path.join(tmpDir, "agent.db"), tmpDir);
});

afterEach(async () => {
  store.close();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("AgentStore tool_call_outcomes", () => {
  it("record → toolStats 聚合 total/ok/error/successRate", () => {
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
      outcome: "ok",
    });
    store.recordToolOutcome({
      toolCallId: "c3",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "error",
      errorCode: "tool_failed",
    });

    const stats = store.toolStats();
    assert.equal(stats.length, 1);
    const read = stats[0];
    assert.equal(read?.toolName, "workspace_read");
    assert.equal(read?.total, 3);
    assert.equal(read?.ok, 2);
    assert.equal(read?.error, 1);
    assert.equal(read?.successRate, Number((2 / 3).toFixed(4)));
    assert.deepEqual(read?.failureCodes, { tool_failed: 1 });
  });

  it("tool_call_id 幂等：重复记账只计一次", () => {
    for (let i = 0; i < 2; i += 1) {
      store.recordToolOutcome({
        toolCallId: "c1",
        sessionId: "s1",
        runId: "r1",
        toolName: "workspace_read",
        outcome: "ok",
      });
    }
    const stats = store.toolStats("s1", "workspace_read");
    assert.equal(stats[0]?.total, 1);
  });

  it("按 sessionId 过滤", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "ok",
    });
    store.recordToolOutcome({
      toolCallId: "c2",
      sessionId: "s2",
      runId: "r2",
      toolName: "workspace_read",
      outcome: "ok",
    });
    assert.equal(store.toolStats("s1").length, 1);
    assert.equal(store.toolStats("s1")[0]?.total, 1);
    assert.equal(store.toolStats("s2").length, 1);
    assert.equal(store.toolStats().length, 1, "同工具名聚成一行");
  });

  it("按 toolName 过滤", () => {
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
      toolName: "workspace_write",
      outcome: "error",
      errorCode: "tool_failed",
    });
    const stats = store.toolStats(undefined, "workspace_write");
    assert.equal(stats.length, 1);
    assert.equal(stats[0]?.toolName, "workspace_write");
    assert.equal(stats[0]?.error, 1);
    assert.equal(stats[0]?.successRate, 0);
  });

  it("失败码分布多码聚合", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "shell_run",
      outcome: "error",
      errorCode: "tool_failed",
    });
    store.recordToolOutcome({
      toolCallId: "c2",
      sessionId: "s1",
      runId: "r1",
      toolName: "shell_run",
      outcome: "error",
      errorCode: "tool_failed",
    });
    store.recordToolOutcome({
      toolCallId: "c3",
      sessionId: "s1",
      runId: "r1",
      toolName: "shell_run",
      outcome: "error",
      errorCode: "timeout",
    });
    const stat = store.toolStats("s1", "shell_run")[0];
    assert.deepEqual(stat?.failureCodes, { tool_failed: 2, timeout: 1 });
  });

  it("成功调用 failureCodes 为空对象", () => {
    store.recordToolOutcome({
      toolCallId: "c1",
      sessionId: "s1",
      runId: "r1",
      toolName: "workspace_read",
      outcome: "ok",
    });
    const stat = store.toolStats("s1", "workspace_read")[0];
    assert.deepEqual(stat?.failureCodes, {});
    assert.equal(stat?.successRate, 1);
  });

  it("空表返回空数组", () => {
    assert.deepEqual(store.toolStats(), []);
  });
});

describe("kernel toolStats + recording hook", () => {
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

  /* 首个用户消息触发一次工具调用，工具结果消息收尾。
     按消息角色判定（不靠共享计数器），多次 startRun 互不干扰。 */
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

  it("只读工具成功调用被记账并聚合", async () => {
    const sessionId = await makeSession();
    const kernel = makeKernel(scriptedModel("workspace_list", '{"path":"."}'));
    await kernel.startRun(sessionId, "list files");
    await waitFor(() =>
      kernel.toolStats(sessionId).length > 0 ? true : undefined,
    );
    await waitFor(() =>
      store.getSession(sessionId)?.status === "idle" ? true : undefined,
    );

    const stats = kernel.toolStats(sessionId);
    assert.equal(stats.length, 1);
    assert.equal(stats[0]?.toolName, "workspace_list");
    assert.equal(stats[0]?.total, 1);
    assert.equal(stats[0]?.ok, 1);
    assert.equal(stats[0]?.error, 0);
    assert.equal(stats[0]?.successRate, 1);
  });

  it("工具执行失败被记账为 error + 失败码", async () => {
    const sessionId = await makeSession();
    const kernel = makeKernel(
      scriptedModel("workspace_read", '{"path":"missing.md"}'),
    );
    await kernel.startRun(sessionId, "read missing");
    await waitFor(() =>
      kernel.toolStats(sessionId).length > 0 ? true : undefined,
    );
    await waitFor(() =>
      store.getSession(sessionId)?.status === "idle" ? true : undefined,
    );

    const stats = kernel.toolStats(sessionId);
    assert.equal(stats.length, 1);
    assert.equal(stats[0]?.toolName, "workspace_read");
    assert.equal(stats[0]?.total, 1);
    assert.equal(stats[0]?.error, 1);
    assert.equal(stats[0]?.ok, 0);
    assert.equal(stats[0]?.successRate, 0);
    assert.deepEqual(stats[0]?.failureCodes, { tool_failed: 1 });
  });

  it("toolStats 不带会话参数时跨会话聚合", async () => {
    const s1 = await makeSession();
    const s2 = await makeSession();
    const kernel = makeKernel(scriptedModel("workspace_list", '{"path":"."}'));
    await kernel.startRun(s1, "list");
    await waitFor(() =>
      kernel.toolStats(s1).length > 0 ? true : undefined,
    );
    await kernel.startRun(s2, "list");
    await waitFor(() =>
      kernel.toolStats(s2).length > 0 ? true : undefined,
    );
    await waitFor(() =>
      store.getSession(s1)?.status === "idle" &&
      store.getSession(s2)?.status === "idle"
        ? true
        : undefined,
    );

    assert.equal(kernel.toolStats().length, 1);
    assert.equal(kernel.toolStats()[0]?.total, 2);
    assert.equal(kernel.toolStats(s1)[0]?.total, 1);
    assert.equal(kernel.toolStats(s2)[0]?.total, 1);
  });
});
