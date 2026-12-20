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

async function waitFor(fn: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out waiting for condition");
}

describe("增量 mutation ledger checkpoint", () => {
  let root: string;
  let workspace: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-ledger-"));
    workspace = path.join(root, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    store = new AgentStore(path.join(root, "agent.db"));
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("非只读工具完成后、下一次模型调用前，mutation 账本已落到 checkpoint", async () => {
    const tools = new ToolRegistry([]);
    const sideEffect: ToolDefinition = {
      name: "side_effect_tool",
      description: "test-only side effect",
      parameters: { type: "object", properties: {} },
      requiresApproval: false,
      readOnly: false,
      parse: (args) => args as Record<string, unknown>,
      invoke: async () => ({ content: JSON.stringify({ ok: true }) }),
    };
    tools.register(sideEffect);

    let secondCallResolve: (() => void) | undefined;
    const secondCallSeen = new Promise<void>((resolve) => {
      secondCallResolve = resolve;
    });
    let releaseResolve: (() => void) | undefined;
    const release = new Promise<void>((resolve) => {
      releaseResolve = resolve;
    });
    let calls = 0;
    const model: ModelClient = {
      name: "spy",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [{ id: "c1", name: "side_effect_tool", arguments: "{}" }],
          };
        }
        secondCallResolve?.();
        await release;
        return { content: "done", toolCalls: [] };
      },
    };
    const kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools,
      model,
      workspaceRoot: workspace,
      systemPrompt: buildSystemPrompt({ workspaceRoot: workspace, modelName: "spy" }),
      maxSteps: 3,
      maxContextMessages: 40,
    });
    const id = store.createSession({ model: "spy", workspace }).id;
    await kernel.startRun(id, "do side effect");
    await secondCallSeen;
    // 此时 run 仍卡在第二次模型调用，success cleanup 尚未发生。
    assert.equal(store.getSession(id)?.status, "running");
    const checkpoint = store.getLatestRunCheckpoint(id);
    assert.ok(checkpoint, "工具成功后应立即有 checkpoint");
    assert.ok(
      checkpoint.mutations.some((item) => {
        const record = item as Record<string, unknown>;
        return record.tool === "side_effect_tool" && record.opaque === true;
      }),
      "checkpoint 必须包含已发生的 side-effect 账本",
    );
    releaseResolve?.();
    await waitFor(() => store.getSession(id)?.status === "idle");
    assert.equal(
      store.getLatestRunCheckpoint(id),
      null,
      "成功完成仍会清掉 checkpoint",
    );
  });

  it("启动恢复生成 interrupted checkpoint 时保留增量账本而非写回 []", () => {
    const id = store.createSession({ model: "idle", workspace }).id;
    store.saveRunCheckpoint({
      runId: "crashed-run",
      sessionId: id,
      status: "interrupted",
      goal: "写文件",
      planSteps: [],
      toolCounts: {},
      mutations: [{ tool: "workspace_write", path: "a.txt", content: "x" }],
      steps: 1,
    });
    store.updateSession(id, { status: "running" });
    const recovered = store.recoverInterruptedRuns();
    assert.equal(recovered.running, 1);
    const checkpoint = store.getLatestRunCheckpoint(id);
    assert.ok(checkpoint);
    assert.equal(checkpoint.status, "interrupted");
    assert.deepEqual(checkpoint.mutations, [
      { tool: "workspace_write", path: "a.txt", content: "x" },
    ]);
  });
});
