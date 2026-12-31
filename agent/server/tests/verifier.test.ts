import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel, parseVerifierVerdict } from "../src/kernel.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type {
  ModelClient,
  ModelRequest,
  ModelResponse,
} from "../src/types.js";

const VERIFIER_PRICING = {
  inputPerMillion: 2,
  outputPerMillion: 8,
  currency: "¥",
};

async function waitFor<T>(
  fn: () => T | undefined,
  timeoutMs = 5000,
): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for condition");
}

describe("独立验证器", () => {
  let root: string;
  let store: AgentStore;
  let bus: EventBus;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-verifier-"));
    store = new AgentStore(path.join(root, "agent.db"));
    bus = new EventBus();
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function kernelFor(
    model: ModelClient,
    verifier?: ModelClient,
    pricing?: typeof VERIFIER_PRICING,
  ): AgentKernel {
    return new AgentKernel({
      store,
      bus,
      tools: new ToolRegistry(),
      model,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: model.name,
      }),
      maxSteps: 8,
      maxContextMessages: 80,
      ...(verifier ? { verifier: { model: verifier } } : {}),
      ...(pricing ? { pricing } : {}),
    });
  }

  function session(): string {
    return store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
  }

  it("验证器判未完成时注入纠正，下一轮通过才收尾", async () => {
    const id = session();
    let generatorCalls = 0;
    let sawCorrection = "";
    const generator: ModelClient = {
      name: "generator",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        generatorCalls += 1;
        sawCorrection = request.messages
          .map((message) => String(message.content ?? ""))
          .join("\n");
        return {
          content: generatorCalls === 1 ? "done" : "done after correction",
          toolCalls: [],
        };
      },
    };
    let verifierCalls = 0;
    const verifier: ModelClient = {
      name: "verifier",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        verifierCalls += 1;
        return {
          content:
            verifierCalls === 1
              ? JSON.stringify({
                  passed: false,
                  reason: "answer lacks evidence",
                  missing: ["report.md"],
                })
              : JSON.stringify({ passed: true, reason: "evidence is enough" }),
          toolCalls: [],
        };
      },
    };

    await kernelFor(generator, verifier).startRun(id, "write the report");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    assert.equal(generatorCalls, 2);
    assert.equal(verifierCalls, 2);
    assert.match(sawCorrection, /<verification_failed>/);
    assert.match(sawCorrection, /missing: report\.md/);
    assert.equal(store.getLatestRunCheckpoint(id), null);

    const grades = store
      .listEvents(id)
      .filter((event) => event.type === "verification.completed")
      .map((event) => event.payload);
    assert.equal(grades.length, 4, "每轮确定性 + 模型各一条");
    assert.equal(
      grades.some(
        (payload) =>
          payload.source === "model" && payload.passed === false,
      ),
      true,
      "验证器的否定结论必须落事件",
    );
  });

  it("验证器不可用时不阻塞收尾，但落一条 checked:false 事件", async () => {
    const id = session();
    const generator: ModelClient = {
      name: "generator",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        return { content: "done", toolCalls: [] };
      },
    };
    const verifier: ModelClient = {
      name: "verifier",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        throw new Error("verifier offline");
      },
    };

    await kernelFor(generator, verifier).startRun(id, "answer");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    const modelGrades = store
      .listEvents(id)
      .filter((event) => event.type === "verification.completed")
      .map((event) => event.payload)
      .filter((payload) => payload.source === "model");
    assert.equal(modelGrades.length, 1);
    assert.equal(modelGrades[0]?.checked, false);
    assert.match(String(modelGrades[0]?.reason), /verifier unavailable/);

    const completed = store
      .listEvents(id)
      .find((event) => event.type === "run.completed");
    const verification = completed?.payload.verification as
      | { status?: string; source?: string }
      | undefined;
    assert.equal(
      verification?.status,
      "unverified",
      "验证器不可用时 run.completed 必须标注 unverified，而不是静默通过",
    );
  });

  it("验证器只拿最小证据集，不拿完整对话", async () => {
    const id = session();
    store.addMessage({
      sessionId: id,
      role: "user",
      content: "SECRET-TRANSCRIPT-MARKER earlier question",
    });
    const generator: ModelClient = {
      name: "generator",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        return { content: "the answer", toolCalls: [] };
      },
    };
    let seen: ModelRequest | undefined;
    const verifier: ModelClient = {
      name: "verifier",
      isDemo: true,
      async complete(request): Promise<ModelResponse> {
        seen = request;
        return {
          content: JSON.stringify({ passed: true, reason: "ok" }),
          toolCalls: [],
        };
      },
    };

    await kernelFor(generator, verifier).startRun(id, "answer the question");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    assert.ok(seen, "验证器必须被调用");
    assert.equal(seen.tools.length, 0, "验证器不持工具");
    assert.equal(seen.messages.length, 2, "只有 system + evidence");
    const evidence = seen.messages[1]?.content ?? "";
    assert.equal(evidence.includes("SECRET-TRANSCRIPT-MARKER"), false);
    assert.equal(evidence.includes("answer the question"), true);
    assert.equal(evidence.includes("the answer"), true);
    assert.equal(evidence.includes('"workspace_changes"'), true);
    assert.equal(
      evidence.includes("untrusted_data"),
      true,
      "执行模型的 final_answer 必须标 untrusted_data，不能当可信证据",
    );
  });

  it("验证器与执行模型同名：不调用同名验证器，完成状态记 unverified 而不是 passed", async () => {
    const id = session();
    let verifierCalls = 0;
    const generator: ModelClient = {
      name: "same-model",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        return { content: "done", toolCalls: [] };
      },
    };
    const verifier: ModelClient = {
      name: "same-model",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        verifierCalls += 1;
        return {
          content: JSON.stringify({ passed: true, reason: "looks done" }),
          toolCalls: [],
        };
      },
    };

    await kernelFor(generator, verifier).startRun(id, "写个报告");
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    assert.equal(verifierCalls, 0, "同名验证器不应被调用");
    const modelGrades = store
      .listEvents(id)
      .filter((event) => event.type === "verification.completed")
      .map((event) => event.payload)
      .filter((payload) => payload.source === "model");
    assert.equal(modelGrades.length, 1);
    assert.equal(modelGrades[0]?.checked, false);
    assert.equal(modelGrades[0]?.independent, false);
    assert.match(String(modelGrades[0]?.reason), /matches run model/);

    const completed = store
      .listEvents(id)
      .find((event) => event.type === "run.completed");
    const verification = completed?.payload.verification as
      | { status?: string; source?: string }
      | undefined;
    assert.equal(
      verification?.status,
      "unverified",
      "同名验证器不能把 run 标成 passed",
    );
  });

  it("验证器调用的 usage 落 usage_records 并计入本 run 成本预算", async () => {
    const id = session();
    const generator: ModelClient = {
      name: "generator",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        return { content: "done", toolCalls: [] };
      },
    };
    const verifier: ModelClient = {
      name: "verifier",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        return {
          content: JSON.stringify({ passed: true, reason: "ok" }),
          toolCalls: [],
          usage: { inputTokens: 321, outputTokens: 12 },
        };
      },
    };

    await kernelFor(generator, verifier, VERIFIER_PRICING).startRun(
      id,
      "do something",
    );
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    const agg = store.getUsageAggregate();
    assert.equal(agg.modelCalls, 1, "验证器调用应记入 usage_records");
    assert.equal(agg.inputTokens, 321);
    assert.equal(agg.outputTokens, 12);
    assert.equal(agg.totalTokens, 333);
    assert.equal(
      store.listEvents(id).filter((event) => event.type === "usage.updated").length,
      0,
      "验证器用量只入 usage_records，不单发 usage.updated（与子代理同口径）",
    );
    const sideEvents = store
      .listEvents(id)
      .filter((event) => event.type === "usage.side");
    assert.equal(sideEvents.length, 1, "验证器 side-call 应发 usage.side");
    const sideUsage = sideEvents[0]!.payload.usage as {
      source?: string;
      model?: string;
      cost?: { total?: number };
    };
    assert.equal(sideUsage.source, "verifier");
    assert.equal(sideUsage.model, "verifier");
    assert.ok(
      Math.abs((sideUsage.cost?.total ?? 0) - 0.000738) < 1e-9,
      "321×2/M + 12×8/M = 0.000738",
    );
  });

  it("确定性核验不过时短路，不调用验证器", async () => {
    const id = session();
    let generatorCalls = 0;
    const generator: ModelClient = {
      name: "generator",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        generatorCalls += 1;
        if (generatorCalls === 1) {
          return {
            content: "",
            toolCalls: [
              {
                id: "p1",
                name: "plan_set",
                arguments: JSON.stringify({
                  steps: [
                    { title: "写文件" },
                    { title: "收尾" },
                  ],
                }),
              },
              {
                id: "w1",
                name: "workspace_write",
                arguments: JSON.stringify({ path: "x.txt", content: "x" }),
              },
            ],
          };
        }
        return { content: "done", toolCalls: [] };
      },
    };
    let verifierCalls = 0;
    const verifier: ModelClient = {
      name: "verifier",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        verifierCalls += 1;
        return {
          content: JSON.stringify({ passed: true, reason: "ok" }),
          toolCalls: [],
        };
      },
    };

    const kernel = kernelFor(generator, verifier);
    await kernel.startRun(id, "write and finish");
    const approval = await waitFor(() =>
      store.listApprovals(id).find((item) => item.status === "pending"),
    );
    await kernel.resolveApproval(approval.id, "approved");
    await waitFor(() =>
      store.getSession(id)?.status === "failed" ? true : undefined,
    );

    assert.equal(verifierCalls, 0, "计划未闭环时不应进入语义验证");
  });
});

describe("parseVerifierVerdict", () => {
  it("接受裸 JSON 与围栏 JSON", () => {
    assert.deepEqual(parseVerifierVerdict('{"passed":true}'), {
      passed: true,
    });
    assert.deepEqual(
      parseVerifierVerdict('```json\n{"passed":false,"reason":"no"}\n```'),
      { passed: false, reason: "no" },
    );
  });

  it("形状不对一律返回 null", () => {
    assert.equal(parseVerifierVerdict(""), null);
    assert.equal(parseVerifierVerdict("it is done"), null);
    assert.equal(parseVerifierVerdict('{"passed":"yes"}'), null);
  });
});
