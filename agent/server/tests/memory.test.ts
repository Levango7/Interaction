import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ToolContext } from "../src/types.js";

let root: string;
let store: AgentStore;
let tools: ToolRegistry;
const sessionId = "mem-test-session";

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-memory-"));
  store = new AgentStore(path.join(root, "agent.db"));
  tools = new ToolRegistry();
});

afterEach(async () => {
  store.close();
  await fs.rm(root, { recursive: true, force: true });
});

function ctx(): ToolContext {
  return {
    sessionId,
    workspaceRoot: root,
    signal: new AbortController().signal,
    updatePlan: () => undefined,
    remember: (text, scope) => {
      const resolved =
        scope === "global"
          ? "global"
          : scope === "project"
            ? "project:default"
            : "session:" + sessionId;
      return store.addMemory({ scope: resolved, text });
    },
    recall: (query) =>
      store.searchMemories(
        ["session:" + sessionId, "project:default", "global"],
        query,
      ),
    forget: (id) => store.deleteMemory(id),
  };
}

function dispatch(name: string, input: Record<string, unknown>) {
  return tools.dispatch(name, input, ctx());
}

describe("memory trio", () => {
  it("remember 写入、recall 按关键词命中并带出处", async () => {
    const remember = await dispatch("remember", {
      text: "用户偏好简洁回复",
      scope: "global",
    });
    assert.ok(!remember.isError);
    const id = JSON.parse(remember.content).id;
    assert.ok(id.startsWith("mem-"));

    const recall = await dispatch("recall", { query: "简洁 回复" });
    assert.ok(!recall.isError);
    const hits = JSON.parse(recall.content).hits;
    assert.equal(hits.length, 1);
    assert.equal(hits[0].text, "用户偏好简洁回复");
    assert.equal(hits[0].scope, "global");
    assert.ok(hits[0].updatedAt > 0);
  });

  it("换了说法也能命中（字面重叠兜底）", async () => {
    await dispatch("remember", {
      text: "本周重点是 v2 上线",
      scope: "session",
    });
    const recall = await dispatch("recall", { query: "v2 发布 重点" });
    const hits = JSON.parse(recall.content).hits;
    assert.ok(hits.length >= 1, "换了说法应能命中");
  });

  it("scope 隔离：session 记忆不被 global 召回路径混入", async () => {
    await dispatch("remember", { text: "仅本会话的秘密", scope: "session" });
    const globalOnly = store.searchMemories(["global"], "秘密");
    assert.equal(globalOnly.length, 0);
    const sessionScope = store.searchMemories(
      ["session:" + sessionId],
      "秘密",
    );
    assert.equal(sessionScope.length, 1);
  });

  it("forget 按 id 删除，删除即生效", async () => {
    const remember = await dispatch("remember", {
      text: "待删除的记忆",
    });
    const id = JSON.parse(remember.content).id;
    const forget = await dispatch("forget", { id });
    assert.ok(!forget.isError);
    const after = store.searchMemories(
      ["session:" + sessionId, "global"],
      "待删除",
    );
    assert.equal(after.length, 0);
  });

  it("forget 不存在的 id 报错", async () => {
    const forget = await dispatch("forget", { id: "mem-nope" });
    assert.equal(forget.isError, true);
    assert.match(forget.content, /memory not found/);
  });

  it("remember 文本为空被 zod 拒绝", async () => {
    const remember = await dispatch("remember", { text: "" });
    assert.equal(remember.isError, true);
    assert.match(remember.content, /invalid_arguments/);
  });
});
