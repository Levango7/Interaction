import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { EventBus } from "../src/events.js";
import { AgentKernel } from "../src/kernel.js";
import { FakeModel } from "../src/model.js";
import { createShellTool } from "../src/shell-tool.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient, PermissionMode, ToolCall } from "../src/types.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(TEST_DIR, "..");
const AGENT_DIR = path.resolve(SERVER_DIR, "..");
const TSX_CLI = path.join(AGENT_DIR, "node_modules", "tsx", "dist", "cli.mjs");

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out waiting for condition");
}

async function waitForAsync<T>(
  fn: () => Promise<T | undefined>,
  timeoutMs = 10_000,
): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error("timed out waiting for async condition");
}

/** 第一轮硬发指定工具调用，第二轮收尾；同时记录模型实际拿到的工具名。 */
function scriptedModel(
  calls: Array<{ name: string; arguments: string }>,
  seen?: (tools: string[]) => void,
): ModelClient {
  let round = 0;
  return {
    name: "scripted",
    isDemo: true,
    async complete(request) {
      seen?.(request.tools.map((tool) => tool.name));
      round += 1;
      if (round === 1) {
        return {
          content: "",
          toolCalls: calls.map((call, index): ToolCall => ({ ...call, id: "c" + String(index) })),
        };
      }
      return { content: "done", toolCalls: [] };
    },
  };
}

