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
const sessionId = "note-test-session";

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-note-"));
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
    addNote: (input) => store.addNote(input),
    searchNotes: (query) => store.searchNotes(query, 8),
  };
}

function dispatch(name: string, input: Record<string, unknown>) {
  return tools.dispatch(name, input, ctx());
}

describe("note tools", () => {
  it("note_add 写入、note_search 关键词命中并带出处", async () => {
    const add = await dispatch("note_add", {
      title: "v2 上线清单",
      content: "本周重点是 v2 上线，需要回归测试与发版。",
      tags: ["release"],
      category: "工作笔记",
    });
    assert.ok(!add.isError);
    const id = JSON.parse(add.content).id;
    assert.ok(id.startsWith("note-"));

    const search = await dispatch("note_search", {
      query: "v2 上线",
    });
    assert.ok(!search.isError);
    const hits = JSON.parse(search.content).hits;
    assert.ok(hits.length >= 1, "应命中");
    assert.equal(hits[0].title, "v2 上线清单");
    assert.equal(hits[0].category, "工作笔记");
    assert.ok(hits[0].score !== undefined);
    assert.ok(hits[0].excerpt.length > 0);
  });

  it("换了说法也能命中（字二元组余弦兜底）", async () => {
    await dispatch("note_add", {
      title: "部署步骤",
      content: "先发版再回归，最后更新文档。",
    });
    const search = await dispatch("note_search", {
      query: "发布之后要做回归和文档更新",
    });
    const hits = JSON.parse(search.content).hits;
    assert.ok(hits.length >= 1, "换了说法应能命中");
  });

  it("note_search 无命中时返回空列表而非报错", async () => {
    const search = await dispatch("note_search", {
      query: "不存在的关键词xyz",
    });
    assert.ok(!search.isError);
    const hits = JSON.parse(search.content).hits;
    assert.equal(hits.length, 0);
  });

  it("note_add 缺标题被 zod 拒绝", async () => {
    const add = await dispatch("note_add", { content: "只有内容" });
    assert.equal(add.isError, true);
    assert.match(add.content, /invalid_arguments/);
  });

  it("note_add 是写工具（requiresApproval）", async () => {
    const add = tools.get("note_add");
    assert.ok(add, "note_add 应注册");
    assert.equal(add.requiresApproval, true);
    const search = tools.get("note_search");
    assert.ok(search, "note_search 应注册");
    assert.equal(search.readOnly, true);
  });

  it("store 层：listNotes 与 deleteNote", async () => {
    const note = store.addNote({
      title: "待删",
      content: "删除我",
    });
    assert.equal(store.listNotes(10).length, 1);
    assert.equal(store.deleteNote(note.id), true);
    assert.equal(store.listNotes(10).length, 0);
    assert.equal(store.deleteNote(note.id), false);
  });
});
