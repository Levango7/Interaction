import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel, KernelError } from "../src/kernel.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient } from "../src/types.js";

describe("会话归档（仅隐藏，不删除）", () => {
  let root: string;
  let store: AgentStore;
  let bus: EventBus;
  let auditLog: Array<{ type: string; payload: Record<string, unknown> }>;
  let kernel: AgentKernel;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-archive-"));
    store = new AgentStore(path.join(root, "agent.db"));
    bus = new EventBus();
    auditLog = [];
    const model: ModelClient = {
      name: "fake",
      isDemo: true,
      async complete() {
        return { content: "done", toolCalls: [] };
      },
    };
    kernel = new AgentKernel({
      store,
      bus,
      tools: new ToolRegistry(),
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "fake",
      }),
      maxSteps: 4,
      maxContextMessages: 40,
      audit: (type, payload) => auditLog.push({ type, payload }),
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

  it("归档写库并广播 session.updated、写审计；取消归档恢复；消息不丢", async () => {
    const id = session();
    const message = store.addMessage({
      sessionId: id,
      role: "user",
      content: "保留这条消息",
    });
    const events: string[] = [];
    bus.subscribe(id, (event) => events.push(event.type));

    const archived = kernel.setArchived(id, true);
    assert.equal(archived.archived, true);
    assert.equal(store.getSession(id)?.archived, true);
    assert.equal(
      store.listSessions().find((item) => item.id === id)?.archived,
      true,
    );
    assert.ok(events.includes("session.updated"));
    assert.equal(
      auditLog.some(
        (entry) =>
          entry.type === "session.archived" &&
          entry.payload.sessionId === id &&
          entry.payload.archived === true,
      ),
      true,
    );

    const restored = kernel.setArchived(id, false);
    assert.equal(restored.archived, false);
    assert.equal(store.getSession(id)?.archived, false);
    assert.equal(
      store.listMessages(id).some((item) => item.id === message.id),
      true,
      "归档/取消归档绝不删除消息",
    );
  });

  it("运行中或等待审批的会话不能归档；取消归档始终允许；不存在返回 404", () => {
    const id = session();
    store.updateSession(id, { status: "running" });
    assert.throws(
      () => kernel.setArchived(id, true),
      (error: unknown) =>
        error instanceof KernelError && error.status === 409 && error.code === "busy",
    );
    assert.equal(store.getSession(id)?.archived, false);

    /* 即使已归档的会话被恢复运行，也允许取消归档。 */
    store.updateSession(id, { status: "idle" });
    kernel.setArchived(id, true);
    store.updateSession(id, { status: "waiting_approval" });
    const restored = kernel.setArchived(id, false);
    assert.equal(restored.archived, false);

    assert.throws(
      () => kernel.setArchived("missing-session", true),
      (error: unknown) =>
        error instanceof KernelError && error.status === 404 && error.code === "not_found",
    );
  });
});
