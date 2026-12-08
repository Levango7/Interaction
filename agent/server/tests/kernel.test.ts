import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel } from "../src/kernel.js";
import { FakeModel } from "../src/model.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ModelClient } from "../src/types.js";

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for condition");
}

describe("agent kernel", () => {
  let root: string;
  let store: AgentStore;
  let kernel: AgentKernel;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-agent-"));
    store = new AgentStore(path.join(root, "agent.db"));
    const bus = new EventBus();
    const tools = new ToolRegistry();
    kernel = new AgentKernel({
      store,
      bus,
      tools,
      model: new FakeModel(),
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "fake",
      }),
      maxSteps: 6,
      maxContextMessages: 40,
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

  it("streams a plain assistant answer and completes the run", async () => {
    const id = session();
    await kernel.startRun(id, "hello");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    const messages = store.listMessages(id);
    assert.equal(messages.some((message) => message.role === "assistant"), true);
    assert.equal(messages.some((message) => message.role === "tool"), false);
  });

  it("routes a run to the selected model and passes reasoning effort", async () => {
    const seen: Array<{ reasoningEffort?: string }> = [];
    const selected: ModelClient = {
      name: "picked-model",
      isDemo: true,
      async complete(request) {
        seen.push({ reasoningEffort: request.reasoningEffort });
        return { content: "picked answer", toolCalls: [] };
      },
    };
    const multiKernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      models: [new FakeModel(), selected],
      defaultModel: "prism-demo",
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: "multi",
      maxSteps: 6,
      maxContextMessages: 80,
    });
    const id = session();
    await multiKernel.startRun(id, "hello", {
      model: "picked-model",
      reasoningEffort: "high",
      contextLimit: 20,
    });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    assert.equal(seen[0]?.reasoningEffort, "high");
    assert.equal(store.getSession(id)?.model, "picked-model");
    assert.equal(
      store.listMessages(id).some((message) => message.content === "picked answer"),
      true,
    );
  });

  it("passes the selected agent mode into the system prompt", async () => {
    let system: string | undefined;
    const capturing: ModelClient = {
      name: "capture",
      isDemo: true,
      async complete(request) {
        const first = request.messages[0];
        system =
          first && first.role === "system" ? String(first.content) : undefined;
        return { content: "ok", toolCalls: [] };
      },
    };
    const customKernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model: capturing,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: "base prompt",
      maxSteps: 6,
      maxContextMessages: 40,
    });
    const id = session();

    await customKernel.startRun(id, "hello", { mode: "code" });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    assert.match(system ?? "", /base prompt/);
    assert.match(system ?? "", /Active mode: code\./);

    await customKernel.startRun(id, "hello again", { mode: "design" });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    assert.match(system ?? "", /Active mode: design\./);
  });

  it("rejects an unknown agent mode", async () => {
    const id = session();
    await assert.rejects(
      kernel.startRun(id, "hello", { mode: "chaos" as never }),
      /invalid agent mode/,
    );
  });

  it("renames a session with normalized whitespace", () => {
    const id = session();
    kernel.renameSession(id, "  My   Session  ");
    assert.equal(store.getSession(id)?.title, "My Session");
  });

  it("seeds a default project/workspace and supports tasks", () => {
    const project = store.listProjects()[0];
    assert.ok(project);
    const workspace = store.listWorkspaces(project.id)[0];
    assert.ok(workspace);
    assert.equal(workspace.isDefault, true);
    assert.equal(store.defaultProjectId, project.id);
    assert.equal(store.defaultWorkspaceId, workspace.id);

    const task = store.createTask({
      projectId: project.id,
      workspaceId: workspace.id,
      title: "write release note",
    });
    assert.equal(store.listTasks(project.id).length, 1);
    const done = store.updateTask(task.id, { status: "done" });
    assert.equal(done?.status, "done");
    store.deleteTask(task.id);
    assert.equal(store.listTasks(project.id).length, 0);

    const second = store.createProject({
      name: "Second project",
      workspaceRoot: path.join(root, "second"),
    });
    const extra = store.createWorkspace({
      projectId: second.project.id,
      name: "frontend",
      root: path.join(root, "second", "frontend"),
    });
    assert.equal(store.listWorkspaces(second.project.id).length, 2);
    assert.equal(extra.isDefault, false);
  });

  it("pauses a write behind approval and writes only after approval", async () => {
    const id = session();
    await kernel.startRun(id, "please write a demo file");
    const approval = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    assert.equal(approval.toolName, "workspace_write");
    assert.equal(store.getSession(id)?.status, "waiting_approval");
    const target = path.join(root, "workspace", "demo", "hello.md");
    await assert.rejects(fs.stat(target));

    await kernel.resolveApproval(approval.id, "approved");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    const text = await fs.readFile(target, "utf8");
    assert.match(text, /Hello from Prism Agent/);
    assert.equal(
      store
        .listMessages(id)
        .some(
          (message) =>
            message.role === "tool" && message.toolName === "workspace_write",
        ),
      true,
    );
  });

  it("read-only mode denies writes without creating an approval", async () => {
    const id = session();
    await kernel.startRun(id, "please write a demo file", {
      permissionMode: "read-only",
    });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    assert.equal(store.listApprovals(id).length, 0);
    await assert.rejects(
      fs.stat(path.join(root, "workspace", "demo", "hello.md")),
    );
    assert.equal(
      store
        .listMessages(id)
        .some((message) => message.content.includes("read_only_mode")),
      true,
    );
  });

  it("rejection is recorded and never writes the file", async () => {
    const id = session();
    await kernel.startRun(id, "please write a demo file");
    const approval = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    await kernel.resolveApproval(approval.id, "rejected", "not now");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    await assert.rejects(
      fs.stat(path.join(root, "workspace", "demo", "hello.md")),
    );
    assert.equal(
      store
        .listMessages(id)
        .some((message) => message.content.includes("approval_rejected")),
      true,
    );
  });

  it("plan_set updates the visible plan", async () => {
    const id = session();
    const planKernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model: new FakeModel("plan"),
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: "plan",
      maxSteps: 6,
      maxContextMessages: 40,
    });
    await planKernel.startRun(id, "plan this");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    const plan = store.getPlan(id);
    assert.equal(plan.steps.length, 3);
    assert.equal(plan.steps[0].status, "running");
  });

  it("re-arms approval for a repeated tool-call id in a new run", async () => {
    const id = session();
    await kernel.startRun(id, "write once");
    const first = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    await kernel.resolveApproval(first.id, "approved");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    await kernel.startRun(id, "write again");
    const second = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    assert.notEqual(second.id, first.id);
    assert.equal(store.getSession(id)?.status, "waiting_approval");
    await kernel.resolveApproval(second.id, "rejected", "stop");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
  });

  it("recovers a stale running session on startup", () => {
    const id = session();
    store.updateSession(id, { status: "running" });
    const recovered = store.recoverInterruptedRuns();
    assert.equal(recovered.running, 1);
    assert.equal(store.getSession(id)?.status, "failed");
  });

  it("does not reuse an approval for the same id in a later assistant message", async () => {
    let calls = 0;
    const scripted: ModelClient = {
      name: "scripted",
      isDemo: true,
      async complete() {
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              {
                id: "dup",
                name: "workspace_write",
                arguments: JSON.stringify({ path: "a.md", content: "a" }),
              },
            ],
          };
        }
        if (calls === 2) {
          return {
            content: "",
            toolCalls: [
              {
                id: "dup",
                name: "workspace_write",
                arguments: JSON.stringify({ path: "b.md", content: "b" }),
              },
            ],
          };
        }
        return { content: "done", toolCalls: [] };
      },
    };
    const scriptedKernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model: scripted,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: "scripted",
      maxSteps: 6,
      maxContextMessages: 40,
    });
    const id = session();
    await scriptedKernel.startRun(id, "write twice");
    const first = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    assert.equal((first.args as Record<string, unknown>).path, "a.md");
    await scriptedKernel.resolveApproval(first.id, "approved");

    const second = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    assert.notEqual(second.id, first.id);
    assert.equal((second.args as Record<string, unknown>).path, "b.md");
    await scriptedKernel.resolveApproval(second.id, "rejected", "no");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    await fs.stat(path.join(root, "workspace", "a.md"));
    await assert.rejects(fs.stat(path.join(root, "workspace", "b.md")));
  });

  it("cancelling a waiting run revokes its pending approval", async () => {
    const id = session();
    const { runId } = await kernel.startRun(id, "write");
    const approval = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    assert.equal(kernel.cancel(runId), true);
    await waitFor(() =>
      store.getSession(id)?.status === "cancelled" ? true : undefined,
    );
    assert.equal(store.getApproval(approval.id)?.status, "rejected");
    await assert.rejects(
      kernel.resolveApproval(approval.id, "approved"),
      /already resolved/,
    );
    await assert.rejects(
      fs.stat(path.join(root, "workspace", "demo", "hello.md")),
    );

    await kernel.startRun(id, "hello");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    assert.deepEqual(
      store.listMessages(id).map((message) => message.role),
      ["user", "assistant", "tool", "user", "assistant"],
    );
  });

  it("refuses to read known secret files", async () => {
    const id = session();
    const result = await new ToolRegistry().dispatch(
      "workspace_read",
      { path: ".env" },
      {
        sessionId: id,
        workspaceRoot: path.join(root, "workspace"),
        signal: new AbortController().signal,
        updatePlan: () => undefined,
      },
    );
    assert.equal(result.isError, true);
    assert.match(result.content, /sensitive paths/);
  });

  it("refuses to write known secret files (F-07)", async () => {
    const id = session();
    const workspace = path.join(root, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    const secret = path.join(workspace, ".env");
    await fs.writeFile(secret, "SECRET=original", "utf8");

    const result = await new ToolRegistry().dispatch(
      "workspace_write",
      { path: ".env", content: "SECRET=overwritten" },
      {
        sessionId: id,
        workspaceRoot: workspace,
        signal: new AbortController().signal,
        updatePlan: () => undefined,
      },
    );
    assert.equal(result.isError, true);
    assert.match(result.content, /sensitive paths are not writable/);
    assert.equal(await fs.readFile(secret, "utf8"), "SECRET=original");
  });

  it("rejects path traversal through the tool registry", async () => {
    const id = session();
    const result = await new ToolRegistry().dispatch(
      "workspace_read",
      { path: "../../etc/passwd" },
      {
        sessionId: id,
        workspaceRoot: path.join(root, "workspace"),
        signal: new AbortController().signal,
        updatePlan: () => undefined,
      },
    );
    assert.equal(result.isError, true);
    assert.match(result.content, /escapes the workspace/);
  });
});
