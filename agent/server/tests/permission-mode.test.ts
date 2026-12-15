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
});

describe("权限模式 — HTTP 会话接口", () => {
  let root: string;
  let port: number;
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
        session?: { id: string; status: string; permissionMode: PermissionMode };
        sessions?: Array<{ id: string; permissionMode: PermissionMode }>;
        messages?: Array<{ content: string }>;
        approvals?: Array<{ id: string; toolName: string; status: string }>;
        events?: Array<{ type: string; payload: { type?: string } }>;
      };
      error?: { code: string; message: string };
    };
  }

  async function api(
    method: string,
    pathname: string,
    body?: Record<string, unknown>,
  ): Promise<HttpResult> {
    const response = await fetch("http://127.0.0.1:" + String(port) + pathname, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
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
    child = spawn(process.execPath, [TSX_CLI, "src/index.ts"], {
      cwd: SERVER_DIR,
      env: {
        ...process.env,
        AGENT_PORT: String(port),
        AGENT_DB: path.join(root, "agent.db"),
        AGENT_WORKSPACE: path.join(root, "workspace"),
        AGENT_DEMO_MODEL: "1",
      },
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
});
