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
  ModelResponse,
  PlanStep,
  ToolContext,
} from "../src/types.js";

async function waitFor<T>(
  fn: () => T | undefined,
  timeoutMs = 5000,
): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out waiting for condition");
}

describe("working state ledger", () => {
  let root: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-state-"));
    store = new AgentStore(path.join(root, "agent.db"));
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

  it("追加去重、next_steps 替换、文件按路径合并", () => {
    const id = session();
    const first = store.updateWorkingState(id, {
      goal: "实现登录",
      addDecisions: ["用现有 auth 模块", "不引入新依赖"],
      addFiles: ["src/auth.ts"],
      addCommands: ["npm test"],
      addDeadEnds: ["直接改数据库失败"],
      setNextSteps: ["补测试", "跑构建"],
    });
    assert.equal(first.goal, "实现登录");
    assert.deepEqual(first.decisions, ["用现有 auth 模块", "不引入新依赖"]);
    assert.equal(first.files[0]?.path, "src/auth.ts");

    const second = store.updateWorkingState(id, {
      addDecisions: ["用现有 auth 模块", "错误码统一"],
      addFiles: ["src/auth.ts", "src/login.ts"],
      setNextSteps: ["跑测试"],
    });
    assert.deepEqual(second.decisions, [
      "用现有 auth 模块",
      "不引入新依赖",
      "错误码统一",
    ]);
    assert.deepEqual(
      second.files.map((file) => file.path),
      ["src/auth.ts", "src/login.ts"],
    );
    assert.deepEqual(second.nextSteps, ["跑测试"]);
  });

  it("state_update 工具写入，并受 caps 限制", async () => {
    const id = session();
    const registry = new ToolRegistry();
    const holder: { steps: PlanStep[] } = { steps: [] };
    const ctx: ToolContext = {
      sessionId: id,
      workspaceRoot: path.join(root, "workspace"),
      signal: new AbortController().signal,
      updatePlan(steps) {
        holder.steps = steps;
      },
      getPlan() {
        return holder.steps;
      },
      getWorkingState: () => store.getWorkingState(id),
      updateWorkingState: (patch) => store.updateWorkingState(id, patch),
    };
    const result = await registry.dispatch(
      "state_update",
      {
        decisions: Array.from({ length: 5 }, (_, index) => "决策 " + String(index)),
        files: ["a.ts", "b.ts"],
        next_steps: ["下一步"],
      },
      ctx,
    );
    assert.notEqual(result.isError, true, result.content);
    const second = await registry.dispatch(
      "state_update",
      {
        decisions: Array.from({ length: 5 }, (_, index) => "决策二 " + String(index)),
      },
      ctx,
    );
    assert.notEqual(second.isError, true, second.content);
    const state = store.getWorkingState(id);
    assert.equal(state.decisions.length, 8, "存储层总上限 8 条");
    assert.equal(state.files.length, 2);
    assert.deepEqual(state.nextSteps, ["下一步"]);
  });

  it("内核把 working_state 注入 system，并自动登记写过的文件", async () => {
    const id = session();
    store.updateWorkingState(id, {
      addDecisions: ["先读再改"],
      setNextSteps: ["改 math.js"],
    });
    let sawState = false;
    let sawDecision = false;
    let sawFile = false;
    let calls = 0;
    const model: ModelClient = {
      name: "state-test",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        calls += 1;
        const system = request.messages
          .filter((message) => message.role === "system")
          .map((message) => String(message.content ?? ""))
          .join("\n");
        sawState = system.includes("<working_state>");
        sawDecision = system.includes("先读再改");
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              {
                id: "w1",
                name: "workspace_write",
                arguments: JSON.stringify({ path: "math.js", content: "x" }),
              },
            ],
          };
        }
        sawFile = system.includes("math.js");
        return { content: "done", toolCalls: [] };
      },
    };
    const kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "state-test",
      }),
      maxSteps: 5,
      maxContextMessages: 40,
    });
    await kernel.startRun(id, "改 math.js");
    await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    const approval = store.listApprovals(id).find((item) => item.status === "pending");
    assert.ok(approval);
    await kernel.resolveApproval(approval.id, "approved");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    assert.equal(sawState, true);
    assert.equal(sawDecision, true);
    assert.equal(sawFile, true, "写成功后文件应自动进入 working state");
  });

  it("checkpoint 快照携带 working state，恢复时以快照为准", () => {
    const id = session();
    store.updateWorkingState(id, {
      goal: "实现登录",
      addDecisions: ["用现有 auth 模块"],
      setNextSteps: ["补测试"],
    });
    store.saveRunCheckpoint({
      runId: "run-1",
      sessionId: id,
      status: "failed",
      goal: "实现登录",
      planSteps: [],
      workingState: JSON.stringify(store.getWorkingState(id)),
      lastError: null,
      toolCounts: {},
      mutations: [],
      steps: 1,
    });
    const checkpoint = store.getRunCheckpoint("run-1");
    assert.ok(checkpoint, "checkpoint 必须存在");
    const snapshot = JSON.parse(
      String(checkpoint.workingState ?? "{}"),
    ) as { goal?: string; decisions?: string[] };
    assert.equal(snapshot.goal, "实现登录");
    assert.deepEqual(snapshot.decisions, ["用现有 auth 模块"]);
  });

  it("working_state 块包含计划进度", async () => {
    const id = session();
    store.savePlan(id, [
      { id: "a", title: "读代码", status: "done" },
      { id: "b", title: "改代码", status: "pending" },
    ]);
    let sawPlan = false;
    const model: ModelClient = {
      name: "plan-line",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        const system = request.messages
          .filter((message) => message.role === "system")
          .map((message) => String(message.content ?? ""))
          .join("\n");
        sawPlan = system.includes("plan: 1/2 done");
        return { content: "done", toolCalls: [] };
      },
    };
    const kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "plan-line",
      }),
      maxSteps: 3,
      maxContextMessages: 20,
    });
    await kernel.startRun(id, "做计划里的工作");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    assert.equal(sawPlan, true);
  });

  it("删除会话级联删除 working state", () => {
    const id = session();
    store.updateWorkingState(id, { goal: "x", addDecisions: ["y"] });
    store.deleteSession(id);
    assert.equal(store.getWorkingState(id).goal, "");
    assert.deepEqual(store.getWorkingState(id).decisions, []);
  });
});
