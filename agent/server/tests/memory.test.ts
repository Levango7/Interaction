import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel } from "../src/kernel.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient, ToolCall, ToolContext } from "../src/types.js";

let root: string;
let store: AgentStore;
let tools: ToolRegistry;
const sessionId = "mem-test-session";

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out waiting for condition");
}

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

  it("getMemory 按 id 命中返回正文，未命中返回 undefined", () => {
    const added = store.addMemory({ scope: "global", text: "可预览的正文" });
    assert.deepEqual(store.getMemory(added.id), added);
    assert.equal(store.getMemory("mem-not-exist"), undefined);
  });

  it("forget 审批载荷带待删记忆正文，且 argsHash 只认原始 id", async () => {
    // 先写一条记忆；forget 只传 id 给模型层，正文应由内核在审批载荷里补上。
    const added = store.addMemory({ scope: "global", text: "审批里要看的正文" });
    let round = 0;
    const model: ModelClient = {
      name: "scripted",
      isDemo: true,
      async complete() {
        round += 1;
        if (round === 1) {
          const toolCalls: ToolCall[] = [
            { id: "c0", name: "forget", arguments: JSON.stringify({ id: added.id }) },
          ];
          return { content: "", toolCalls };
        }
        return { content: "done", toolCalls: [] };
      },
    };
    const kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: "test",
      maxSteps: 6,
      maxContextMessages: 40,
    });
    const sid = store.createSession({
      model: "scripted",
      workspace: path.join(root, "workspace"),
    }).id;
    await kernel.startRun(sid, "delete that memory");
    const approval = await waitFor(() =>
      store.listApprovals(sid).find((item) => item.toolName === "forget"),
    );
    const args = approval.args as Record<string, unknown>;
    assert.equal(args.id, added.id, "原始 id 不变");
    assert.equal(args.text, "审批里要看的正文", "审批载荷应带待删正文");
    // 记忆尚未删除：审批放行前不得有副作用。
    assert.deepEqual(store.getMemory(added.id), added);

    // 关键不变量（行为级）：批准后用原始 parsedArgs 执行——记忆真被删除，
    // 且没有 approval_arguments_changed（若 argsHash 被展示字段 text 污染，重入校验必炸）。
    await kernel.resolveApproval(approval.id, "approved");
    await waitFor(() =>
      store.getSession(sid)?.status === "idle" ? true : undefined,
    );
    assert.equal(store.getMemory(added.id), undefined, "放行后 forget 应真删除");
    assert.equal(
      store
        .listMessages(sid)
        .some((message) => message.content.includes("approval_arguments_changed")),
      false,
      "argsHash 不得因展示字段 text 被污染",
    );
  });
});
