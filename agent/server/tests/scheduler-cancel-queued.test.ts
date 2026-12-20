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

async function waitFor(fn: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out waiting for condition");
}

function lastUserText(request: Parameters<ModelClient["complete"]>[0]): string {
  const message = [...request.messages]
    .reverse()
    .find((item) => item.role === "user");
  return typeof message?.content === "string" ? message.content : "";
}

describe("取消排队中的 run 不会泄漏并发 slot", () => {
  let root: string;
  let workspace: string;
  let store: AgentStore;
  let kernel: AgentKernel | null = null;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-scheduler-cancel-"));
    workspace = path.join(root, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    store = new AgentStore(path.join(root, "agent.db"));
  });

  afterEach(async () => {
    kernel?.shutdown();
    kernel = null;
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("maxConcurrent=1 时取消排在队首的 run，后续 run 仍能完成", async () => {
    const model: ModelClient = {
      name: "hold-until-cancelled",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        if (lastUserText(request).includes("HOLD")) {
          // 第一个 run 永远不返回，只能由取消结束并释放 active slot。
          return new Promise<ModelResponse>(() => undefined);
        }
        return { content: "done", toolCalls: [] };
      },
    };
    kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry([]),
      model,
      workspaceRoot: workspace,
      systemPrompt: buildSystemPrompt({ workspaceRoot: workspace, modelName: model.name }),
      maxSteps: 4,
      maxContextMessages: 40,
      maxConcurrent: 1,
    });

    const sessionA = store.createSession({ model: model.name, workspace });
    const sessionB = store.createSession({ model: model.name, workspace });
    const sessionC = store.createSession({ model: model.name, workspace });

    const runA = await kernel.startRun(sessionA.id, "HOLD A");
    const runB = await kernel.startRun(sessionB.id, "queued B");
    const runC = await kernel.startRun(sessionC.id, "finish C");

    // B 不是 active run；旧实现只调 release() → 对 pending 恒 false → B 留在队列。
    assert.equal(kernel.cancel(runB.runId), true);
    assert.equal(store.getSession(sessionB.id)?.status, "cancelled");
    assert.equal(kernel.cancel(runA.runId), true);

    // 旧实现：A 释放 slot 后 pump 把已取消的 B 当 active 取出，B 的 loop 看到
    // aborted 直接 return 而不释放 slot → C 永远留在 pending。
    await waitFor(() =>
      store.listEvents(sessionC.id).some((event) => event.type === "run.completed"),
    );
    assert.equal(store.getSession(sessionC.id)?.status, "idle");
    assert.ok(runC.runId);
  });
});
