import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel, estimateTokens, normalizeParts } from "../src/kernel.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelMessage } from "../src/types.js";

function buildMessages(kernel: AgentKernel, sessionId: string): ModelMessage[] {
  return (
    kernel as unknown as {
      buildModelMessages: (id: string, limit: number) => ModelMessage[];
    }
  ).buildModelMessages(sessionId, 40);
}

function requestTokens(messages: ModelMessage[]): number {
  return messages.reduce((sum, message) => {
    let cost = 4;
    if (typeof message.content === "string") cost += estimateTokens(message.content);
    else if (Array.isArray(message.content)) {
      cost += message.content.reduce(
        (inner, part) =>
          inner + (part.type === "image_url" ? 256 : estimateTokens(part.text)),
        0,
      );
    }
    cost += (message.tool_calls ?? []).reduce(
      (inner, call) =>
        inner + estimateTokens(call.function.name) + estimateTokens(call.function.arguments),
      0,
    );
    return sum + cost;
  }, 0);
}

describe("上下文硬预算（最新块 + data URL）", () => {
  let root: string;
  let store: AgentStore;
  let bus: EventBus;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-hard-budget-"));
    store = new AgentStore(path.join(root, "agent.db"));
    bus = new EventBus();
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernel(options: { contextTokenBudget?: number; tools?: ToolRegistry } = {}): AgentKernel {
    return new AgentKernel({
      store,
      bus,
      tools: options.tools ?? new ToolRegistry([]),
      model: { name: "noop", isDemo: true, async complete() { return { content: "ok", toolCalls: [] }; } },
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: "sys",
      maxSteps: 3,
      maxContextMessages: 40,
      contextTokenBudget: options.contextTokenBudget ?? 1000,
    });
  }

  function session(): string {
    return store.createSession({ model: "noop", workspace: path.join(root, "workspace") }).id;
  }

  it("最新用户消息本身超出预算时截断到上限内，库里原文不动", () => {
    const id = session();
    const huge = "x".repeat(6000);
    store.addMessage({ sessionId: id, role: "user", content: huge });
    const target = kernel();

    const messages = buildMessages(target, id);
    const last = messages[messages.length - 1];
    assert.equal(last?.role, "user");
    assert.equal(typeof last?.content, "string");
    assert.ok((last?.content as string).endsWith("…[truncated by context budget]"));
    assert.ok(requestTokens(messages) <= 1000, "最终 messages 估算必须落在 1000 内");
    assert.ok(target.contextSnapshot(id, 40).estimatedContextTokens <= 1000);
    assert.equal(store.listMessages(id)[0]?.content, huge, "库里的用户原文不能被改写");
  });

  it("最新 assistant+tool 块超预算时裁 tool payload（仍合法 JSON），不丢掉配对", () => {
    const id = session();
    store.addMessage({ sessionId: id, role: "user", content: "read file" });
    store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "",
      toolCalls: [{ id: "call-1", name: "workspace_read", arguments: "{}" }],
    });
    store.addMessage({
      sessionId: id,
      role: "tool",
      toolCallId: "call-1",
      toolName: "workspace_read",
      content: JSON.stringify({ path: "big.txt", text: "x".repeat(12000) }),
    });
    const target = kernel({ contextTokenBudget: 1200 });

    const snapshot = target.contextSnapshot(id, 40);
    assert.ok(snapshot.estimatedContextTokens <= 1200);
    const messages = buildMessages(target, id);
    const assistant = messages.find((message) => message.role === "assistant");
    assert.ok(assistant?.tool_calls?.length, "tool call 配对必须保留");
    const tool = messages.find((message) => message.role === "tool");
    assert.ok(tool);
    const payload = JSON.parse(tool.content as string) as Record<string, unknown>;
    assert.ok(payload.__truncated, "必须带截断标记");
    assert.ok((payload.text as string).length < 12000);
    assert.ok(requestTokens(messages) <= 1200);
  });

  it("固定的系统提示 + 工具 schema 本身超出预算时显式报错，不静默发超预算请求", () => {
    const id = session();
    store.addMessage({ sessionId: id, role: "user", content: "hi" });
    const target = kernel({ contextTokenBudget: 1000, tools: new ToolRegistry() });

    assert.throws(
      () => target.contextSnapshot(id, 40),
      (error: { code?: string; status?: number }) =>
        error.code === "context_budget_exceeded" && error.status === 413,
    );
  });

  it("直接传入的图片 data URL 超字符硬顶时在摄入期拒绝", () => {
    const hugeDataUrl = "data:image/png;base64," + "A".repeat(7_100_000);
    assert.throws(
      () =>
        normalizeParts(
          [{ type: "image_url", image_url: { url: hugeDataUrl } }],
          path.join(root, "workspace"),
        ),
      (error: { code?: string; status?: number }) =>
        error.code === "image_too_large" && error.status === 413,
    );
  });

  it("库里的旧超限 data URL 在装配时用文本占位，不把请求撑爆", () => {
    const id = session();
    const hugeDataUrl = "data:image/png;base64," + "A".repeat(7_100_000);
    store.addMessage({
      sessionId: id,
      role: "user",
      content: "看大图",
      parts: [
        { type: "text", text: "看大图" },
        { type: "image_url", image_url: { url: hugeDataUrl } },
      ],
    });
    const target = kernel();

    const snapshot = target.contextSnapshot(id, 40);
    assert.ok(snapshot.estimatedContextTokens <= 1000);
    const messages = buildMessages(target, id);
    const user = messages.find((message) => message.role === "user");
    assert.ok(Array.isArray(user?.content));
    const serialized = JSON.stringify(user.content);
    assert.ok(serialized.includes("[image omitted: exceeds image size limit]"));
    assert.ok(!serialized.includes('"image_url"'));
  });
});
