import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel } from "../src/kernel.js";
import type { ModelClient, ToolCall, ToolDefinition } from "../src/types.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import {
  MODE_HIDDEN_TOOLS,
  toolVisibleInAgentMode,
  visibleToolsForAgentMode,
} from "../src/tool-surface.js";

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out waiting for condition");
}

function dummyTool(name: string): ToolDefinition {
  return {
    name,
    description: "test-only tool",
    parameters: { type: "object", properties: {} },
    requiresApproval: false,
    readOnly: true,
    parse: (args) => args as Record<string, unknown>,
    invoke: async () => ({ content: "{}" }),
  };
}

/** 记录模型实际拿到的工具名与系统提示，第一轮可硬发指定调用。 */
function scriptedModel(
  calls: Array<{ name: string; arguments: string }> = [],
): {
  model: ModelClient;
  seenTools: string[][];
  seenSystemPrompts: string[];
} {
  const seenTools: string[][] = [];
  const seenSystemPrompts: string[] = [];
  let round = 0;
  const model: ModelClient = {
    name: "scripted",
    isDemo: true,
    async complete(request) {
      seenTools.push(request.tools.map((tool) => tool.name));
      seenSystemPrompts.push(request.messages[0]?.content ?? "");
      round += 1;
      if (round === 1 && calls.length > 0) {
        return {
          content: "",
          toolCalls: calls.map(
            (call, index): ToolCall => ({ ...call, id: "c" + String(index) }),
          ),
        };
      }
      return { content: "done", toolCalls: [] };
    },
  };
  return { model, seenTools, seenSystemPrompts };
}

describe("agent mode 工具面策略", () => {
  it("code 保留 git/shell/run_code，裁掉个人记忆与笔记", () => {
    const hidden = MODE_HIDDEN_TOOLS.code;
    assert.equal(hidden.has("git_worktree_add"), false);
    assert.equal(hidden.has("shell_run"), false);
    assert.equal(hidden.has("run_code"), false);
    assert.equal(hidden.has("remember"), true);
    assert.equal(hidden.has("note_add"), true);
  });

  it("work 保留记忆/笔记/子代理与 run_code，裁掉 git 与 shell", () => {
    const hidden = MODE_HIDDEN_TOOLS.work;
    assert.equal(hidden.has("git_worktree_list"), true);
    assert.equal(hidden.has("shell_run"), true);
    assert.equal(hidden.has("run_code"), false);
    assert.equal(hidden.has("remember"), false);
    assert.equal(hidden.has("note_add"), false);
    assert.equal(hidden.has("spawn_agent"), false);
  });

  it("design 裁掉 git/记忆/子代理/执行类工具，保留笔记与工作区能力", () => {
    const hidden = MODE_HIDDEN_TOOLS.design;
    for (const name of [
      "git_worktree_add",
      "remember",
      "spawn_agent",
      "spawn_agents_parallel",
      "shell_run",
      "run_code",
    ]) {
      assert.equal(hidden.has(name), true, name + " 应被 design 隐藏");
    }
    assert.equal(hidden.has("note_add"), false);
    assert.equal(hidden.has("workspace_write"), false);
    assert.equal(hidden.has("state_update"), false);
  });

  it("外部/未知工具名默认保持可见", () => {
    assert.equal(toolVisibleInAgentMode("scene_apply_theme", "design"), true);
  });

  it("过滤只作用于工具表，不改变注册表本身", () => {
    const tools = new ToolRegistry();
    const before = tools.list().map((tool) => tool.name);
    const visible = visibleToolsForAgentMode(tools.list(), "design").map(
      (tool) => tool.name,
    );
    assert.equal(tools.list().map((tool) => tool.name).join(","), before.join(","));
    assert.equal(visible.includes("git_worktree_add"), false);
    assert.equal(visible.includes("workspace_read"), true);
  });
});

describe("agent mode 工具面 — 内核判定", () => {
  let root: string;
  let store: AgentStore;
  let auditLog: Array<{ type: string; payload: Record<string, unknown> }>;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-surface-"));
    store = new AgentStore(path.join(root, "agent.db"));
    auditLog = [];
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernelFor(model: ModelClient, tools: ToolRegistry): AgentKernel {
    return new AgentKernel({
      store,
      bus: new EventBus(),
      tools,
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: "<tools>stale</tools>\nShell executor: enabled\n2b. old run_code rule\n7. old shell rule",
      maxSteps: 6,
      maxContextMessages: 40,
      audit: (type, payload) => auditLog.push({ type, payload }),
    });
  }

  function newSession(): string {
    return store.createSession({
      model: "scripted",
      workspace: path.join(root, "workspace"),
    }).id;
  }

  it("模型只看到当前模式的工具，提示词 <tools> 同步", async () => {
    const tools = new ToolRegistry();
    tools.register(dummyTool("shell_run"));
    tools.register(dummyTool("run_code"));
    const scripted = scriptedModel();
    const kernel = kernelFor(scripted.model, tools);
    const id = newSession();

    await kernel.startRun(id, "design a layout", { mode: "design" });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    const names = scripted.seenTools[0] ?? [];
    assert.equal(names.includes("git_worktree_add"), false);
    assert.equal(names.includes("remember"), false);
    assert.equal(names.includes("spawn_agent"), false);
    assert.equal(names.includes("shell_run"), false);
    assert.equal(names.includes("run_code"), false);
    assert.equal(names.includes("note_add"), true);
    assert.equal(names.includes("workspace_write"), true);

    const prompt = scripted.seenSystemPrompts[0] ?? "";
    assert.match(prompt, /<tools>\n[^<]*workspace_write/);
    assert.equal(prompt.includes("git_worktree_add"), false);
    assert.equal(prompt.includes("2b. old run_code rule"), false);
    assert.equal(prompt.includes("7. old shell rule"), false);
    assert.equal(prompt.includes("Shell executor: disabled in this mode"), true);
  });

  it("work 模式下硬发 git 工具：明确拒绝、不建审批、留审计", async () => {
    const tools = new ToolRegistry();
    const scripted = scriptedModel([
      {
        name: "git_worktree_add",
        arguments: JSON.stringify({ path: "../escape" }),
      },
    ]);
    const kernel = kernelFor(scripted.model, tools);
    const id = newSession();

    await kernel.startRun(id, "make a worktree", { mode: "work" });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    const toolMessages = store
      .listMessages(id)
      .filter((message) => message.role === "tool");
    assert.equal(toolMessages.length, 1);
    const content = toolMessages[0]?.content ?? "";
    assert.match(content, /tool_not_available_in_mode/);
    assert.match(content, /"mode":"work"|"mode": "work"/);
    assert.equal(store.listApprovals(id).length, 0);
    assert.equal(
      auditLog.some((entry) => entry.type === "agent_mode.tool_blocked"),
      true,
    );
  });

  it("code 模式下硬发 remember 同样被拒，工作区写工具仍可用", async () => {
    const tools = new ToolRegistry();
    const scripted = scriptedModel([
      {
        name: "remember",
        arguments: JSON.stringify({ text: "secret" }),
      },
    ]);
    const kernel = kernelFor(scripted.model, tools);
    const id = newSession();

    await kernel.startRun(id, "write code", { mode: "code" });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    const names = scripted.seenTools[0] ?? [];
    assert.equal(names.includes("remember"), false);
    assert.equal(names.includes("git_worktree_add"), true);
    const content =
      store.listMessages(id).find((message) => message.role === "tool")?.content ?? "";
    assert.match(content, /tool_not_available_in_mode/);
  });
});
