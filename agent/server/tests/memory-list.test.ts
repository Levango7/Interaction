import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AgentStore } from "../src/store.js";

describe("跨作用域记忆列表（管理面板）", () => {
  let root: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-memory-list-"));
    store = new AgentStore(path.join(root, "agent.db"));
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("listAllMemories 返回全部作用域与 scope 字段，并遵守 limit", () => {
    store.addMemory({ scope: "global", text: "全局偏好" });
    store.addMemory({ scope: "project:p1", text: "项目约定" });
    store.addMemory({ scope: "session:s1", text: "会话记忆" });
    const all = store.listAllMemories(10);
    assert.equal(all.length, 3);
    assert.deepEqual(
      new Set(all.map((item) => item.scope)),
      new Set(["global", "project:p1", "session:s1"]),
    );
    assert.equal(store.listAllMemories(2).length, 2);
    assert.equal(store.listAllMemories(1).length, 1);
  });
});
