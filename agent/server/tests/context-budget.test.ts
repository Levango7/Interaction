import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel, estimateTokens } from "../src/kernel.js";
import { FakeModel } from "../src/model.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient, ModelRequest, ModelResponse } from "../src/types.js";

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for condition");
}

/** 一个会回 usage 的假模型，用来验证用量事件确实从模型层透传到事件层。 */
class UsageModel implements ModelClient {
  readonly name = "usage-model";
  readonly isDemo = false;
  constructor(private readonly usage: { inputTokens: number; outputTokens: number }) {}

  async complete(_request: ModelRequest): Promise<ModelResponse> {
    return {
      content: "ok",
      toolCalls: [],
      usage: this.usage,
    };
  }
}

describe("上下文预算与用量", () => {
  let root: string;
  let store: AgentStore;
  let kernel: AgentKernel;
  let bus: EventBus;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-budget-"));
    store = new AgentStore(path.join(root, "agent.db"));
    bus = new EventBus();
    kernel = new AgentKernel({
      store,
      bus,
      tools: new ToolRegistry(),
      model: new FakeModel(),
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "fake",
      }),
      maxSteps: 6,
      maxContextMessages: 40,
      contextTokenBudget: 4000,
      maxToolResultChars: 500,
    });
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function session(): string {
    return store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
  }

  it("估算函数对 CJK 与拉丁文都单调递增", () => {
    assert.ok(estimateTokens("你好世界") >= 4);
    assert.ok(estimateTokens("abcdefgh") <= estimateTokens("abcdefghijkl"));
    assert.ok(estimateTokens("中文中文") > estimateTokens("ab"));
  });

  it("一条超大工具结果不会把整窗撑爆：装配后的估算值受预算约束", () => {
    const id = session();
    // 直接塞一条 200KB 的 tool 消息（模拟 workspace_read 的大文件）
    store.addMessage({
      sessionId: id,
      role: "user",
      content: "读一下大文件",
    });
    store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "workspace_read", arguments: "{}" }],
    });
    store.addMessage({
      sessionId: id,
      role: "tool",
      toolCallId: "c1",
      toolName: "workspace_read",
      content: JSON.stringify({ path: "big.txt", bytes: 200000, text: "x".repeat(200000) }),
    });

    const snapshot = kernel.contextSnapshot(id, 40);
    assert.ok(
      snapshot.estimatedContextTokens <= 4000,
      "装配后估算值必须落在预算内，实际 " + snapshot.estimatedContextTokens,
    );
    // 且不能是一条都没有（至少保住最近一轮）
    assert.ok(snapshot.messagesInContext >= 1);
    /* 分类明细必须与总量闭合：system + 消息 + 工具结果 + 工具定义 = estimated。
       工具定义现在既计入 estimated 也参与裁剪预算。 */
    assert.equal(
      snapshot.breakdown.systemTokens +
        snapshot.breakdown.messageTokens +
        snapshot.breakdown.toolResultTokens +
        snapshot.breakdown.toolDefinitionTokens,
      snapshot.estimatedContextTokens,
      "分类明细之和必须等于估算总量",
    );
    assert.ok(snapshot.breakdown.systemTokens > 0, "系统提示必须被统计");
    assert.ok(snapshot.breakdown.toolDefinitionTokens > 0, "工具定义必须被统计");
    assert.ok(snapshot.breakdown.toolResultTokens > 0, "工具结果必须被统计");
  });

  it("工具结果裁剪后仍是合法 JSON，并显式标注裁了多少", async () => {
    const id = session();
    store.addMessage({ sessionId: id, role: "user", content: "读文件" });
    store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "workspace_read", arguments: "{}" }],
    });
    store.addMessage({
      sessionId: id,
      role: "tool",
      toolCallId: "c1",
      toolName: "workspace_read",
      content: JSON.stringify({ path: "big.txt", text: "x".repeat(5000) }),
    });

    // 走一轮真实 run，让内核把历史装配进模型请求
    const seen: ModelRequest[] = [];
    const spy = new (class implements ModelClient {
      readonly name = "spy";
      readonly isDemo = false;
      async complete(request: ModelRequest): Promise<ModelResponse> {
        seen.push(request);
        return { content: "done", toolCalls: [] };
      }
    })();

    const spyKernel = new AgentKernel({
      store,
      bus,
      /* 这条用例只验证工具结果裁剪；工具定义现在占用预算，若用默认 24 个工具，
         4000 预算会先裁掉历史块，测不到要测的 tool 消息。 */
      tools: new ToolRegistry([]),
      model: spy,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "spy",
      }),
      maxSteps: 3,
      maxContextMessages: 40,
      contextTokenBudget: 4000,
      maxToolResultChars: 500,
    });
    await spyKernel.startRun(id, "继续");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    const request = seen[0];
    assert.ok(request, "模型必须被调用过");
    const toolMessage = request.messages.find((message) => message.role === "tool");
    assert.ok(toolMessage, "装配结果里应含 tool 消息");
    const payload = JSON.parse(toolMessage.content ?? "{}") as Record<string, unknown>;
    assert.equal(typeof payload.text, "string");
    assert.ok((payload.text as string).length <= 500, "text 必须被裁到上限内");
    assert.ok(payload.__truncated, "必须带 __truncated 标注");
    const marker = payload.__truncated as Record<string, unknown>;
    assert.equal(marker.field, "text");
    assert.equal(typeof marker.omittedChars, "number");
  });

  it("库里存的工具原文不被裁剪——只裁送给模型的那一份", () => {
    const id = session();
    const original = JSON.stringify({ path: "big.txt", text: "x".repeat(5000) });
    store.addMessage({ sessionId: id, role: "user", content: "读文件" });
    store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "workspace_read", arguments: "{}" }],
    });
    store.addMessage({
      sessionId: id,
      role: "tool",
      toolCallId: "c1",
      toolName: "workspace_read",
      content: original,
    });
    const stored = store.listMessages(id).find((message) => message.role === "tool");
    assert.equal(stored?.content, original, "库里必须留原文");
  });

  it("模型返回 usage 时发 usage.updated 事件并落快照", async () => {
    const usageKernel = new AgentKernel({
      store,
      bus,
      tools: new ToolRegistry(),
      model: new UsageModel({ inputTokens: 1234, outputTokens: 56 }),
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "usage-model",
      }),
      maxSteps: 3,
      maxContextMessages: 40,
    });
    const id = store.createSession({
      model: "usage-model",
      workspace: path.join(root, "workspace"),
    }).id;
    const events: string[] = [];
    bus.subscribe(id, (event) => events.push(event.type));

    await usageKernel.startRun(id, "hello");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    assert.ok(events.includes("usage.updated"), "必须发 usage.updated 事件");
    const snapshot = usageKernel.contextSnapshot(id, 40);
    assert.equal(snapshot.inputTokens, 1234);
    assert.equal(snapshot.outputTokens, 56);
    assert.equal(snapshot.totalTokens, 1290);
  });

  it("模型不返回 usage 时不发 usage.updated——宁可没有也不给假数", async () => {
    const events: string[] = [];
    const id = session();
    bus.subscribe(id, (event) => events.push(event.type));
    await kernel.startRun(id, "hello");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    assert.equal(events.includes("usage.updated"), false);
  });

  it("项目作用域记忆也注入上下文（不只 global + session）", async () => {
    const created = store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    });
    assert.ok(created.projectId);
    store.addMemory({ scope: "global", text: "全局偏好：回答简洁" });
    store.addMemory({
      scope: "project:" + created.projectId,
      text: "项目约定：所有改动先写测试",
    });
    store.addMemory({
      scope: "session:" + created.id,
      text: "本会话约定：用中文回复",
    });

    const seen: ModelRequest[] = [];
    const spy = new (class implements ModelClient {
      readonly name = "spy";
      readonly isDemo = false;
      async complete(request: ModelRequest): Promise<ModelResponse> {
        seen.push(request);
        return { content: "done", toolCalls: [] };
      }
    })();
    const spyKernel = new AgentKernel({
      store,
      bus,
      tools: new ToolRegistry([]),
      model: spy,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "spy",
      }),
      maxSteps: 3,
      maxContextMessages: 40,
      contextTokenBudget: 4000,
    });
    await spyKernel.startRun(created.id, "开始");
    await waitFor(() =>
      store.getSession(created.id)?.status === "idle" ? true : undefined,
    );
    const system =
      seen[0]?.messages.find((message) => message.role === "system")?.content ??
      "";
    assert.match(system, /全局偏好：回答简洁/);
    assert.match(system, /项目约定：所有改动先写测试/);
    assert.match(system, /本会话约定：用中文回复/);
  });
});
