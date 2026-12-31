import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AgentKernel } from "../src/kernel.js";
import { EventBus } from "../src/events.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import { buildSystemPrompt } from "../src/prompts.js";
import type {
  ModelClient,
  ModelResponse,
  PlanStep,
  ToolContext,
} from "../src/types.js";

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

function planCall(
  id: string,
  steps: Array<Record<string, unknown>>,
): { id: string; name: string; arguments: string } {
  return { id, name: "plan_set", arguments: JSON.stringify({ steps }) };
}

function completeCall(
  id: string,
  args: Record<string, unknown>,
): { id: string; name: string; arguments: string } {
  return { id, name: "complete_step", arguments: JSON.stringify(args) };
}

function readCall(
  id: string,
  filePath: string,
): { id: string; name: string; arguments: string } {
  return {
    id,
    name: "workspace_read",
    arguments: JSON.stringify({ path: filePath }),
  };
}

describe("plan_set / complete_step doneWhen（完成条件）", () => {
  function context(holder: { steps: PlanStep[] }): ToolContext {
    return {
      sessionId: "s1",
      workspaceRoot: path.join(os.tmpdir(), "prism-donewhen-tool"),
      signal: new AbortController().signal,
      updatePlan(steps) {
        holder.steps = steps;
      },
      getPlan() {
        return holder.steps.map((step) => ({ ...step }));
      },
    };
  }

  it("plan_set 保存 doneWhen，重发同 id 未写 doneWhen 时沿用旧值；complete_step 可覆盖/清空", async () => {
    const registry = new ToolRegistry();
    const holder = { steps: [] as PlanStep[] };
    const created = await registry.dispatch(
      "plan_set",
      {
        steps: [
          {
            id: "s1",
            title: "改配置",
            doneWhen: "config.ts 中 AGENT_MAX_STEPS 默认值为 16",
          },
          { id: "s2", title: "跑测试" },
        ],
      },
      context(holder),
    );
    assert.notEqual(created.isError, true, created.content);
    assert.equal(
      holder.steps[0]?.doneWhen,
      "config.ts 中 AGENT_MAX_STEPS 默认值为 16",
    );
    assert.equal(holder.steps[1]?.doneWhen, undefined);

    /* 重发计划但省略 doneWhen：沿用原条件 */
    const resent = await registry.dispatch(
      "plan_set",
      { steps: [{ id: "s1", title: "改配置" }, { id: "s2", title: "跑测试" }] },
      context(holder),
    );
    assert.notEqual(resent.isError, true, resent.content);
    assert.equal(
      holder.steps[0]?.doneWhen,
      "config.ts 中 AGENT_MAX_STEPS 默认值为 16",
    );

    /* complete_step 覆盖 doneWhen */
    const override = await registry.dispatch(
      "complete_step",
      {
        id: "s2",
        status: "running",
        doneWhen: " node --test 退出码为 0 ",
      },
      context(holder),
    );
    assert.notEqual(override.isError, true, override.content);
    assert.equal(holder.steps[1]?.doneWhen, "node --test 退出码为 0");

    /* 空串清空 doneWhen */
    const cleared = await registry.dispatch(
      "complete_step",
      { id: "s2", status: "running", doneWhen: "" },
      context(holder),
    );
    assert.notEqual(cleared.isError, true, cleared.content);
    assert.equal(holder.steps[1]?.doneWhen, undefined);

    /* 超过 240 字符被 zod 拒绝 */
    const tooLong = await registry.dispatch(
      "plan_set",
      {
        steps: [{ id: "s3", title: "太长", doneWhen: "x".repeat(241) }],
      },
      context(holder),
    );
    assert.equal(tooLong.isError, true);
  });
});

