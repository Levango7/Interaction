import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AgentKernel } from "../src/kernel.js";
import { EventBus } from "../src/events.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import { buildSystemPrompt } from "../src/prompts.js";
import {
  beginWorkspaceChange,
  finishWorkspaceChange,
  revertWorkspaceChange,
  WorkspaceChangeError,
} from "../src/workspace-changes.js";
import type { ModelClient, ModelResponse, ToolContext } from "../src/types.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(TEST_DIR, "..");
const AGENT_DIR = path.resolve(SERVER_DIR, "..");
const TSX_CLI = path.join(AGENT_DIR, "node_modules", "tsx", "dist", "cli.mjs");

interface ToolOutcome {
  content: string;
  isError?: boolean;
}

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 8000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for condition");
}

function scriptedModel(
  responses: Array<{
    content?: string;
    toolCalls?: Array<{ id: string; name: string; arguments: string }>;
  }>,
): ModelClient {
  let index = 0;
  return {
    name: "fake-model",
    isDemo: true,
    async complete(): Promise<ModelResponse> {
      const next = responses[Math.min(index, responses.length - 1)];
      index += 1;
      return { content: next?.content ?? "", toolCalls: next?.toolCalls ?? [] };
    },
  };
}

describe("workspace-changes 模块（快照 / 撤销）", () => {
  let root: string;
  let workspace: string;
  let store: AgentStore;
  let registry: ToolRegistry;
  let ctx: ToolContext;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-changes-"));
    workspace = path.join(root, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    store = new AgentStore(path.join(root, "agent.db"));
    registry = new ToolRegistry();
    ctx = {
      sessionId: "s1",
      workspaceRoot: workspace,
      signal: new AbortController().signal,
      updatePlan() {},
    };
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  async function runAndRecord(
    tool: string,
    args: Record<string, unknown>,
    callId = "call_1",
  ) {
    const capture = await beginWorkspaceChange(
      { workspaceRoot: workspace },
      tool,
      args,
    );
    const result = (await registry.dispatch(tool, args, ctx)) as ToolOutcome;
    assert.notEqual(result.isError, true, "工具本身应执行成功: " + result.content);
    const draft = capture
      ? await finishWorkspaceChange(capture, result.content)
      : null;
    assert.ok(draft, "应能生成变更草稿");
    return store.recordWorkspaceChange({
      ...draft,
      sessionId: "s1",
      runId: "run-1",
      toolCallId: callId,
    });
  }

  it("write 新建文件：before=null、after=写入内容；撤销后文件消失", async () => {
    const change = await runAndRecord("workspace_write", {
      path: "notes/a.md",
      content: "hello v1",
    });
    assert.equal(change.tool, "workspace_write");
    assert.equal(change.path, "notes/a.md");
    assert.equal(change.existedBefore, false);
    assert.equal(change.beforeText, null);
    assert.equal(change.afterText, "hello v1");
    assert.equal(change.revertedAt, null);
    assert.equal(await fs.readFile(path.join(workspace, "notes/a.md"), "utf8"), "hello v1");

    await revertWorkspaceChange(change);
    await assert.rejects(
      fs.stat(path.join(workspace, "notes/a.md")),
      /ENOENT/,
    );
  });

  it("write 覆盖已有文件：撤销恢复旧内容；文件被再改后拒绝撤销（conflict）", async () => {
    await fs.writeFile(path.join(workspace, "a.txt"), "old", "utf8");
    const change = await runAndRecord("workspace_write", {
      path: "a.txt",
      content: "new",
    });
    assert.equal(change.existedBefore, true);
    assert.equal(change.beforeText, "old");
    assert.equal(change.afterText, "new");

    await revertWorkspaceChange(change);
    assert.equal(await fs.readFile(path.join(workspace, "a.txt"), "utf8"), "old");

    await fs.writeFile(path.join(workspace, "b.txt"), "old-b", "utf8");
    const second = await runAndRecord("workspace_write", {
      path: "b.txt",
      content: "new-b",
    });
    await fs.writeFile(path.join(workspace, "b.txt"), "user edited", "utf8");
    await assert.rejects(
      revertWorkspaceChange(second),
      (error: unknown) =>
        error instanceof WorkspaceChangeError &&
        error.status === 409 &&
        error.code === "conflict",
    );
    assert.equal(
      await fs.readFile(path.join(workspace, "b.txt"), "utf8"),
      "user edited",
      "冲突时不得覆盖用户的后续修改",
    );
  });

  it("edit：前后全文快照；撤销恢复原文", async () => {
    await fs.writeFile(path.join(workspace, "e.txt"), "alpha\nbeta\ngamma\n", "utf8");
    const change = await runAndRecord("workspace_edit", {
      path: "e.txt",
      oldText: "beta",
      newText: "BETA",
    });
    assert.equal(change.beforeText, "alpha\nbeta\ngamma\n");
    assert.equal(change.afterText, "alpha\nBETA\ngamma\n");

    await revertWorkspaceChange(change);
    assert.equal(
      await fs.readFile(path.join(workspace, "e.txt"), "utf8"),
      "alpha\nbeta\ngamma\n",
    );
  });

  it("move：撤销移回原位；覆盖目标的 move 撤销同时恢复被覆盖内容；原位已存在则拒绝", async () => {
    await fs.writeFile(path.join(workspace, "from.txt"), "move-me", "utf8");
    const moved = await runAndRecord("workspace_move", {
      from: "from.txt",
      to: "to.txt",
    });
    assert.equal(moved.path, "to.txt");
    assert.equal(moved.fromPath, "from.txt");
    assert.equal(moved.existedBefore, false);
    await revertWorkspaceChange(moved);
    assert.equal(await fs.readFile(path.join(workspace, "from.txt"), "utf8"), "move-me");
    await assert.rejects(fs.stat(path.join(workspace, "to.txt")), /ENOENT/);

    await fs.writeFile(path.join(workspace, "a.txt"), "new-a", "utf8");
    await fs.writeFile(path.join(workspace, "b.txt"), "old-b", "utf8");
    const overwritten = await runAndRecord("workspace_move", {
      from: "a.txt",
      to: "b.txt",
      overwrite: true,
    });
    assert.equal(overwritten.existedBefore, true);
    assert.equal(overwritten.beforeText, "old-b");
    await revertWorkspaceChange(overwritten);
    assert.equal(await fs.readFile(path.join(workspace, "a.txt"), "utf8"), "new-a");
    assert.equal(await fs.readFile(path.join(workspace, "b.txt"), "utf8"), "old-b");

    await fs.writeFile(path.join(workspace, "c.txt"), "c", "utf8");
    const third = await runAndRecord("workspace_move", { from: "c.txt", to: "d.txt" });
    await fs.writeFile(path.join(workspace, "c.txt"), "recreated", "utf8");
    await assert.rejects(
      revertWorkspaceChange(third),
      (error: unknown) =>
        error instanceof WorkspaceChangeError && error.code === "conflict",
    );
    assert.equal(await fs.readFile(path.join(workspace, "d.txt"), "utf8"), "c");
  });

  it("delete：撤销从回收站移回；原位已存在则拒绝；.trash 内永久删除不可撤销", async () => {
    await fs.writeFile(path.join(workspace, "del.txt"), "bye", "utf8");
    const removed = await runAndRecord("workspace_delete", { path: "del.txt" });
    assert.equal(removed.tool, "workspace_delete");
    assert.equal(removed.existedBefore, true);
    assert.equal(removed.beforeText, "bye");
    assert.ok(removed.trashedTo, "应记录回收站位置");
    await assert.rejects(fs.stat(path.join(workspace, "del.txt")), /ENOENT/);

    await revertWorkspaceChange(removed);
    assert.equal(await fs.readFile(path.join(workspace, "del.txt"), "utf8"), "bye");
    await assert.rejects(fs.stat(path.join(workspace, removed.trashedTo as string)), /ENOENT/);

    await fs.writeFile(path.join(workspace, "x.txt"), "x", "utf8");
    const removed2 = await runAndRecord("workspace_delete", { path: "x.txt" });
    await fs.writeFile(path.join(workspace, "x.txt"), "recreated", "utf8");
    await assert.rejects(
      revertWorkspaceChange(removed2),
      (error: unknown) =>
        error instanceof WorkspaceChangeError && error.code === "conflict",
    );

    /* .trash 内的条目被删除时没有 trashedTo（永久清理）→ 不可撤销 */
    await fs.mkdir(path.join(workspace, ".trash"), { recursive: true });
    await fs.writeFile(path.join(workspace, ".trash", "gone.txt"), "g", "utf8");
    const permanent = await runAndRecord("workspace_delete", {
      path: ".trash/gone.txt",
    });
    assert.equal(permanent.trashedTo, null);
    await assert.rejects(
      revertWorkspaceChange(permanent),
      (error: unknown) =>
        error instanceof WorkspaceChangeError && error.code === "not_revertable",
    );
  });

  it("已撤销的变更再次撤销 → already_reverted；非写工具/越界路径不入账", async () => {
    const change = await runAndRecord("workspace_write", {
      path: "once.txt",
      content: "once",
    });
    await revertWorkspaceChange(change);
    const marked = store.markWorkspaceChangeReverted(change.id);
    assert.ok(marked?.revertedAt);
    await assert.rejects(
      revertWorkspaceChange(marked),
      (error: unknown) =>
        error instanceof WorkspaceChangeError && error.code === "already_reverted",
    );
    assert.equal(store.markWorkspaceChangeReverted(change.id), undefined);

    assert.equal(
      await beginWorkspaceChange({ workspaceRoot: workspace }, "workspace_read", {
        path: "once.txt",
      }),
      null,
    );
    assert.equal(
      await beginWorkspaceChange({ workspaceRoot: workspace }, "workspace_write", {
        path: "../escape.txt",
        content: "x",
      }),
      null,
    );
  });

  it("列表按最新在前返回；删除会话一并清掉变更账本", async () => {
    await runAndRecord("workspace_write", { path: "first.txt", content: "1" }, "c1");
    await runAndRecord("workspace_write", { path: "second.txt", content: "2" }, "c2");
    const listed = store.listWorkspaceChanges("s1");
    assert.equal(listed.length, 2);
    assert.equal(listed[0]?.path, "second.txt");
    assert.equal(listed[1]?.path, "first.txt");

    const sessionId = store.createSession({ model: "fake-model", workspace }).id;
    store.recordWorkspaceChange({
      sessionId,
      runId: "r",
      tool: "workspace_write",
      path: "z.txt",
      beforeText: null,
      afterText: "z",
      existedBefore: false,
      workspaceRoot: workspace,
    });
    assert.equal(store.listWorkspaceChanges(sessionId).length, 1);
    store.deleteSession(sessionId);
    assert.equal(store.listWorkspaceChanges(sessionId).length, 0);
  });
});

describe("kernel 写工具成功 → 落变更账本并广播 workspace.changed", () => {
  let root: string;
  let workspace: string;
  let store: AgentStore;
  let bus: EventBus;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-changes-kernel-"));
    workspace = path.join(root, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    store = new AgentStore(path.join(root, "agent.db"));
    bus = new EventBus();
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernelWith(model: ModelClient): AgentKernel {
    return new AgentKernel({
      store,
      bus,
      tools: new ToolRegistry(),
      model,
      workspaceRoot: workspace,
      systemPrompt: buildSystemPrompt({
        workspaceRoot: workspace,
        modelName: model.name,
      }),
      maxSteps: 8,
      maxContextMessages: 40,
    });
  }

  it("workspace_write 成功 → 变更行 + workspace.changed 事件；敏感路径失败不记录", async () => {
    const model = scriptedModel([
      {
        toolCalls: [
          {
            id: "call_1",
            name: "workspace_write",
            arguments: JSON.stringify({ path: "notes/a.md", content: "hello v1" }),
          },
        ],
      },
      { content: "done" },
    ]);
    const kernel = kernelWith(model);
    const id = store.createSession({ model: "fake-model", workspace }).id;
    await kernel.startRun(id, "write the note", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    const changes = store.listWorkspaceChanges(id);
    assert.equal(changes.length, 1);
    const change = changes[0]!;
    assert.equal(change.sessionId, id);
    assert.equal(change.toolCallId, "call_1");
    assert.equal(change.tool, "workspace_write");
    assert.equal(change.path, "notes/a.md");
    assert.equal(change.beforeText, null);
    assert.equal(change.afterText, "hello v1");
    assert.equal(change.existedBefore, false);
    assert.equal(change.workspaceRoot, workspace);
    assert.equal(change.revertedAt, null);
    assert.equal(
      store
        .listEvents(id)
        .some(
          (event) =>
            event.type === "workspace.changed" &&
            (event.payload.change as { id?: string } | undefined)?.id === change.id,
        ),
      true,
      "成功写文件应广播 workspace.changed",
    );

    /* 第二次 run：编辑同一文件 → 前后快照；随后撤销恢复原文 */
    const editModel = scriptedModel([
      {
        toolCalls: [
          {
            id: "call_2",
            name: "workspace_edit",
            arguments: JSON.stringify({
              path: "notes/a.md",
              oldText: "v1",
              newText: "v2",
            }),
          },
        ],
      },
      { content: "done" },
    ]);
    const editKernel = kernelWith(editModel);
    await editKernel.startRun(id, "edit the note", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    const afterEdit = store.listWorkspaceChanges(id);
    assert.equal(afterEdit.length, 2);
    const editChange = afterEdit[0]!;
    assert.equal(editChange.tool, "workspace_edit");
    assert.equal(editChange.beforeText, "hello v1");
    assert.equal(editChange.afterText, "hello v2");
    await revertWorkspaceChange(editChange);
    assert.equal(
      await fs.readFile(path.join(workspace, "notes/a.md"), "utf8"),
      "hello v1",
    );

    /* 敏感路径写入被工具拒绝 → 不产生变更行 */
    const badModel = scriptedModel([
      {
        toolCalls: [
          {
            id: "call_3",
            name: "workspace_write",
            arguments: JSON.stringify({ path: ".env", content: "SECRET=1" }),
          },
        ],
      },
      { content: "done" },
    ]);
    const badKernel = kernelWith(badModel);
    const badId = store.createSession({ model: "fake-model", workspace }).id;
    await badKernel.startRun(badId, "write secret", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitFor(() => (store.getSession(badId)?.status === "idle" ? true : undefined));
    assert.equal(store.listWorkspaceChanges(badId).length, 0);
  });
});

describe("HTTP：GET /api/sessions/:id/changes 与 POST .../revert", () => {
  let root: string;
  let dbPath: string;
  let port: number;
  let token: string;
  let child: ChildProcess | undefined;

  async function freePort(): Promise<number> {
    const probe = net.createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const address = probe.address();
    const chosen = address && typeof address === "object" ? address.port : 0;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    return chosen;
  }

  interface HttpResult {
    status: number;
    json: {
      ok: boolean;
      data?: {
        session?: { id: string; workspace: string };
        changes?: Array<{
          id: string;
          tool: string;
          path: string;
          revertedAt: number | null;
          afterText: string | null;
        }>;
        change?: { id: string; revertedAt: number | null };
        events?: Array<{ payload?: { type?: string } }>;
      };
      error?: { code: string };
    };
  }

  async function api(
    method: string,
    pathname: string,
    body?: Record<string, unknown>,
  ): Promise<HttpResult> {
    const headers: Record<string, string> = {};
    if (body) headers["content-type"] = "application/json";
    if (token) headers.authorization = "Bearer " + token;
    const response = await fetch("http://127.0.0.1:" + String(port) + pathname, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: response.status,
      json: (await response.json()) as HttpResult["json"],
    };
  }

  before(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-changes-http-"));
    dbPath = path.join(root, "agent.db");
    port = await freePort();
    const kernelEnv: NodeJS.ProcessEnv = {
      ...process.env,
      AGENT_PORT: String(port),
      AGENT_DB: dbPath,
      AGENT_WORKSPACE: path.join(root, "workspace"),
      AGENT_DEMO_MODEL: "1",
    };
    delete kernelEnv.AGENT_AUTH_TOKEN;
    delete kernelEnv.AGENT_AUTH_TOKEN_FILE;
    child = spawn(process.execPath, [TSX_CLI, "src/index.ts"], {
      cwd: SERVER_DIR,
      env: kernelEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", () => undefined);
    child.stderr?.on("data", () => undefined);
    const started = Date.now();
    for (;;) {
      try {
        const response = await fetch(
          "http://127.0.0.1:" + String(port) + "/api/health",
        );
        if (response.ok) break;
      } catch {
        /* server still starting */
      }
      if (Date.now() - started > 15_000) throw new Error("server did not start");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    token = (await fs.readFile(path.join(root, ".agent-token"), "utf8")).trim();
  });

  after(async () => {
    if (child && child.exitCode === null) {
      const exited = new Promise<void>((resolve) =>
        child?.once("exit", () => resolve()),
      );
      child.kill("SIGTERM");
      await Promise.race([
        exited,
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
      if (child.exitCode === null) {
        const killed = new Promise<void>((resolve) =>
          child?.once("exit", () => resolve()),
        );
        child.kill("SIGKILL");
        await Promise.race([
          killed,
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
      }
    }
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        await fs.rm(root, { recursive: true, force: true });
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  });

  it("列出变更、撤销落盘并写审计；重复撤销 409、冲突 409、未知 change 404", async () => {
    const created = await api("POST", "/api/sessions", { title: "changes-http" });
    assert.equal(created.status, 201);
    const session = created.json.data?.session;
    assert.ok(session, "创建会话应返回 session");
    const sessionId = session.id;

    const notePath = path.join(session.workspace, "http-note.txt");
    await fs.mkdir(path.dirname(notePath), { recursive: true });
    await fs.writeFile(notePath, "after-http", "utf8");

    /* 与 server 共用同一个 SQLite 文件：直接落一条「已写」的变更记录。 */
    const writer = new AgentStore(dbPath);
    const change = writer.recordWorkspaceChange({
      sessionId,
      runId: "run-http",
      tool: "workspace_write",
      path: "http-note.txt",
      beforeText: "before-http",
      afterText: "after-http",
      existedBefore: true,
      workspaceRoot: session.workspace,
    });
    const conflictChange = writer.recordWorkspaceChange({
      sessionId,
      runId: "run-http",
      tool: "workspace_write",
      path: "http-conflict.txt",
      beforeText: "old",
      afterText: "recorded-after",
      existedBefore: true,
      workspaceRoot: session.workspace,
    });
    writer.close();
    await fs.writeFile(path.join(session.workspace, "http-conflict.txt"), "recorded-after", "utf8");

    const listed = await api("GET", "/api/sessions/" + sessionId + "/changes");
    assert.equal(listed.status, 200);
    const changes = listed.json.data?.changes ?? [];
    assert.equal(changes.length, 2);
    assert.equal(
      changes.some((item) => item.id === change.id && item.afterText === "after-http"),
      true,
    );

    const reverted = await api(
      "POST",
      "/api/sessions/" + sessionId + "/changes/" + change.id + "/revert",
    );
    assert.equal(reverted.status, 200);
    assert.equal(typeof reverted.json.data?.change?.revertedAt, "number");
    assert.equal(await fs.readFile(notePath, "utf8"), "before-http");

    const again = await api(
      "POST",
      "/api/sessions/" + sessionId + "/changes/" + change.id + "/revert",
    );
    assert.equal(again.status, 409);
    assert.equal(again.json.error?.code, "already_reverted");

    const trail = await api("GET", "/api/audit?limit=20");
    assert.equal(
      (trail.json.data?.events ?? []).some(
        (event) => event.payload?.type === "workspace.change_reverted",
      ),
      true,
      "撤销应落审计事件 workspace.change_reverted",
    );

    /* 文件在记录后被改过 → 冲突拒绝，不覆盖 */
    await fs.writeFile(
      path.join(session.workspace, "http-conflict.txt"),
      "user changed",
      "utf8",
    );
    const conflicted = await api(
      "POST",
      "/api/sessions/" + sessionId + "/changes/" + conflictChange.id + "/revert",
    );
    assert.equal(conflicted.status, 409);
    assert.equal(conflicted.json.error?.code, "conflict");
    assert.equal(
      await fs.readFile(path.join(session.workspace, "http-conflict.txt"), "utf8"),
      "user changed",
    );

    const missing = await api(
      "POST",
      "/api/sessions/" + sessionId + "/changes/chg-missing/revert",
    );
    assert.equal(missing.status, 404);
  });
});
