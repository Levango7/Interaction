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
import type { ModelClient, ModelResponse } from "../src/types.js";
import {
  DEFAULT_HOOK_TIMEOUT_MS,
  MAX_HOOK_TIMEOUT_MS,
  hookMatches,
  parseHooks,
  runHook,
  type HookConfig,
} from "../src/hooks.js";

/** 组装一条跨平台的 node 命令（脚本里只用单引号，避免 shell 转义歧义）。 */
function nodeCommand(script: string): string {
  return JSON.stringify(process.execPath) + " -e " + JSON.stringify(script);
}

describe("hooks 配置解析（AGENT_HOOKS）", () => {
  it("空值返回空数组；合法配置归一默认值", () => {
    assert.deepEqual(parseHooks(undefined), []);
    assert.deepEqual(parseHooks("   "), []);
    const parsed = parseHooks(
      JSON.stringify([
        { event: "tool.before", match: "shell_run", command: " node guard.mjs " },
        { event: "run.completed", command: "notify", timeoutMs: 8000 },
        { event: "tool.after", match: "*", command: "audit", timeoutMs: 999999 },
      ]),
    );
    assert.equal(parsed.length, 3);
    assert.equal(parsed[0]?.event, "tool.before");
    assert.equal(parsed[0]?.match, "shell_run");
    assert.equal(parsed[0]?.command, "node guard.mjs");
    assert.equal(parsed[0]?.timeoutMs, DEFAULT_HOOK_TIMEOUT_MS);
    assert.equal(parsed[1]?.timeoutMs, 8000);
    assert.equal(parsed[1]?.match, undefined);
    assert.equal(parsed[2]?.timeoutMs, MAX_HOOK_TIMEOUT_MS, "超上限夹回 MAX");
  });

  it("非法配置启动即报错（JSON / 数组 / event / command / match / timeoutMs）", () => {
    assert.throws(() => parseHooks("{not json"), /valid JSON/);
    assert.throws(() => parseHooks(JSON.stringify({})), /JSON array/);
    assert.throws(
      () => parseHooks(JSON.stringify(["x"])),
      /must be an object/,
    );
    assert.throws(
      () => parseHooks(JSON.stringify([{ event: "bogus", command: "x" }])),
      /event must be one of/,
    );
    assert.throws(
      () => parseHooks(JSON.stringify([{ event: "run.completed", command: " " }])),
      /command is required/,
    );
    assert.throws(
      () =>
        parseHooks(
          JSON.stringify([{ event: "tool.before", command: "x", match: 3 }]),
        ),
      /match must be a string/,
    );
    assert.throws(
      () =>
        parseHooks(
          JSON.stringify([{ event: "run.completed", command: "x", match: "a" }]),
        ),
      /match is only allowed/,
    );
    assert.throws(
      () =>
        parseHooks(
          JSON.stringify([{ event: "run.completed", command: "x", timeoutMs: 0 }]),
        ),
      /timeoutMs must be a positive number/,
    );
  });
});

