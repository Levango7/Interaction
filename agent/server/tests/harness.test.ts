import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel } from "../src/kernel.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type {
  ModelClient,
  ModelRequest,
  ModelResponse,
  ToolDefinition,
} from "../src/types.js";

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 5000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for condition");
}

describe("harness / loop", () => {
  let root: string;
  let store: AgentStore;
  let tools: ToolRegistry;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-harness-"));
    store = new AgentStore(path.join(root, "agent.db"));
    tools = new ToolRegistry();
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernelFor(
    model: ModelClient,
    maxSteps = 10,
    extra: { maxRunDurationMs?: number } = {},
  ): AgentKernel {
    return new AgentKernel({
      store,
      bus: new EventBus(),
      tools,
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: model.name,
      }),
      maxSteps,
      maxContextMessages: 60,
      ...(extra.maxRunDurationMs === undefined
        ? {}
        : { maxRunDurationMs: extra.maxRunDurationMs }),
    });
  }

  function session(): string {
    return store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
  }

  it("把代码维护的状态栏附在工具结果里，模型不靠历史自己数", async () => {
    await fs.writeFile(path.join(root, "workspace", "note.txt"), "hello", "utf8");
    const requests: ModelRequest[] = [];
    let calls = 0;
    const model: ModelClient = {
      name: "status-test",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        requests.push(request);
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              {
                id: "read-1",
                name: "workspace_read",
                arguments: JSON.stringify({ path: "note.txt" }),
              },
            ],
          };
        }
        return { content: "done", toolCalls: [] };
      },
    };

    const id = session();
    await kernelFor(model).startRun(id, "read note");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    const second = requests[1];
    assert.ok(second, "模型至少要被调用两次");
    const toolMessage = second.messages.find((message) => message.role === "tool");
    assert.ok(toolMessage, "第二次请求必须带工具结果");
    const payload = JSON.parse(toolMessage.content ?? "{}") as Record<string, unknown>;
    const status = String(payload.__agent_status ?? "");
    assert.match(status, /workspace_read=1/);
    assert.match(status, /goal: read note/);
    assert.match(status, /elapsed_ms: \d+/);
  });

  it("墙钟预算到点会以 time_budget 收口", async () => {
    const model: ModelClient = {
      name: "slow-test",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return {
          content: "",
          toolCalls: [
            {
              id: "p1",
              name: "plan_set",
              arguments: JSON.stringify({
                steps: [{ title: "慢步骤", status: "running" }],
              }),
            },
          ],
        };
      },
    };

    const id = session();
    await kernelFor(model, 5, { maxRunDurationMs: 40 }).startRun(id, "slow");
    await waitFor(() => (store.getSession(id)?.status === "failed" ? true : undefined));
  });

  it("同一个写调用重复到阈值就拦下，连续失败到阈值就熔断", async () => {
    const mute: ToolDefinition = {
      name: "test_mutate",
      description: "test-only mutating tool",
      parameters: { type: "object", properties: {} },
      requiresApproval: false,
      readOnly: false,
      parse(input) {
        return input && typeof input === "object"
          ? (input as Record<string, unknown>)
          : {};
      },
      async invoke() {
        return { content: JSON.stringify({ ok: true }) };
      },
    };
    tools.register(mute);

    let calls = 0;
    const model: ModelClient = {
      name: "loop-test",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        return {
          content: "",
          toolCalls: [
            {
              id: "m" + String(calls),
              name: "test_mutate",
              arguments: JSON.stringify({ value: "same" }),
            },
          ],
        };
      },
    };

    const id = session();
    await kernelFor(model, 12).startRun(id, "loop");
    await waitFor(() => (store.getSession(id)?.status === "failed" ? true : undefined));

    const messages = store.listMessages(id);
    assert.equal(
      messages.some((message) => message.content.includes("duplicate_call_blocked")),
      true,
      "第三次相同写调用必须被结构化拦下",
    );
  });

  it("只读工具遇到瞬态错误会自动重试，写工具不会", async () => {
    let readAttempts = 0;
    tools.register({
      name: "test_flaky_read",
      description: "test-only flaky read",
      parameters: { type: "object", properties: {} },
      requiresApproval: false,
      readOnly: true,
      parse(input) {
        return input && typeof input === "object"
          ? (input as Record<string, unknown>)
          : {};
      },
      async invoke() {
        readAttempts += 1;
        if (readAttempts === 1) {
          return {
            content: JSON.stringify({ error: "ECONNRESET" }),
            isError: true,
          };
        }
        return { content: JSON.stringify({ ok: true }) };
      },
    });

    let calls = 0;
    const model: ModelClient = {
      name: "retry-read-test",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              { id: "r1", name: "test_flaky_read", arguments: "{}" },
            ],
          };
        }
        return { content: "done", toolCalls: [] };
      },
    };

    const id = session();
    await kernelFor(model).startRun(id, "flaky read");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    assert.equal(readAttempts, 2, "只读瞬态错误必须自动重试一次");
    const toolMessage = store
      .listMessages(id)
      .find((message) => message.role === "tool");
    assert.match(toolMessage?.content ?? "", /"ok":true/);
    assert.match(toolMessage?.content ?? "", /"__retries":1/);
  });

  it("写工具遇到同样的瞬态错误不自动重放", async () => {
    let writeAttempts = 0;
    tools.register({
      name: "test_flaky_write",
      description: "test-only flaky write",
      parameters: { type: "object", properties: {} },
      requiresApproval: false,
      readOnly: false,
      parse(input) {
        return input && typeof input === "object"
          ? (input as Record<string, unknown>)
          : {};
      },
      async invoke() {
        writeAttempts += 1;
        return {
          content: JSON.stringify({ error: "ECONNRESET" }),
          isError: true,
        };
      },
    });

    let calls = 0;
    const model: ModelClient = {
      name: "retry-write-test",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              { id: "w1", name: "test_flaky_write", arguments: "{}" },
            ],
          };
        }
        return { content: "done", toolCalls: [] };
      },
    };

    const id = session();
    await kernelFor(model).startRun(id, "flaky write");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    assert.equal(writeAttempts, 1, "写工具失败必须原样回给模型，不能自动重放");
    const toolMessage = store
      .listMessages(id)
      .find((message) => message.role === "tool");
    assert.match(toolMessage?.content ?? "", /ECONNRESET/);
    const payload = JSON.parse(toolMessage?.content ?? "{}") as Record<
      string,
      unknown
    >;
    const error = payload.__error as Record<string, unknown>;
    assert.equal(error.kind, "transient");
    assert.equal(error.retryable, false);
  });

  it("权限类错误的分诊是 permission / 不可重试", async () => {
    let calls = 0;
    const model: ModelClient = {
      name: "classify-test",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              {
                id: "w1",
                name: "workspace_write",
                arguments: JSON.stringify({ path: "out.txt", content: "x" }),
              },
            ],
          };
        }
        return { content: "done", toolCalls: [] };
      },
    };

    const id = session();
    await kernelFor(model).startRun(id, "write", { permissionMode: "read-only" });
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    const message = store
      .listMessages(id)
      .find((item) => item.content.includes("read_only_mode"));
    assert.ok(message, "必须落 read_only_mode 工具结果");
    const payload = JSON.parse(message.content) as Record<string, unknown>;
    const error = payload.__error as Record<string, unknown>;
    assert.equal(error.kind, "permission");
    assert.equal(error.retryable, false);
  });

  it("写完成后计划还没收口，会退回让模型更新计划再结束", async () => {
    const requests: ModelRequest[] = [];
    let calls = 0;
    const model: ModelClient = {
      name: "plan-gate-test",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        requests.push(request);
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              {
                id: "p1",
                name: "plan_set",
                arguments: JSON.stringify({
                  steps: [{ title: "写文件", status: "running" }],
                }),
              },
            ],
          };
        }
        if (calls === 2) {
          return {
            content: "",
            toolCalls: [
              {
                id: "w1",
                name: "workspace_write",
                arguments: JSON.stringify({ path: "done.txt", content: "ok" }),
              },
            ],
          };
        }
        if (calls === 3) return { content: "done", toolCalls: [] };
        if (calls === 4) {
          return {
            content: "",
            toolCalls: [
              {
                id: "p2",
                name: "plan_set",
                arguments: JSON.stringify({
                  steps: [{ title: "写文件", status: "done" }],
                }),
              },
            ],
          };
        }
        return { content: "done", toolCalls: [] };
      },
    };

    const id = session();
    const kernel = kernelFor(model, 12);
    await kernel.startRun(id, "plan then write");
    const approval = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    await kernel.resolveApproval(approval.id, "approved");
    await waitFor(() => (store.getSession(id)?.status === "idle" ? true : undefined));

    assert.equal(store.getPlan(id).steps[0]?.status, "done");
    assert.equal(
      requests.some((request) =>
        request.messages.some(
          (message) =>
            message.role === "user" &&
            String(message.content ?? "").includes("plan has unfinished steps"),
        ),
      ),
      true,
      "计划未收口必须回注结构化原因",
    );
  });

  it("模型说完成了但文件被外部删掉，完成核验会退回并要求纠正", async () => {
    const target = path.join(root, "workspace", "out.txt");
    const requests: ModelRequest[] = [];
    let calls = 0;
    const model: ModelClient = {
      name: "verify-test",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        requests.push(request);
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              {
                id: "w1",
                name: "workspace_write",
                arguments: JSON.stringify({ path: "out.txt", content: "hello" }),
              },
            ],
          };
        }
        if (calls === 2) {
          await fs.rm(target, { force: true });
        }
        return { content: "done", toolCalls: [] };
      },
    };

    const id = session();
    const kernel = kernelFor(model, 12);
    await kernel.startRun(id, "write out.txt");
    const approval = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    await kernel.resolveApproval(approval.id, "approved");
    await waitFor(() => (store.getSession(id)?.status === "failed" ? true : undefined));

    assert.equal(
      requests.some((request) =>
        request.messages.some(
          (message) =>
            message.role === "user" &&
            String(message.content ?? "").includes("<verification_failed>") &&
            String(message.content ?? "").includes("write did not persist"),
        ),
      ),
      true,
      "完成核验失败必须把结构化原因回注给模型",
    );
  });
});