describe("权限模式 — 内核判定", () => {
  let root: string;
  let store: AgentStore;
  let bus: EventBus;
  let tools: ToolRegistry;
  let auditLog: Array<{ type: string; payload: Record<string, unknown> }>;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-pm-"));
    store = new AgentStore(path.join(root, "agent.db"));
    bus = new EventBus();
    tools = new ToolRegistry();
    auditLog = [];
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernelFor(model: ModelClient): AgentKernel {
    return new AgentKernel({
      store,
      bus,
      tools,
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: "test",
      maxSteps: 6,
      maxContextMessages: 40,
      audit: (type, payload) => auditLog.push({ type, payload }),
    });
  }

  function newSession(): string {
    return store.createSession({
      model: "scripted",
      workspace: path.join(root, "workspace"),
    }).id;
  }

  const WRITE_TOOLS = [
    "workspace_write",
    "workspace_edit",
    "workspace_move",
    "workspace_delete",
    "shell_run",
  ];

  it("plan: 模型只看到只读工具（含 plan_set），写工具不可见", async () => {
    const seen: string[][] = [];
    const kernel = kernelFor(scriptedModel([], (names) => seen.push(names)));
    const id = newSession();
    await kernel.startRun(id, "make a plan", { permissionMode: "plan" });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    const names = seen[0] ?? [];
    assert.ok(names.includes("plan_set"));
    assert.equal(names.some((name) => WRITE_TOOLS.includes(name)), false);
  });

  it("read-only: 模型工具表同样剥离写工具与 shell", async () => {
    const seen: string[][] = [];
    const kernel = kernelFor(scriptedModel([], (names) => seen.push(names)));
    const id = newSession();
    await kernel.startRun(id, "read only", { permissionMode: "read-only" });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    const names = seen[0] ?? [];
    assert.ok(names.includes("workspace_read"));
    assert.equal(names.some((name) => WRITE_TOOLS.includes(name)), false);
  });

  it("plan: 硬发写调用被拒，文件不变、不建审批、留审计", async () => {
    const kernel = kernelFor(
      scriptedModel([
        {
          name: "workspace_write",
          arguments: JSON.stringify({ path: "plan.md", content: "must not appear" }),
        },
      ]),
    );
    const id = newSession();
    await kernel.startRun(id, "write anyway", { permissionMode: "plan" });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    await assert.rejects(fs.stat(path.join(root, "workspace", "plan.md")));
    assert.equal(store.listApprovals(id).length, 0);
    const toolMessage = store.listMessages(id).find((message) => message.role === "tool");
    assert.match(toolMessage?.content ?? "", /plan_mode_write_blocked/);
    assert.match(toolMessage?.content ?? "", /只出计划不执行/);
    assert.equal(
      auditLog.some(
        (event) =>
          event.type === "permission_mode.write_blocked" &&
          event.payload.permissionMode === "plan",
      ),
      true,
    );
  });

  it("acceptEdits: workspace_read 免批、workspace_edit 免批且文件真改", async () => {
    const workspace = path.join(root, "workspace");
    await fs.writeFile(path.join(workspace, "note.txt"), "before", "utf8");
    const kernel = kernelFor(
      scriptedModel([
        { name: "workspace_read", arguments: JSON.stringify({ path: "note.txt" }) },
        {
          name: "workspace_edit",
          arguments: JSON.stringify({
            path: "note.txt",
            oldText: "before",
            newText: "after",
          }),
        },
      ]),
    );
    const id = newSession();
    await kernel.startRun(id, "edit note", { permissionMode: "acceptEdits" });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    assert.equal(await fs.readFile(path.join(workspace, "note.txt"), "utf8"), "after");
    assert.equal(store.listApprovals(id).length, 0);
    assert.equal(
      store.listMessages(id).filter((message) => message.role === "tool").length,
      2,
    );
  });

  it("acceptEdits: shell_run 仍然必批", async () => {
    tools.register(createShellTool({ url: "http://127.0.0.1:1/exec", token: "dummy" }));
    const kernel = kernelFor(
      scriptedModel([
        { name: "shell_run", arguments: JSON.stringify({ command: "echo hi" }) },
      ]),
    );
    const id = newSession();
    await kernel.startRun(id, "shell", { permissionMode: "acceptEdits" });
    const approval = await waitFor(() => store.listApprovals(id)[0]);
    assert.equal(approval.toolName, "shell_run");
    assert.equal(approval.permissionMode, "acceptEdits");
    assert.equal(store.getSession(id)?.status, "waiting_approval");
    await kernel.resolveApproval(approval.id, "rejected");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
  });

  it("acceptEdits: workspace_delete 不再免批（决策2）", async () => {
    const kernel = kernelFor(
      scriptedModel([
        { name: "workspace_delete", arguments: JSON.stringify({ path: "notes.txt" }) },
      ]),
    );
    const id = newSession();
    await kernel.startRun(id, "delete a file", { permissionMode: "acceptEdits" });
    const approval = await waitFor(() => store.listApprovals(id)[0]);
    assert.equal(approval.toolName, "workspace_delete");
    assert.equal(approval.permissionMode, "acceptEdits");
    assert.equal(store.getSession(id)?.status, "waiting_approval");
    await kernel.resolveApproval(approval.id, "rejected");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
  });

  it("read-only: 非只读工具仍被拒且不建审批（回归）", async () => {
    const kernel = kernelFor(new FakeModel());
    const id = newSession();
    await kernel.startRun(id, "please write a demo file", { permissionMode: "read-only" });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    assert.equal(store.listApprovals(id).length, 0);
    assert.match(
      store.listMessages(id).map((message) => message.content).join("\n"),
      /read_only_mode/,
    );
    await assert.rejects(
      fs.stat(path.join(root, "workspace", "demo", "hello.md")),
    );
  });

  it("ask: 写工具仍停在审批之后（回归）", async () => {
    const kernel = kernelFor(new FakeModel());
    const id = newSession();
    await kernel.startRun(id, "please write a demo file");
    const approval = await waitFor(() => store.listApprovals(id)[0]);
    assert.equal(approval.toolName, "workspace_write");
    assert.equal(store.getSession(id)?.status, "waiting_approval");
    await kernel.resolveApproval(approval.id, "rejected");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    assert.equal(
      store.listEvents(id).filter((event) => event.type === "run.started").length,
      1,
      "内存中的 run 走审批不应重复发 run.started",
    );
    await assert.rejects(
      fs.stat(path.join(root, "workspace", "demo", "hello.md")),
    );
  });

  it("内核按会话保存的模式兜底，且拒绝非法模式", async () => {
    const kernel = kernelFor(new FakeModel());
    const id = newSession();
    kernel.setPermissionMode(id, "read-only");
    await kernel.startRun(id, "please write a demo file");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
    assert.equal(store.listApprovals(id).length, 0);
    await assert.rejects(
      kernel.startRun(id, "again", { permissionMode: "chaos" as PermissionMode }),
      /invalid permission mode/,
    );
  });

  it("run.started 事件带本次生效模式：会话值与单次覆盖值都可见", async () => {
    const kernel = kernelFor(new FakeModel());
    const id = newSession();
    const starts: Array<{ runId?: unknown; permissionMode?: unknown }> = [];
    const off = bus.subscribe(id, (event) => {
      if (event.type === "run.started") starts.push(event.payload);
    });
    try {
      kernel.setPermissionMode(id, "read-only");
      const first = await kernel.startRun(id, "hello");
      await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
      const second = await kernel.startRun(id, "hello again", {
        permissionMode: "acceptEdits",
      });
      await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

      assert.equal(starts.length, 2);
      assert.equal(starts[0]?.runId, first.runId);
      assert.equal(starts[0]?.permissionMode, "read-only");
      assert.equal(starts[1]?.runId, second.runId);
      assert.equal(starts[1]?.permissionMode, "acceptEdits");
      assert.equal(kernel.activeRunPermissionMode(id), null);
      assert.equal(store.getSession(id)?.permissionMode, "read-only");
    } finally {
      off();
    }
  });

  it("B1'：崩溃后批旧卡按建卡时的模式重建 run，不取会话当前模式", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const deferred: ModelClient = {
      name: "scripted",
      isDemo: true,
      async complete() {
        await gate;
        return { content: "done", toolCalls: [] };
      },
    };
    const kernel = kernelFor(deferred);
    const id = newSession();
    kernel.setPermissionMode(id, "read-only");
    const assistant = store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "等待人工批准",
    });
    store.updateSession(id, { status: "waiting_approval" });
    const approval = store.createApproval({
      sessionId: id,
      runId: "crashed-run",
      messageId: assistant.id,
      toolCallId: "stalled-call",
      toolName: "workspace_write",
      args: { path: "note.txt", content: "x" },
      argsHash: "hash",
      permissionMode: "acceptEdits",
    });
    assert.equal(store.getApproval(approval.id)?.permissionMode, "acceptEdits");

    try {
      const resolved = await kernel.resolveApproval(approval.id, "approved");
      assert.equal(resolved.runId, "crashed-run");
      assert.equal(kernel.activeRunId(id), "crashed-run");
      assert.equal(kernel.activeRunPermissionMode(id), "acceptEdits");
      assert.equal(store.getSession(id)?.permissionMode, "read-only");
    } finally {
      release();
    }
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
  });

  it("B1' 兼容：老审批没有 permissionMode 时仍回退到会话模式", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const deferred: ModelClient = {
      name: "scripted",
      isDemo: true,
      async complete() {
        await gate;
        return { content: "done", toolCalls: [] };
      },
    };
    const kernel = kernelFor(deferred);
    const id = newSession();
    kernel.setPermissionMode(id, "plan");
    const assistant = store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "等待人工批准",
    });
    store.updateSession(id, { status: "waiting_approval" });
    const approval = store.createApproval({
      sessionId: id,
      runId: "legacy-run",
      messageId: assistant.id,
      toolCallId: "legacy-call",
      toolName: "workspace_write",
      args: { path: "note.txt", content: "x" },
      argsHash: "hash",
    });
    assert.equal(store.getApproval(approval.id)?.permissionMode, undefined);

    try {
      await kernel.resolveApproval(approval.id, "approved");
      assert.equal(kernel.activeRunPermissionMode(id), "plan");
    } finally {
      release();
    }
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
  });

  it("崩溃恢复：approve 后补发 run.started，载荷带恢复出的生效模式", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const deferred: ModelClient = {
      name: "scripted",
      isDemo: true,
      async complete() {
        await gate;
        return { content: "done", toolCalls: [] };
      },
    };
    const kernel = kernelFor(deferred);
    const id = newSession();
    kernel.setPermissionMode(id, "ask");
    const assistant = store.addMessage({
      sessionId: id,
      role: "assistant",
      content: "等待人工批准",
    });
    store.updateSession(id, { status: "waiting_approval" });
    const approval = store.createApproval({
      sessionId: id,
      runId: "recovered-run",
      messageId: assistant.id,
      toolCallId: "recovered-call",
      toolName: "workspace_write",
      args: { path: "note.txt", content: "x" },
      argsHash: "hash",
      permissionMode: "acceptEdits",
    });
    const starts: Array<Record<string, unknown>> = [];
    const off = bus.subscribe(id, (event) => {
      if (event.type === "run.started") starts.push(event.payload);
    });
    try {
      await kernel.resolveApproval(approval.id, "approved");
      assert.equal(starts.length, 1);
      assert.equal(starts[0]?.runId, approval.runId);
      assert.equal(starts[0]?.permissionMode, "acceptEdits");
      assert.equal(starts[0]?.autoResumed, undefined);
      assert.equal(kernel.activeRunPermissionMode(id), "acceptEdits");
      assert.equal(store.getSession(id)?.permissionMode, "ask");
    } finally {
      release();
      off();
    }
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));
  });
});