describe("hooks 匹配与执行", () => {
  it("hookMatches：事件 + 工具名（* 或精确）", () => {
    const anyTool = { event: "tool.before", command: "x", timeoutMs: 1000 } as const;
    const shellOnly = { ...anyTool, match: "shell_run" };
    const wildcard = { event: "tool.after", command: "x", timeoutMs: 1000, match: "*" } as const;
    const runDone = { event: "run.completed", command: "x", timeoutMs: 1000 } as const;
    assert.equal(hookMatches(anyTool, "tool.before", "workspace_write"), true);
    assert.equal(hookMatches(shellOnly, "tool.before", "shell_run"), true);
    assert.equal(hookMatches(shellOnly, "tool.before", "workspace_write"), false);
    assert.equal(hookMatches(wildcard, "tool.after", "anything"), true);
    assert.equal(hookMatches(runDone, "run.completed"), true);
    assert.equal(hookMatches(runDone, "tool.before", "x"), false);
  });

  it("runHook：exit 0 → ok，stdin JSON 与 PRISM_HOOK_EVENT 都送达", async () => {
    const hook = parseHooks(
      JSON.stringify([
        {
          event: "tool.before",
          command: nodeCommand(
            "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>process.stdout.write(d+'|'+process.env.PRISM_HOOK_EVENT))",
          ),
          timeoutMs: 8000,
        },
      ]),
    )[0]!;
    const result = await runHook(hook, { event: "tool.before", tool: "shell_run", args: { cmd: "ls" } });
    assert.equal(result.ok, true);
    assert.equal(result.exitCode, 0);
    assert.equal(result.timedOut, false);
    assert.ok(result.stdout.includes('"tool":"shell_run"'), "payload 应经 stdin 送达");
    assert.ok(result.stdout.endsWith("|tool.before"), "PRISM_HOOK_EVENT 应可见");
  });

  it("runHook：非 0 退出 → ok=false，exitCode 与 stderr 保留", async () => {
    const hook = parseHooks(
      JSON.stringify([
        {
          event: "tool.before",
          command: nodeCommand("process.stderr.write('denied by policy');process.exit(3)"),
          timeoutMs: 8000,
        },
      ]),
    )[0]!;
    const result = await runHook(hook, { event: "tool.before" });
    assert.equal(result.ok, false);
    assert.equal(result.exitCode, 3);
    assert.match(result.stderr, /denied by policy/);
  });

  it("runHook：超时 → timedOut 且 ok=false", async () => {
    const hook = parseHooks(
      JSON.stringify([
        {
          event: "tool.before",
          command: nodeCommand("setTimeout(()=>process.exit(0), 3000)"),
          timeoutMs: 150,
        },
      ]),
    )[0]!;
    const result = await runHook(hook, { event: "tool.before" });
    assert.equal(result.ok, false);
    assert.equal(result.timedOut, true);
  });
});

