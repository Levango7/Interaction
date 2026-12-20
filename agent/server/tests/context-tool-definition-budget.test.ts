import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel, type RunState } from "../src/kernel.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient, ToolDefinition } from "../src/types.js";

const idleModel: ModelClient = {
  name: "idle",
  isDemo: true,
  async complete() {
    return { content: "ok", toolCalls: [] };
  },
};

const hugeTool: ToolDefinition = {
  name: "huge_schema_tool",
  description: "schema ".repeat(1000),
  parameters: {
    type: "object",
    properties: {
      note: { type: "string", description: "x".repeat(1000) },
    },
  },
  requiresApproval: false,
  readOnly: true,
  parse: (args) => args as Record<string, unknown>,
  invoke: async () => ({ content: "{}" }),
};

describe("上下文裁剪预算计入工具定义", () => {
  let root: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-tool-budget-"));
    store = new AgentStore(path.join(root, "agent.db"));
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("工具 schema 变大使保留的消息更少；之前完全不计入预算", () => {
    const tools = new ToolRegistry([]);
    const kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools,
      model: idleModel,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "idle",
      }),
      maxSteps: 3,
      maxContextMessages: 40,
      contextTokenBudget: 3000,
    });
    const id = store.createSession({
      model: "idle",
      workspace: path.join(root, "workspace"),
    }).id;
    for (let index = 0; index < 12; index += 1) {
      store.addMessage({
        sessionId: id,
        role: "user",
        content: "第" + String(index) + "条 " + "x".repeat(240),
      });
    }
    const fakeRun = {
      sessionId: id,
      mode: "work",
      permissionMode: "ask",
      resumeContext: null,
      workspaceRoot: path.join(root, "workspace"),
      goal: "",
      startedAt: Date.now(),
      steps: 0,
      toolCallCounts: new Map(),
      duplicateCalls: new Map(),
      consecutiveFailures: 0,
      lastError: null,
      mutations: [],
    } as unknown as RunState;
    const build = (target: AgentKernel): unknown[] =>
      (
        target as unknown as {
          buildModelMessages: (
            sessionId: string,
            limit: number,
            mode: string | undefined,
            run: RunState,
          ) => unknown[];
        }
      ).buildModelMessages(id, 40, undefined, fakeRun);

    const before = build(kernel);
    tools.register(hugeTool);
    const after = build(kernel);

    assert.ok(before.length > after.length, "加入巨大的工具 schema 后应少保留消息");
    assert.ok(after.length >= 1, "至少保住最新消息");
  });
});