describe("权限模式 — HTTP 会话接口", () => {
  let root: string;
  let port: number;
  let token = "";
  let child: ChildProcess;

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
        session?: { id: string; status: string; permissionMode: PermissionMode; archived?: boolean };
        sessions?: Array<{ id: string; permissionMode: PermissionMode; archived?: boolean }>;
        messages?: Array<{ content: string }>;
        approvals?: Array<{ id: string; toolName: string; status: string }>;
        events?: Array<{ type: string; payload: { type?: string } }>;
        activeRunId?: string | null;
        activeRunPermissionMode?: PermissionMode | null;
        resumable?: { status: string; goal: string; mode: string | null } | null;
        runId?: string;
        memories?: Array<{ id: string; scope: string; text: string }>;
        notes?: Array<{ id: string; title: string; content: string }>;
        task?: { id: string; sessionId?: string | null };
        tasks?: Array<{ id: string; sessionId?: string | null }>;
        context?: {
          estimatedContextTokens: number;
          summary?: { text: string; throughSeq: number; updatedAt: number };
        };
      };
      error?: { code: string; message: string };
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

  function waitStatus(id: string, status: string): Promise<{ status: string }> {
    return waitForAsync(async () => {
      const result = await api("GET", "/api/sessions/" + id);
      const session = result.json.data?.session;
      return session && session.status === status ? session : undefined;
    });
  }

  before(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-pm-http-"));
    port = await freePort();
    const kernelEnv: NodeJS.ProcessEnv = {
      ...process.env,
      AGENT_PORT: String(port),
      AGENT_DB: path.join(root, "agent.db"),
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
    await waitForAsync(async () => {
      try {
        const response = await fetch("http://127.0.0.1:" + String(port) + "/api/health");
        return response.ok ? true : undefined;
      } catch {
        return undefined;
      }
    });
    token = (await fs.readFile(path.join(root, ".agent-token"), "utf8")).trim();
  });

  after(async () => {
    if (child && child.exitCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill("SIGTERM");
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
      if (child.exitCode === null) {
        const killed = new Promise<void>((resolve) => child.once("exit", () => resolve()));
        child.kill("SIGKILL");
        await Promise.race([killed, new Promise((resolve) => setTimeout(resolve, 3000))]);
      }
    }
    /* Windows 上进程退出后 SQLite 文件句柄释放有延迟，直接删会 EBUSY。
       短重试几次；仍失败也不该把「所有断言通过」的套件判红。 */
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        await fs.rm(root, { recursive: true, force: true });
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  });

  async function createSession(): Promise<string> {
    const created = await api("POST", "/api/sessions", { title: "pm-http" });
    assert.equal(created.status, 201);
    return created.json.data?.session?.id as string;
  }

  it("默认生成并持久化 loopback token：无 Bearer 401、带 Bearer 可达", async () => {
    assert.ok(token.length >= 32, "生成的 token 长度应 >= 32");
    assert.equal(
      (await fs.readFile(path.join(root, ".agent-token"), "utf8")).trim(),
      token,
      "token 必须持久化在同一文件",
    );
    const unauth = await fetch(
      "http://127.0.0.1:" + String(port) + "/api/sessions",
    );
    assert.equal(unauth.status, 401);
    const health = await fetch(
      "http://127.0.0.1:" + String(port) + "/api/health",
    );
    assert.equal(health.status, 200);
    const authed = await api("GET", "/api/sessions");
    assert.equal(authed.status, 200);
  });

  it("PATCH 保存模式后 GET 能读回；非法值 400 且不改动", async () => {
    const id = await createSession();
    const patched = await api("PATCH", "/api/sessions/" + id, { permissionMode: "plan" });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.data?.session?.permissionMode, "plan");
    const listed = await api("GET", "/api/sessions");
    assert.equal(
      listed.json.data?.sessions?.find((session) => session.id === id)?.permissionMode,
      "plan",
    );
    const bad = await api("PATCH", "/api/sessions/" + id, { permissionMode: "chaos" });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error?.code, "invalid_permission_mode");
    const detail = await api("GET", "/api/sessions/" + id);
    assert.equal(detail.json.data?.session?.permissionMode, "plan");
    const trail = await api("GET", "/api/audit?limit=20");
    assert.equal(
      (trail.json.data?.events ?? []).some(
        (event) => event.payload?.type === "permission_mode.changed",
      ),
      true,
    );
  });

  it("context 端点按需返回已保存的模型摘要与覆盖边界", async () => {
    const id = await createSession();
    const before = await api("GET", "/api/sessions/" + id + "/context");
    assert.equal(before.status, 200);
    assert.equal(typeof before.json.data?.context?.estimatedContextTokens, "number");
    assert.equal(before.json.data?.context?.summary, undefined);

    const store = new AgentStore(path.join(root, "agent.db"));
    try {
      store.saveContextSummary({
        sessionId: id,
        summary: "  第一轮摘要  ",
        throughMessageId: "m1",
        throughSeq: 7,
      });
    } finally {
      store.close();
    }

    const after = await api("GET", "/api/sessions/" + id + "/context");
    assert.equal(after.status, 200);
    const summary = after.json.data?.context?.summary;
    assert.equal(summary?.text, "第一轮摘要");
    assert.equal(summary?.throughSeq, 7);
    assert.equal(typeof summary?.updatedAt, "number");
    assert.ok((summary?.updatedAt ?? 0) > 0);
    assert.equal(typeof after.json.data?.context?.estimatedContextTokens, "number");
  });

  it("send 不带 permissionMode 时使用会话保存的值", async () => {
    const id = await createSession();
    await api("PATCH", "/api/sessions/" + id, { permissionMode: "read-only" });
    const sent = await api("POST", "/api/sessions/" + id + "/messages", {
      content: "please write a demo file",
    });
    assert.equal(sent.status, 202);
    await waitStatus(id, "idle");
    const detail = await api("GET", "/api/sessions/" + id);
    assert.equal(detail.json.data?.approvals?.length, 0);
    assert.equal(
      detail.json.data?.messages?.some((message) =>
        String(message.content).includes("read_only_mode"),
      ),
      true,
    );
  });

  it("send 带 permissionMode 仅覆盖本次，不回写会话", async () => {
    const id = await createSession();
    await api("PATCH", "/api/sessions/" + id, { permissionMode: "read-only" });
    const sent = await api("POST", "/api/sessions/" + id + "/messages", {
      content: "please write a demo file",
      permissionMode: "ask",
    });
    assert.equal(sent.status, 202);
    await waitForAsync(async () => {
      const detail = await api("GET", "/api/sessions/" + id);
      return (detail.json.data?.approvals?.length ?? 0) > 0 ? true : undefined;
    });
    const detail = await api("GET", "/api/sessions/" + id);
    assert.equal(detail.json.data?.session?.permissionMode, "read-only");
    assert.equal(
      detail.json.data?.messages?.some((message) =>
        String(message.content).includes("read_only_mode"),
      ),
      false,
    );
    const approvalId = detail.json.data?.approvals?.[0]?.id as string;
    await api("POST", "/api/approvals/" + approvalId, { decision: "reject" });
    await waitStatus(id, "idle");
  });

  it("send 非法 permissionMode 返回 400", async () => {
    const id = await createSession();
    const bad = await api("POST", "/api/sessions/" + id + "/messages", {
      content: "hello",
      permissionMode: "chaos",
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error?.code, "invalid_permission_mode");
  });

  it("GET 会话详情暴露 activeRunPermissionMode，run 结束后回到 null", async () => {
    const id = await createSession();
    await api("PATCH", "/api/sessions/" + id, { permissionMode: "read-only" });
    const sent = await api("POST", "/api/sessions/" + id + "/messages", {
      content: "please write a demo file",
      permissionMode: "ask",
    });
    assert.equal(sent.status, 202);
    await waitForAsync(async () => {
      const detail = await api("GET", "/api/sessions/" + id);
      return (detail.json.data?.approvals?.length ?? 0) > 0 ? true : undefined;
    });
    const waiting = await api("GET", "/api/sessions/" + id);
    assert.notEqual(waiting.json.data?.activeRunId, null);
    assert.equal(waiting.json.data?.activeRunPermissionMode, "ask");
    assert.equal(waiting.json.data?.session?.permissionMode, "read-only");

    const approvalId = waiting.json.data?.approvals?.[0]?.id as string;
    await api("POST", "/api/approvals/" + approvalId, { decision: "reject" });
    await waitStatus(id, "idle");
    const done = await api("GET", "/api/sessions/" + id);
    assert.equal(done.json.data?.activeRunId, null);
    assert.equal(done.json.data?.activeRunPermissionMode, null);
  });

  it("GET /api/tools 发布派生结果：工具事实 + 四档 visible/approvalRequired/blocked", async () => {
    const result = await api("GET", "/api/tools");
    assert.equal(result.status, 200);
    const list = (result.json.data?.tools ?? []) as Array<{
      name: string;
      requiresApproval: boolean;
      readOnly: boolean;
      parallelSafe: boolean;
      autoApproveInAcceptEdits: boolean;
      source: string;
      modes: Record<
        PermissionMode,
        { visible: boolean; approvalRequired: boolean; blocked: boolean }
      >;
    }>;

    const write = list.find((tool) => tool.name === "workspace_write");
    assert.ok(write, "/api/tools 应包含 workspace_write");
    assert.equal(write.requiresApproval, true);
    assert.equal(write.readOnly, false);
    assert.equal(write.autoApproveInAcceptEdits, true);
    assert.equal(write.source, "builtin", "未标 source 的内置工具缺省归一为 builtin");
    assert.deepEqual(write.modes.ask, {
      visible: true,
      approvalRequired: true,
      blocked: false,
    });
    assert.deepEqual(write.modes.acceptEdits, {
      visible: true,
      approvalRequired: false,
      blocked: false,
    }, "acceptEdits 下工作区写工具预导出为免批");
    assert.deepEqual(write.modes.plan, {
      visible: false,
      approvalRequired: true,
      blocked: true,
    }, "plan 下写工具不可见且被禁止执行");
    assert.equal(write.modes["read-only"].visible, false);
    assert.equal(write.modes["read-only"].blocked, true);

    const del = list.find((tool) => tool.name === "workspace_delete");
    assert.ok(del, "/api/tools 应包含 workspace_delete");
    assert.equal(del.requiresApproval, true);
    assert.equal(del.autoApproveInAcceptEdits, false, "决策2：delete 不再声明 acceptEdits 免批");
    assert.equal(del.modes.acceptEdits.approvalRequired, true, "acceptEdits 下删除仍必批");

    const read = list.find((tool) => tool.name === "workspace_read");
    assert.ok(read, "/api/tools 应包含 workspace_read");
    assert.equal(read.readOnly, true);
    assert.equal(read.autoApproveInAcceptEdits, false);
    assert.equal(read.modes.plan.visible, true);
    assert.equal(read.modes.plan.approvalRequired, false);
    assert.equal(read.modes.plan.blocked, false);
    assert.equal(read.modes.acceptEdits.approvalRequired, false);
    assert.equal(read.source, "builtin");
  });

  it("POST /api/sessions/:id/resume：无 checkpoint 返回 409；详情暴露 resumable 字段", async () => {
    const id = await createSession();
    const detail = await api("GET", "/api/sessions/" + id);
    assert.equal(detail.status, 200);
    assert.equal(detail.json.data?.resumable ?? null, null);

    const none = await api("POST", "/api/sessions/" + id + "/resume", {});
    assert.equal(none.status, 409);
    assert.equal(none.json.error?.code, "not_resumable");

    const bad = await api("POST", "/api/sessions/" + id + "/resume", { mode: "chaos" });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error?.code, "invalid_mode");
  });

  it("PATCH archived 归档/取消归档；非法类型 400", async () => {
    const id = await createSession();
    const archived = await api("PATCH", "/api/sessions/" + id, { archived: true });
    assert.equal(archived.status, 200);
    assert.equal(archived.json.data?.session?.archived, true);
    const listed = await api("GET", "/api/sessions");
    assert.equal(
      listed.json.data?.sessions?.find((item) => item.id === id)?.archived,
      true,
    );
    const restored = await api("PATCH", "/api/sessions/" + id, { archived: false });
    assert.equal(restored.status, 200);
    assert.equal(restored.json.data?.session?.archived, false);
    const bad = await api("PATCH", "/api/sessions/" + id, { archived: "yes" });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error?.code, "bad_request");
    const empty = await api("PATCH", "/api/sessions/" + id, {});
    assert.equal(empty.status, 400);
  });

  it("GET /api/memories 与 /api/notes 返回列表；DELETE 不存在的条目返回 404", async () => {
    const memories = await api("GET", "/api/memories");
    assert.equal(memories.status, 200);
    assert.ok(Array.isArray(memories.json.data?.memories));
    const notes = await api("GET", "/api/notes");
    assert.equal(notes.status, 200);
    assert.ok(Array.isArray(notes.json.data?.notes));

    const missingMemory = await api("DELETE", "/api/memories/missing-memory");
    assert.equal(missingMemory.status, 404);
    assert.equal(missingMemory.json.error?.code, "not_found");
    const missingNote = await api("DELETE", "/api/notes/missing-note");
    assert.equal(missingNote.status, 404);
    assert.equal(missingNote.json.error?.code, "not_found");
  });

  it("POST/PATCH /api/tasks 可关联会话；不存在的 sessionId 返回 400", async () => {
    const sessionId = await createSession();
    const created = await api("POST", "/api/tasks", {
      title: "关联任务",
      sessionId,
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.data?.task?.sessionId, sessionId);
    const taskId = created.json.data?.task?.id as string;

    const cleared = await api("PATCH", "/api/tasks/" + taskId, { sessionId: null });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.data?.task?.sessionId, null);

    const relinked = await api("PATCH", "/api/tasks/" + taskId, { sessionId });
    assert.equal(relinked.status, 200);
    assert.equal(relinked.json.data?.task?.sessionId, sessionId);

    /* 删除会话后任务保留但关联被解除，不留悬空引用。 */
    const deleted = await api("DELETE", "/api/sessions/" + sessionId);
    assert.equal(deleted.status, 200);
    const listedTasks = await api("GET", "/api/tasks");
    assert.equal(
      listedTasks.json.data?.tasks?.find((item) => item.id === taskId)?.sessionId,
      null,
    );

    const bad = await api("POST", "/api/tasks", {
      title: "坏任务",
      sessionId: "missing-session",
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error?.code, "bad_request");
  });

  it("GET /api/export 返回备份快照并写审计（无密钥字段）", async () => {
    const res = await api("GET", "/api/export");
    assert.equal(res.status, 200);
    const data = res.json.data as unknown as Record<string, unknown>;
    assert.equal(data.schemaVersion, 1);
    assert.equal(typeof data.exportedAt, "number");
    for (const key of [
      "projects",
      "workspaces",
      "sessions",
      "messages",
      "tasks",
      "memories",
      "notes",
      "schedules",
      "skills",
      "workingStates",
    ]) {
      assert.ok(Array.isArray(data[key]), key + " 应为数组");
    }
    assert.equal(JSON.stringify(data).includes("apiKey"), false);
    const trail = await api("GET", "/api/audit?limit=20");
    assert.equal(
      (trail.json.data?.events ?? []).some(
        (event) => event.payload?.type === "export.created",
      ),
      true,
    );
  });
});