describe("kernel 生命周期钩子（tool.before 拦截器 + 事件通知）", () => {
  let root: string;
  let store: AgentStore;
  let bus: EventBus;
  let workspace: string;

  async function waitFor<T>(
    fn: () => T | undefined,
    timeoutMs = 8000,
  ): Promise<T> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const value = fn();
      if (value !== undefined) return value;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("timed out waiting for condition");
  }

  async function readWhenReady(file: string, timeoutMs = 8000): Promise<string> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      try {
        return await fs.readFile(file, "utf8");
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    throw new Error("hook output not written: " + file);
  }

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-hooks-"));
    workspace = path.join(root, "workspace");
    await fs.mkdir(workspace, { recursive: true });
    await fs.writeFile(path.join(workspace, "note.txt"), "hello-hook", "utf8");
    store = new AgentStore(path.join(root, "agent.db"));
    bus = new EventBus();
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
    delete process.env.PRISM_HOOK_TEST_OUT;
  });

  function kernelWith(
    hooks: HookConfig[],
    model: ModelClient,
    audit?: (type: string, payload: Record<string, unknown>) => void,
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
      maxSteps: 8,
      maxContextMessages: 40,
      hooks,
      ...(audit ? { audit } : {}),
    });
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

  function hookPayloadCommand(): string {
    return nodeCommand(
      "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>require('fs').writeFileSync(process.env.PRISM_HOOK_TEST_OUT+'-'+process.env.PRISM_HOOK_EVENT+'.json',d))",
    );
  }

  it("tool.before hook 非 0 退出 → 拒绝该次工具调用（hook_denied），不执行工具且落 audit", async () => {
    const audits: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const hooks = parseHooks(
      JSON.stringify([
        {
          event: "tool.before",
          match: "workspace_read",
          command: nodeCommand("process.stderr.write('blocked by hook');process.exit(1)"),
          timeoutMs: 8000,
        },
      ]),
    );
    const model = scriptedModel([
      {
        toolCalls: [
          {
            id: "call_1",
            name: "workspace_read",
            arguments: JSON.stringify({ path: "note.txt" }),
          },
        ],
      },
      { content: "done" },
    ]);
    const kernel = kernelWith(hooks, model, (type, payload) =>
      audits.push({ type, payload }),
    );
    const id = store.createSession({ model: "fake-model", workspace }).id;
    await kernel.startRun(id, "read the note", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    const toolMessages = store.listMessages(id).filter((m) => m.role === "tool");
    assert.equal(toolMessages.length, 1);
    const text = String(toolMessages[0]?.content ?? "");
    assert.ok(text.includes("hook_denied"));
    assert.ok(text.includes("blocked by hook"), "stderr 首行作为拒绝原因");
    assert.equal(text.includes("hello-hook"), false, "被 hook 拒绝的工具不得真的执行");
    assert.equal(audits.some((a) => a.type === "hook.tool_denied"), true);
  });

  it("tool.before hook 退出 0 → 工具照常执行", async () => {
    const hooks = parseHooks(
      JSON.stringify([
        {
          event: "tool.before",
          match: "*",
          command: nodeCommand("process.exit(0)"),
          timeoutMs: 8000,
        },
      ]),
    );
    const model = scriptedModel([
      {
        toolCalls: [
          {
            id: "call_1",
            name: "workspace_read",
            arguments: JSON.stringify({ path: "note.txt" }),
          },
        ],
      },
      { content: "done" },
    ]);
    const kernel = kernelWith(hooks, model);
    const id = store.createSession({ model: "fake-model", workspace }).id;
    await kernel.startRun(id, "read the note", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    const toolMessages = store.listMessages(id).filter((m) => m.role === "tool");
    assert.equal(toolMessages.length, 1);
    assert.ok(String(toolMessages[0]?.content ?? "").includes("hello-hook"));
  });

  it("tool.after 与 run.completed 通知收到事件载荷", async () => {
    process.env.PRISM_HOOK_TEST_OUT = path.join(root, "hook");
    const hooks = parseHooks(
      JSON.stringify([
        { event: "tool.after", command: hookPayloadCommand(), timeoutMs: 8000 },
        { event: "run.completed", command: hookPayloadCommand(), timeoutMs: 8000 },
      ]),
    );
    const model = scriptedModel([
      {
        toolCalls: [
          {
            id: "call_1",
            name: "workspace_read",
            arguments: JSON.stringify({ path: "note.txt" }),
          },
        ],
      },
      { content: "done" },
    ]);
    const kernel = kernelWith(hooks, model);
    const id = store.createSession({ model: "fake-model", workspace }).id;
    await kernel.startRun(id, "read the note", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );

    const afterText = await readWhenReady(path.join(root, "hook-tool.after.json"));
    const doneText = await readWhenReady(
      path.join(root, "hook-run.completed.json"),
    );
    const afterPayload = JSON.parse(afterText) as Record<string, unknown>;
    const donePayload = JSON.parse(doneText) as Record<string, unknown>;
    assert.equal(afterPayload.event, "tool.after");
    assert.equal(afterPayload.tool, "workspace_read");
    assert.equal(afterPayload.isError, false);
    assert.equal(donePayload.event, "run.completed");
    assert.equal(donePayload.sessionId, id);
  });

  it("run.failed 通知在 run 失败时触发", async () => {
    process.env.PRISM_HOOK_TEST_OUT = path.join(root, "hook");
    const hooks = parseHooks(
      JSON.stringify([
        { event: "run.failed", command: hookPayloadCommand(), timeoutMs: 8000 },
      ]),
    );
    const failing: ModelClient = {
      name: "fake-model",
      isDemo: true,
      async complete(): Promise<ModelResponse> {
        throw new Error("boom-provider");
      },
    };
    const kernel = kernelWith(hooks, failing);
    const id = store.createSession({ model: "fake-model", workspace }).id;
    await kernel.startRun(id, "fail me", {
      permissionMode: "acceptEdits",
      mode: "code",
    });
    await waitFor(() =>
      store.getSession(id)?.status === "failed" ? true : undefined,
    );

    const text = await readWhenReady(path.join(root, "hook-run.failed.json"));
    const payload = JSON.parse(text) as Record<string, unknown>;
    assert.equal(payload.event, "run.failed");
    assert.ok(String(payload.message ?? "").includes("boom-provider"));
  });
});
