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

describe("tool_result_read", () => {
  let root: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-readback-"));
    store = new AgentStore(path.join(root, "agent.db"));
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("截断的工具结果带 handle，模型可按段回读全文", async () => {
    const id = store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
    const full = JSON.stringify({
      path: "big.txt",
      text: "x".repeat(5_000),
    });
    store.addMessage({ sessionId: id, role: "user", content: "read big" });
    store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "",
      toolCalls: [
        { id: "call-1", name: "workspace_read", arguments: "{}" },
      ],
    });
    const toolMessage = store.addMessage({
      sessionId: id,
      role: "tool",
      content: full,
      toolCallId: "call-1",
      toolName: "workspace_read",
    });

    let calls = 0;
    let readback: Record<string, unknown> | undefined;
    const model: ModelClient = {
      name: "readback-test",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) {
          const tool = request.messages.find((message) => message.role === "tool");
          assert.ok(tool?.content, "第一次请求必须带被截断的工具结果");
          const payload = JSON.parse(tool.content) as Record<string, unknown>;
          const marker = payload.__truncated as Record<string, unknown>;
          assert.equal(marker.handle, toolMessage.id);
          return {
            content: "",
            toolCalls: [
              {
                id: "rb-1",
                name: "tool_result_read",
                arguments: JSON.stringify({
                  handle: marker.handle,
                  offset: 0,
                  length: 100,
                }),
              },
            ],
          };
        }
        const result = [...request.messages]
          .reverse()
          .find(
            (message) =>
              message.role === "tool" && message.tool_call_id === "rb-1",
          );
        assert.ok(result?.content, "第二次请求必须带回读结果");
        readback = JSON.parse(result.content) as Record<string, unknown>;
        return { content: "done", toolCalls: [] };
      },
    };

    const kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "readback-test",
      }),
      maxSteps: 5,
      maxContextMessages: 40,
      maxToolResultChars: 500,
    });
    await kernel.startRun(id, "continue");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    assert.ok(readback, "必须拿到回读结果");
    assert.equal(readback.handle, toolMessage.id);
    assert.equal(readback.totalChars, full.length);
    assert.equal(readback.offset, 0);
    assert.equal(typeof readback.content, "string");
    assert.equal((readback.content as string).length, 100);
    assert.equal(readback.truncated, true);
  });

  it("压缩索引带目标、结果状态与 assistant 结论，而不只是工具名", async () => {
    const id = store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
    store.addMessage({
      sessionId: id,
      role: "user",
      content: "old goal: refactor the auth module",
    });
    store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "decided to edit src/auth.ts first",
    });
    store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "",
      toolCalls: [
        {
          id: "call-old",
          name: "workspace_read",
          arguments: JSON.stringify({ path: "src/auth.ts" }),
        },
      ],
    });
    store.addMessage({
      sessionId: id,
      role: "tool",
      content: JSON.stringify({ error: "ETIMEDOUT" }),
      toolCallId: "call-old",
      toolName: "workspace_read",
    });
    // 撑大历史，确保超过 1000 token 的下限预算，旧记录被裁进压缩索引
    for (let index = 0; index < 6; index += 1) {
      store.addMessage({
        sessionId: id,
        role: "user",
        content: "filler " + String(index) + " " + "x".repeat(400),
      });
    }
    // 最近一轮，保证 run 能正常收尾
    store.addMessage({ sessionId: id, role: "user", content: "continue" });

    let indexText = "";
    const model: ModelClient = {
      name: "compression-semantic",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        /* 本用例只验证没有模型摘要时的压缩索引语义；摘要请求返回空让内核回退。 */
        if (
          request.messages.some((message) =>
            String(message.content ?? "").includes("context compaction assistant"),
          )
        ) {
          return { content: "", toolCalls: [] };
        }
        const block = request.messages.find((message) =>
          String(message.content ?? "").includes("<compressed_history>"),
        );
        indexText = String(block?.content ?? "");
        return { content: "done", toolCalls: [] };
      },
    };

    const kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "compression-semantic",
      }),
      maxSteps: 4,
      maxContextMessages: 160,
      contextTokenBudget: 1500,
      /* 这条只验证压缩索引的语义；旧值 300 被钳到 1000，连默认 24 个工具的
         schema 都放不下。用空工具表 + 1500 预算，让固定开销、索引与最新
         消息都能落进新的上下文硬预算。 */
      tools: new ToolRegistry([]),
    });
    await kernel.startRun(id, "continue");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    assert.match(indexText, /tool workspace_read \[error\] src\/auth\.ts/);
    assert.match(indexText, /assistant: decided to edit src\/auth\.ts first/);
    assert.match(indexText, /handle=/);
  });

  it("上下文超预算时留压缩索引和 handle，而不是静默丢历史", async () => {
    const id = store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
    for (let index = 0; index < 30; index += 1) {
      store.addMessage({
        sessionId: id,
        role: "user",
        content: "old question " + String(index) + " " + "x".repeat(200),
      });
      store.addMessage({
        sessionId: id,
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "call-" + String(index), name: "workspace_read", arguments: "{}" },
        ],
      });
      store.addMessage({
        sessionId: id,
        role: "tool",
        content: JSON.stringify({
          path: "file-" + String(index),
          text: "y".repeat(300),
        }),
        toolCallId: "call-" + String(index),
        toolName: "workspace_read",
      });
    }

    let sawCompressedIndex = false;
    const model: ModelClient = {
      name: "compression-test",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        if (
          request.messages.some((message) =>
            String(message.content ?? "").includes("context compaction assistant"),
          )
        ) {
          return { content: "", toolCalls: [] };
        }
        sawCompressedIndex = request.messages.some((message) =>
          String(message.content ?? "").includes("<compressed_history>"),
        );
        return { content: "done", toolCalls: [] };
      },
    };

    const kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "compression-test",
      }),
      maxSteps: 4,
      maxContextMessages: 160,
      contextTokenBudget: 1_500,
      /* 1500 token 的极端预算只验证压缩索引；工具定义已计入 estimated，
         默认 24 个工具的 schema 比这个预算还大，故这里用空工具表。 */
      tools: new ToolRegistry([]),
    });
    await kernel.startRun(id, "continue");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    assert.equal(sawCompressedIndex, true, "超预算时必须留压缩索引");
    const snapshot = kernel.contextSnapshot(id, 160);
    assert.ok(
      snapshot.estimatedContextTokens <= 1_500,
      "压缩后的估算仍必须落在预算内，实际 " +
        String(snapshot.estimatedContextTokens),
    );
  });
});
