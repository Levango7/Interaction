import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AgentStore } from "../src/store.js";

describe("AgentStore.resolveApproval 并发安全", () => {
  let dir: string;
  let store: AgentStore;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "prism-approval-race-"));
    store = new AgentStore(path.join(dir, "agent.db"), dir);
  });

  afterEach(async () => {
    store.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("只有 pending 的第一次决议成功，第二次返回 undefined", () => {
    const session = store.createSession({
      title: "t",
      model: "fake",
      workspace: dir,
    });
    const approval = store.createApproval({
      sessionId: session.id,
      runId: "run-1",
      messageId: "msg-1",
      toolCallId: "call-1",
      toolName: "workspace_write",
      args: { path: "a.txt" },
      argsHash: "hash-1",
      mode: "design",
    });

    const stored = store.getApproval(approval.id);
    assert.equal(stored?.mode, "design");

    const first = store.resolveApproval(approval.id, "approved");
    assert.ok(first);
    assert.equal(first.status, "approved");

    const second = store.resolveApproval(approval.id, "rejected", "late");
    assert.equal(second, undefined);
    const final = store.getApproval(approval.id);
    assert.equal(final?.status, "approved");
    assert.equal(final?.reason, undefined);
  });
});
