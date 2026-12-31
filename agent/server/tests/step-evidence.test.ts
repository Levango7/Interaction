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
  PlanStepEvidence,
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
  return {
    id,
    name: "plan_set",
    arguments: JSON.stringify({ steps }),
  };
}

function completeCall(
  id: string,
  args: Record<string, unknown>,
): { id: string; name: string; arguments: string } {
  return {
    id,
    name: "complete_step",
    arguments: JSON.stringify(args),
  };
}

function readCall(id: string, filePath: string): {
  id: string;
  name: string;
  arguments: string;
} {
  return {
    id,
    name: "workspace_read",
    arguments: JSON.stringify({ path: filePath }),
  };
}

describe("complete_step / plan_set evidence 校验", () => {
  const evidenceTable: Record<string, PlanStepEvidence> = {
    "call-ok": {
      toolCallId: "call-ok",
      tool: "workspace_read",
      detail: "notes/a.md",
    },
  };

  function context(
    holder: { steps: PlanStep[] },
    withLookup = true,
  ): ToolContext {
    return {
      sessionId: "s1",
      workspaceRoot: path.join(os.tmpdir(), "prism-step-evidence-tool"),
      signal: new AbortController().signal,
      updatePlan(steps) {
        holder.steps = steps;
      },
      getPlan() {
        return holder.steps.map((step) => ({ ...step }));
      },
      ...(withLookup
        ? {
            lookupToolEvidence: (toolCallId: string) =>
              evidenceTable[toolCallId] ?? null,
          }
        : {}),
    };
  }

  it("显式 evidence 校验通过后绑定；未知 id / 缺少校验钩子拒绝且不改计划", async () => {
    const registry = new ToolRegistry();
    const holder = { steps: [] as PlanStep[] };
    await registry.dispatch(
      "plan_set",
      { steps: [{ id: "s1", title: "看文件" }] },
      context(holder),
    );

    const ok = await registry.dispatch(
      "complete_step",
      { id: "s1", status: "done", evidence: ["call-ok", "call-ok"] },
      context(holder),
    );
    assert.notEqual(ok.isError, true, "合法证据应通过: " + ok.content);
    assert.deepEqual(holder.steps[0]?.evidence, [evidenceTable["call-ok"]]);
    assert.equal(holder.steps[0]?.evidenceMissing, undefined);

    const reset = await registry.dispatch(
      "complete_step",
      { id: "s1", status: "running" },
      context(holder),
    );
    assert.notEqual(reset.isError, true);
    assert.equal(holder.steps[0]?.evidence, undefined, "离开 done 清掉旧证据");

    const bad = await registry.dispatch(
      "complete_step",
      { id: "s1", status: "done", evidence: ["call-bad"] },
      context(holder),
    );
    assert.equal(bad.isError, true);
    assert.match(bad.content, /unknown or unsuccessful evidence tool call: call-bad/);
    assert.equal(holder.steps[0]?.status, "running", "被拒的调用不更新计划");

    const noLookup = await registry.dispatch(
      "complete_step",
      { id: "s1", status: "done", evidence: ["call-ok"] },
      context(holder, false),
    );
    assert.equal(noLookup.isError, true);
    assert.match(noLookup.content, /evidence verification is not available/);

    const viaPlanSet = await registry.dispatch(
      "plan_set",
      {
        steps: [
          {
            id: "s1",
            title: "看文件",
            status: "done",
            evidence: ["call-ok"],
          },
        ],
      },
      context(holder),
    );
    assert.notEqual(viaPlanSet.isError, true, viaPlanSet.content);
    assert.deepEqual(holder.steps[0]?.evidence, [evidenceTable["call-ok"]]);
  });
});