describe("kernel 步骤完成条件（STEP-2）", () => {
  let root: string;
  let workspace: string;
  let store: AgentStore;
  let bus: EventBus;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-donewhen-"));
    workspace = path.join(root, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    await fs.writeFile(path.join(workspace, "note.txt"), "hello-donewhen", "utf8");
    store = new AgentStore(path.join(root, "agent.db"));
    bus = new EventBus();
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernelWith(
    model: ModelClient,
    options: {
      requireStepDoneWhen?: boolean;
      requireStepEvidence?: boolean;
      verifier?: ModelClient;
    } = {},
  ): AgentKernel {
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
      maxSteps: 10,
      maxContextMessages: 40,
      ...(options.requireStepDoneWhen
        ? { requireStepDoneWhen: true }
        : {}),
      ...(options.requireStepEvidence
        ? { requireStepEvidence: true }
        : {}),
      ...(options.verifier ? { verifier: { model: options.verifier } } : {}),
    });
  }

  function newSession(): string {
    return store.createSession({ model: "fake-model", workspace }).id;
  }

  async function waitTerminal(id: string): Promise<void> {
    await waitFor(() => {
      const status = store.getSession(id)?.status;
      return status === "idle" || status === "failed" || status === "cancelled"
        ? true
        : undefined;
    });
  }

  it("done 步骤有证据但缺 doneWhen → step_conditions 标缺、无验证器时 unverified", async () => {
    const model = scriptedModel([
      { toolCalls: [planCall("call_plan", [{ id: "s1", title: "读笔记" }])] },
      { toolCalls: [readCall("call_read", "note.txt")] },
      { toolCalls: [completeCall("call_done", { id: "s1", status: "done" })] },
      { content: "读完了。" },
    ]);
    const kernel = kernelWith(model);
    const id = newSession();
    await kernel.startRun(id, "读笔记", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitTerminal(id);

    assert.equal(store.getSession(id)?.status, "idle");
    const completed = store
      .listEvents(id)
      .find((event) => event.type === "run.completed");
    const verification = completed?.payload.verification as
      | { status?: string; reason?: string }
      | undefined;
    assert.equal(verification?.status, "unverified");
    assert.match(String(verification?.reason), /without doneWhen/);

    const deterministic = store
      .listEvents(id)
      .find(
        (event) =>
          event.type === "verification.completed" &&
          event.payload.source === "deterministic",
      );
    assert.deepEqual(deterministic?.payload.step_conditions, {
      totalDone: 1,
      withDoneWhen: 0,
      missing: [{ stepId: "s1", title: "读笔记" }],
    });
  });

  it("doneWhen 齐全（严格模式同时打开证据要求）→ deterministic 且 step_conditions 完整", async () => {
    const model = scriptedModel([
      {
        toolCalls: [
          planCall("call_plan", [
            {
              id: "s1",
              title: "读笔记",
              doneWhen: "note.txt 的内容被工具读取",
            },
          ]),
        ],
      },
      { toolCalls: [readCall("call_read", "note.txt")] },
      { toolCalls: [completeCall("call_done", { id: "s1", status: "done" })] },
      { content: "读完了。" },
    ]);
    const kernel = kernelWith(model, {
      requireStepDoneWhen: true,
      requireStepEvidence: true,
    });
    const id = newSession();
    await kernel.startRun(id, "读笔记", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitTerminal(id);

    assert.equal(store.getSession(id)?.status, "idle");
    const step = store.getPlan(id).steps[0];
    assert.equal(step?.doneWhen, "note.txt 的内容被工具读取");
    assert.equal(step?.status, "done");
    const completed = store
      .listEvents(id)
      .find((event) => event.type === "run.completed");
    const verification = completed?.payload.verification as
      | { status?: string }
      | undefined;
    assert.equal(verification?.status, "deterministic");

    const deterministic = store
      .listEvents(id)
      .filter(
        (event) =>
          event.type === "verification.completed" &&
          event.payload.source === "deterministic",
      )
      .pop();
    assert.deepEqual(deterministic?.payload.step_conditions, {
      totalDone: 1,
      withDoneWhen: 1,
      missing: [],
    });
  });

  it("严格模式（requireStepDoneWhen）下 done 缺 doneWhen → 核验失败并最终失败", async () => {
    const model = scriptedModel([
      {
        toolCalls: [
          planCall("call_plan", [{ id: "s1", title: "空口完成" }]),
        ],
      },
      { toolCalls: [readCall("call_read", "note.txt")] },
      { toolCalls: [completeCall("call_done", { id: "s1", status: "done" })] },
      { content: "完成了。" },
    ]);
    const kernel = kernelWith(model, { requireStepDoneWhen: true });
    const id = newSession();
    await kernel.startRun(id, "严格完成条件", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitTerminal(id);

    assert.equal(store.getSession(id)?.status, "failed");
    const failed = store
      .listEvents(id)
      .find((event) => event.type === "run.failed");
    const message = String(failed?.payload.message ?? "");
    assert.match(message, /completion verification failed/);
    assert.match(message, /without doneWhen acceptance condition/);
  });

  it("验证器证据集包含每步 doneWhen 与 step_conditions 摘要", async () => {
    const model = scriptedModel([
      {
        toolCalls: [
          planCall("call_plan", [
            {
              id: "s1",
              title: "读笔记",
              doneWhen: "note.txt 的内容被工具读取",
            },
          ]),
        ],
      },
      { toolCalls: [readCall("call_read", "note.txt")] },
      { toolCalls: [completeCall("call_done", { id: "s1", status: "done" })] },
      { content: "完成。" },
    ]);
    let seenEvidence: Record<string, unknown> | null = null;
    const verifier: ModelClient = {
      name: "verifier-model",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        const userMessage = request.messages.find((item) => item.role === "user");
        seenEvidence = JSON.parse(String(userMessage?.content ?? "{}")) as Record<
          string,
          unknown
        >;
        return {
          content: JSON.stringify({ passed: true, reason: "doneWhen met" }),
          toolCalls: [],
        };
      },
    };
    const kernel = kernelWith(model, { verifier });
    const id = newSession();
    await kernel.startRun(id, "读笔记并汇报", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitTerminal(id);

    assert.ok(seenEvidence);
    const plan = (seenEvidence as { plan?: Array<Record<string, unknown>> }).plan;
    assert.equal(plan?.[0]?.doneWhen, "note.txt 的内容被工具读取");
    assert.deepEqual(
      (seenEvidence as { step_conditions?: unknown }).step_conditions,
      { totalDone: 1, withDoneWhen: 1, missing: [] },
    );
  });
});
