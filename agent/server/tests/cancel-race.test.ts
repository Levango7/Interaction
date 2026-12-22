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

describe("取消竞态", () => {
  let root: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-cancel-race-"));
    store = new AgentStore(path.join(root, "agent.db"));
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("多工具调用中途取消：不建审批、不追加重复 tool 响应", async () => {
    const id = store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
    const slowRead: ToolDefinition = {
      name: "slow_read",
      description: "slow readonly tool",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      requiresApproval: false,
      readOnly: true,
      parse(input) {
        return input as Record<string, unknown>;
      },
      async invoke() {
        await sleep(150);
        return { content: JSON.stringify({ ok: true }) };
      },
    };
    const fakeWrite: ToolDefinition = {
      name: "fake_write",
      description: "write tool that would need approval",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      requiresApproval: true,
      readOnly: false,
      parse(input) {
        return input as Record<string, unknown>;
      },
      async invoke() {
        return { content: JSON.stringify({ ok: true }) };
      },
    };
    const model: ModelClient = {
      name: "two-calls",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        return {
          content: "",
          toolCalls: [
            { id: "r1", name: "slow_read", arguments: "{}" },
            { id: "w1", name: "fake_write", arguments: "{}" },
          ],
        };
      },
    };
    const kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry([slowRead, fakeWrite]),
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "two-calls",
      }),
      maxSteps: 4,
      maxContextMessages: 40,
    });

    const { runId } = await kernel.startRun(id, "do two calls");
    await waitFor(() =>
      store
        .listEvents(id)
        .find(
          (event) =>
            event.type === "tool.started" &&
            event.payload.name === "slow_read",
        ),
    );
    assert.equal(kernel.cancel(runId), true);
    await sleep(350);

    assert.equal(store.getSession(id)?.status, "cancelled");
    assert.equal(store.listApprovals(id).length, 0, "取消后不得再建审批");
    const toolMessages = store
      .listMessages(id)
      .filter((message) => message.role === "tool");
    assert.equal(toolMessages.length, 2, "每个未答复调用只收口一次");
    assert.deepEqual(
      toolMessages.map((message) => message.toolCallId).sort(),
      ["r1", "w1"],
    );
    const byId = new Map(
      toolMessages.map((message) => [
        message.toolCallId,
        JSON.parse(message.content) as Record<string, unknown>,
      ]),
    );
    assert.equal(
      byId.get("r1")?.error,
      "tool_result_unknown",
      "已进入 dispatch 的调用被取消时必须标成结果未知",
    );
    assert.equal(
      byId.get("r1")?.reason,
      "run_cancelled_while_running",
    );
    assert.equal(
      byId.get("w1")?.error,
      "run_cancelled",
      "尚未 dispatch 的调用仍是未执行",
    );
    assert.equal(
      store
        .listEvents(id)
        .some((event) => event.type === "approval.requested"),
      false,
    );
  });
});
