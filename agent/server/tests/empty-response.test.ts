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

describe("空回答处理", () => {
  let root: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-empty-"));
    store = new AgentStore(path.join(root, "agent.db"));
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernelFor(model: ModelClient): AgentKernel {
    return new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: model.name,
      }),
      maxSteps: 6,
      maxContextMessages: 40,
    });
  }

  function session(): string {
    return store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
  }

  it("空回答先纠正，下一轮正常收尾", async () => {
    const id = session();
    let calls = 0;
    let sawNudge = false;
    const model: ModelClient = {
      name: "empty-then-ok",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        calls += 1;
        sawNudge = request.messages.some((message) =>
          String(message.content ?? "").includes("<empty_reply>"),
        );
        return { content: calls <= 2 ? "" : "done", toolCalls: [] };
      },
    };

    await kernelFor(model).startRun(id, "do the work");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    assert.equal(calls, 3);
    assert.equal(sawNudge, true);
    const completed = store
      .listEvents(id)
      .find((event) => event.type === "run.completed");
    assert.ok(completed, "最终应正常收尾");
  });

  it("连续三次空回答以 empty_model_response 失败", async () => {
    const id = session();
    const model: ModelClient = {
      name: "always-empty",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        return { content: "", toolCalls: [] };
      },
    };

    await kernelFor(model).startRun(id, "do the work");
    await waitFor(() =>
      store.getSession(id)?.status === "failed" ? true : undefined,
    );

    const failed = store
      .listEvents(id)
      .find((event) => event.type === "run.failed");
    assert.match(String(failed?.payload.message), /empty reply repeatedly/);
  });
});