describe("kernel 步骤证据绑定（STEP-1）", () => {
  let root: string;
  let workspace: string;
  let store: AgentStore;
  let bus: EventBus;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-step-evidence-"));
    workspace = path.join(root, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    await fs.writeFile(path.join(workspace, "note.txt"), "hello-step", "utf8");
    store = new AgentStore(path.join(root, "agent.db"));
    bus = new EventBus();
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernelWith(
    model: ModelClient,
    options: { requireStepEvidence?: boolean; verifier?: ModelClient } = {},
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
      ...(options.requireStepEvidence
        ? { requireStepEvidence: true }
        : {}),
      ...(options.verifier
        ? { verifier: { model: options.verifier } }
        : {}),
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

  it("工具成功后 complete_step(done) 未给 evidence → 自动绑定该成功调用（严格模式也通过）", async () => {
    const model = scriptedModel([
      {
        toolCalls: [
          planCall("call_plan", [
            {
              id: "s1",
              title: "读取笔记",
              doneWhen: "note.txt 的内容被工具读取",
            },
          ]),
        ],
      },
      { toolCalls: [readCall("call_read", "note.txt")] },
      { toolCalls: [completeCall("call_done", { id: "s1", status: "done" })] },
      { content: "笔记内容是 hello-step。" },
    ]);
    const kernel = kernelWith(model, { requireStepEvidence: true });
    const id = newSession();
    await kernel.startRun(id, "读一下笔记", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitTerminal(id);

    assert.equal(store.getSession(id)?.status, "idle");
    const step = store.getPlan(id).steps[0];
    assert.ok(step);
    assert.equal(step.status, "done");
    assert.deepEqual(step.evidence, [
      { toolCallId: "call_read", tool: "workspace_read", detail: "note.txt" },
    ]);
    assert.equal(step.evidenceMissing, undefined);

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
      );
    const last = deterministic[deterministic.length - 1]?.payload as
      | {
          step_evidence?: {
            totalDone: number;
            withEvidence: number;
            missing: unknown[];
          };
        }
      | undefined;
    assert.deepEqual(last?.step_evidence, {
      totalDone: 1,
      withEvidence: 1,
      missing: [],
    });
  });

  it("显式 evidence 引用成功调用通过；引用失败调用被拒且步骤保持未完成", async () => {
    const model = scriptedModel([
      { toolCalls: [planCall("call_plan", [{ id: "s1", title: "读缺失文件" }])] },
      { toolCalls: [readCall("call_err", "missing.txt")] },
      {
        toolCalls: [
          completeCall("call_done", {
            id: "s1",
            status: "done",
            evidence: ["call_err"],
          }),
        ],
      },
      { content: "文件不存在，无法完成。" },
    ]);
    const kernel = kernelWith(model);
    const id = newSession();
    await kernel.startRun(id, "读一下 note", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitTerminal(id);

    assert.equal(store.getSession(id)?.status, "idle");
    const toolMessages = store
      .listMessages(id)
      .filter((message) => message.role === "tool")
      .map((message) => String(message.content));
    assert.equal(
      toolMessages.some((text) =>
        text.includes("unknown or unsuccessful evidence tool call: call_err"),
      ),
      true,
      "失败的工具调用不能当证据",
    );
    const step = store.getPlan(id).steps[0];
    assert.equal(step?.status, "pending", "被拒的 complete_step 不应标 done");
  });

  it("显式 evidence 引用成功调用时被绑定（来自本 run 的工具证据）", async () => {
    const model = scriptedModel([
      { toolCalls: [planCall("call_plan", [{ id: "s1", title: "读取笔记" }])] },
      { toolCalls: [readCall("call_read", "note.txt")] },
      {
        toolCalls: [
          completeCall("call_done", {
            id: "s1",
            status: "done",
            evidence: ["call_read"],
          }),
        ],
      },
      { content: "完成。" },
    ]);
    const kernel = kernelWith(model);
    const id = newSession();
    await kernel.startRun(id, "读一下笔记", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitTerminal(id);

    const step = store.getPlan(id).steps[0];
    assert.equal(step?.status, "done");
    assert.deepEqual(step?.evidence, [
      { toolCallId: "call_read", tool: "workspace_read", detail: "note.txt" },
    ]);
  });

  it("无任何成功工具调用就标 done → evidenceMissing 且无验证器时状态诚实标 unverified", async () => {
    const model = scriptedModel([
      {
        toolCalls: [
          planCall("call_plan", [
            { id: "s1", title: "只凭口头完成", status: "done" },
          ]),
        ],
      },
      { content: "完成了。" },
    ]);
    const kernel = kernelWith(model);
    const id = newSession();
    await kernel.startRun(id, "口头完成", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitTerminal(id);

    assert.equal(store.getSession(id)?.status, "idle");
    const step = store.getPlan(id).steps[0];
    assert.equal(step?.status, "done");
    assert.equal(step?.evidenceMissing, true);
    assert.equal(step?.evidence, undefined);

    const completed = store
      .listEvents(id)
      .find((event) => event.type === "run.completed");
    const verification = completed?.payload.verification as
      | { status?: string; reason?: string }
      | undefined;
    assert.equal(verification?.status, "unverified");
    assert.match(String(verification?.reason), /without tool evidence/);

    const deterministic = store
      .listEvents(id)
      .find(
        (event) =>
          event.type === "verification.completed" &&
          event.payload.source === "deterministic",
      );
    assert.deepEqual(deterministic?.payload.step_evidence, {
      totalDone: 1,
      withEvidence: 0,
      missing: [{ stepId: "s1", title: "只凭口头完成" }],
    });
  });

  it("严格模式（requireStepEvidence）下无证据的 done 让完成核验失败并最终失败", async () => {
    const model = scriptedModel([
      {
        toolCalls: [
          planCall("call_plan", [
            { id: "s1", title: "空口完成", status: "done" },
          ]),
        ],
      },
      { content: "完成了。" },
    ]);
    const kernel = kernelWith(model, { requireStepEvidence: true });
    const id = newSession();
    await kernel.startRun(id, "严格模式", {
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
    assert.match(message, /without tool evidence/);
    const failedGrades = store
      .listEvents(id)
      .filter(
        (event) =>
          event.type === "verification.completed" &&
          event.payload.source === "deterministic" &&
          event.payload.passed === false,
      );
    assert.equal(failedGrades.length >= 1, true);
  });

  it("验证器证据集包含每步 evidence 与 step_evidence 摘要", async () => {
    const model = scriptedModel([
      { toolCalls: [planCall("call_plan", [{ id: "s1", title: "读取笔记" }])] },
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
          content: JSON.stringify({ passed: true, reason: "evidenced" }),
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

    assert.equal(store.getSession(id)?.status, "idle");
    assert.ok(seenEvidence, "验证器应被调用");
    const plan = (seenEvidence as { plan?: Array<Record<string, unknown>> }).plan;
    assert.deepEqual(plan?.[0]?.evidence, [
      { toolCallId: "call_read", tool: "workspace_read", detail: "note.txt" },
    ]);
    assert.deepEqual(
      (seenEvidence as { step_evidence?: unknown }).step_evidence,
      { totalDone: 1, withEvidence: 1, missing: [] },
    );
    const completed = store
      .listEvents(id)
      .find((event) => event.type === "run.completed");
    const verification = completed?.payload.verification as
      | { status?: string }
      | undefined;
    assert.equal(verification?.status, "passed");
  });
});
