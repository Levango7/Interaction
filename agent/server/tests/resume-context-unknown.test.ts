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

async function waitFor(fn: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out waiting for condition");
}

describe("崩溃恢复的 resume_context 不伪造 verified_changes", () => {
  let root: string;
  let workspace: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-resume-unknown-"));
    workspace = path.join(root, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    store = new AgentStore(path.join(root, "agent.db"));
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("interrupted checkpoint 且 mutations 为空时告诉模型 unknown，而不是 none recorded", async () => {
    const id = store.createSession({ model: "spy", workspace }).id;
    store.addMessage({ sessionId: id, role: "user", content: "write x" });
    store.updateSession(id, { status: "running" });
    const recovered = store.recoverInterruptedRuns();
    assert.equal(recovered.running, 1);
    const checkpoint = store.getLatestRunCheckpoint(id);
    assert.equal(checkpoint?.status, "interrupted");
    assert.deepEqual(checkpoint?.mutations, []);

    let systemText = "";
    const spy: ModelClient = {
      name: "spy",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        systemText =
          request.messages.find((message) => message.role === "system")
            ?.content ?? "";
        return { content: "done", toolCalls: [] };
      },
    };
    const kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model: spy,
      workspaceRoot: workspace,
      systemPrompt: buildSystemPrompt({ workspaceRoot: workspace, modelName: "spy" }),
      maxSteps: 3,
      maxContextMessages: 40,
    });
    await kernel.startRun(id, "continue");
    await waitFor(() => store.getSession(id)?.status === "idle");

    assert.match(systemText, /verified_changes: unknown/);
    assert.doesNotMatch(systemText, /verified_changes: none recorded/);
    assert.match(systemText, /inspect workspace\/git state/i);
  });
});
