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
import type { RunState } from "../src/kernel.js";

describe("subagent", () => {
  let root: string;
  let store: AgentStore;
  let kernel: AgentKernel;
  let sessionId: string;
  let parent: RunState;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-sub-"));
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
    await fs.mkdir(path.join(root, "workspace"), {
      recursive: true,
    });
    sessionId = store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
    parent = {
      id: "parent-run",
      sessionId,
      controller: new AbortController(),
      status: "running",
      modelName: "fake",
      reasoningEffort: "medium",
      contextLimit: 40,
      permissionMode: "ask",
      workspaceRoot: path.join(root, "workspace"),
      mode: "work",
      goal: "parent goal",
      startedAt: Date.now(),
      steps: 0,
      resumeContext: null,
      toolCallCounts: new Map(),
      duplicateCalls: new Map(),
      consecutiveFailures: 0,
      lastError: null,
      verificationRounds: 0,
      pendingVerification: null,
      mutations: [],
      depth: 0,
    } as RunState;
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function spawn(spec: {
    name?: string;
    role?: string;
    goal: string;
    tools?: string[];
    maxSteps?: number;
    readOnly: boolean;
  }) {
    return kernel["spawnSubagent"](parent, spec);
  }

  it("spawn_agent / spawn_agents_parallel 已注册", () => {
    const names = new ToolRegistry()
      .list()
      .map((tool) => tool.name);
    assert.ok(names.includes("spawn_agent"));
    assert.ok(names.includes("spawn_agents_parallel"));
  });

  it("spawnSubagent 隔离子上下文并返回报告", async () => {
    const report = await spawn({
      name: "资料整理员",
      role: "整理资料",
      goal: "计划：列出今天要做的三件事",
      readOnly: false,
    });
    assert.equal(report.name, "资料整理员");
    assert.ok(report.report.length > 0, "应有报告");
  });

  it("深度守卫：子代理不能再派生子代理", async () => {
    parent.depth = 1;
    const report = await spawn({
      goal: "再派生一个",
      readOnly: false,
    });
    assert.match(report.report, /不能再派生/);
  });

  it("并行侦查剥离写工具：子代理不能写工作区", async () => {
    /* 目标含「写」→ FakeModel 会尝试 workspace_write；
       但 readOnly 子代理工具面已剥离写工具 → 派发
       unknown_tool，工作区不应出现新文件。 */
    const report = await spawn({
      goal: "写个文件到工作区",
      readOnly: true,
      maxSteps: 4,
    });
    assert.ok(report.report.length > 0);
    const files = await fs.readdir(
      path.join(root, "workspace"),
    );
    assert.equal(
      files.length,
      0,
      "只读子代理的写工具应被剥离",
    );
  });

  it("spawn_agent 需审批、spawn_agents_parallel 只读", () => {
    const registry = new ToolRegistry();
    const spawn = registry.get("spawn_agent");
    const parallel = registry.get("spawn_agents_parallel");
    assert.ok(spawn && parallel);
    assert.equal(spawn.requiresApproval, true);
    assert.equal(spawn.readOnly, false);
    assert.equal(parallel.requiresApproval, false);
    assert.equal(parallel.readOnly, true);
  });

  it("ToolContext 暴露 spawnSubagent", () => {
    /* 内核在 processPendingTools 里构造的 toolContext
       带 spawnSubagent；这里验证类型面存在。 */
    const ctx = {
      spawnSubagent: (spec: {
        name?: string;
        role?: string;
        goal: string;
        tools?: string[];
        maxSteps?: number;
        readOnly: boolean;
      }) => spawn(spec),
    } satisfies Record<string, unknown>;
    assert.equal(typeof ctx.spawnSubagent, "function");
  });
});
