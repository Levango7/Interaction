import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AgentStore } from "../src/store.js";

describe("deleteSession 级联与事务", () => {
  let root: string;
  let store: AgentStore;
  let sessionA: string;
  let sessionB: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-delete-session-"));
    store = new AgentStore(path.join(root, "agent.db"));
    const workspace = path.join(root, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    sessionA = store.createSession({ model: "fake", workspace }).id;
    sessionB = store.createSession({ model: "fake", workspace }).id;
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("删除会话会清掉 session 记忆、只属于它的 schedule、usage 与 tool outcome", () => {
    store.addMemory({ scope: "session:" + sessionA, text: "secret-of-A" });
    store.addMemory({ scope: "session:" + sessionB, text: "keep-of-B" });
    store.addMemory({ scope: "global", text: "global-keep" });
    store.addMemory({ scope: "project:p1", text: "project-keep" });

    store.createSchedule({
      sessionId: sessionA,
      cron: "*/5 * * * *",
      goal: "A schedule",
    });
    store.createSchedule({
      sessionId: sessionB,
      cron: "*/5 * * * *",
      goal: "B schedule",
    });

    store.recordUsage({
      messageId: "msg-a",
      sessionId: sessionA,
      runId: "run-a",
      model: "fake",
      inputTokens: 10,
      outputTokens: 2,
    });
    store.recordUsage({
      messageId: "msg-b",
      sessionId: sessionB,
      runId: "run-b",
      model: "fake",
      inputTokens: 20,
      outputTokens: 5,
    });
    store.recordToolOutcome({
      toolCallId: "tc-a",
      sessionId: sessionA,
      runId: "run-a",
      toolName: "workspace_write",
      outcome: "ok",
    });
    store.recordToolOutcome({
      toolCallId: "tc-b",
      sessionId: sessionB,
      runId: "run-b",
      toolName: "workspace_read",
      outcome: "ok",
    });

    store.deleteSession(sessionA);

    assert.equal(store.getSession(sessionA), undefined);
    assert.equal(store.listMemories("session:" + sessionA).length, 0);
    assert.equal(store.listMemories("session:" + sessionB).length, 1);
    assert.equal(store.listMemories("global").length, 1);
    assert.equal(store.listMemories("project:p1").length, 1);

    assert.equal(store.listSchedules(sessionA).length, 0);
    assert.equal(store.listSchedules(sessionB).length, 1);
    assert.equal(store.listSchedules().length, 1);

    const usage = store.getUsageAggregate();
    assert.equal(usage.modelCalls, 1);
    assert.equal(usage.inputTokens, 20);
    assert.equal(usage.outputTokens, 5);
    assert.equal(usage.totalTokens, 25);

    assert.deepEqual(
      store.toolStats(sessionA).map((stat) => stat.toolName),
      [],
    );
    assert.deepEqual(
      store.toolStats(sessionB).map((stat) => stat.toolName),
      ["workspace_read"],
    );
  });
});
