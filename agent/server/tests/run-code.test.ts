import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ToolRegistry } from "../src/tool-registry.js";
import { runCodeTool } from "../src/run-code-tool.js";
import type { PlanStep, ToolContext, ToolResult } from "../src/types.js";

describe("run_code（PTC 沙盒）", () => {
  let root: string;
  let registry: ToolRegistry;
  let context: ToolContext;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-ptc-"));
    await fs.mkdir(path.join(root, "sub"), { recursive: true });
    await fs.writeFile(path.join(root, "a.txt"), "hello ptc\n", "utf8");
    await fs.writeFile(path.join(root, "b.txt"), "second file\n", "utf8");
    await fs.writeFile(path.join(root, "sub", "c.txt"), "nested\n", "utf8");
    registry = new ToolRegistry();
    registry.register(runCodeTool);
    const allowed = new Set([
      "workspace_read",
      "workspace_list",
      "workspace_grep",
      "tool_result_read",
    ]);
    const holder: { steps: PlanStep[] } = { steps: [] };
    const ctx: ToolContext = {
      sessionId: "s1",
      workspaceRoot: root,
      signal: new AbortController().signal,
      updatePlan(steps) {
        holder.steps = steps;
      },
      getPlan() {
        return holder.steps;
      },
      async callTool(name, args): Promise<ToolResult> {
        if (!allowed.has(name)) {
          return {
            isError: true,
            content: JSON.stringify({ error: "tool_not_allowed", tool: name }),
          };
        }
        return registry.dispatch(name, args, ctx);
      },
    };
    context = ctx;
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  async function run(code: string, timeoutMs?: number) {
    const result = await registry.dispatch(
      "run_code",
      { code, ...(timeoutMs ? { timeout_ms: timeoutMs } : {}) },
      context,
    );
    return {
      ...result,
      json: JSON.parse(result.content) as Record<string, unknown>,
    };
  }

  it("一次程序里读多个文件并过滤，只回结论", async () => {
    const result = await run(
      [
        'const a = await tools.read("a.txt");',
        'const b = await tools.read("b.txt");',
        "return { a: a.trim(), b: b.trim(), total: a.length + b.length };",
      ].join("\n"),
    );
    assert.notEqual(result.isError, true, result.content);
    assert.equal(result.json.ok, true);
    assert.deepEqual(result.json.result, {
      a: "hello ptc",
      b: "second file",
      total: 22,
    });
    assert.equal(result.json.child_calls, 2);
  });

  it("list 与 grep 在沙盒里可用", async () => {
    const result = await run(
      [
        'const entries = JSON.parse(await tools.list("."));',
        'const hits = await tools.grep("nested");',
        "console.log(entries.slice().sort().join(','));",
        "return { entries: entries.length, hits: hits.includes('nested') };",
      ].join("\n"),
    );
    assert.notEqual(result.isError, true, result.content);
    const value = result.json.result as Record<string, unknown>;
    assert.equal(value.entries, 4);
    assert.equal(value.hits, true);
    assert.match(String(result.json.output), /a\.txt/);
  });

  it("路径穿越被拒绝，不会逃出工作区", async () => {
    const result = await run('return await tools.read("../outside.txt");');
    assert.equal(result.isError, true);
    assert.match(result.content, /escapes the workspace|not allowed/);
  });

  it("死循环会被时间上限打断", async () => {
    const started = Date.now();
    const result = await run("while (true) {}", 200);
    assert.equal(result.isError, true);
    assert.match(result.content, /interrupted|timed out/);
    assert.ok(Date.now() - started < 5_000);
  });

  it("沙盒里没有写工具与 Node 能力", async () => {
    const result = await run(
      [
        "return {",
        '  write: typeof tools.write,',
        '  process: typeof process,',
        '  require: typeof require,',
        "};",
      ].join("\n"),
    );
    assert.notEqual(result.isError, true, result.content);
    assert.deepEqual(result.json.result, {
      write: "undefined",
      process: "undefined",
      require: "undefined",
    });
  });

  it("子调用不允许 run_code/写工具", async () => {
    const denied = await context.callTool?.("run_code", { code: "return 1" });
    assert.equal(denied?.isError, true);
    assert.match(String(denied?.content), /tool_not_allowed/);
    const write = await context.callTool?.("workspace_write", {
      path: "x.txt",
      content: "x",
    });
    assert.equal(write?.isError, true);
    assert.match(String(write?.content), /tool_not_allowed/);
  });

  it("超时返回后迟到的子调用不再触碰已释放的 QuickJS（无未捕获拒绝）", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const slowContext: ToolContext = {
        ...context,
        async callTool(): Promise<ToolResult> {
          await new Promise((resolve) => setTimeout(resolve, 800));
          return { content: JSON.stringify({ text: "late" }) };
        },
      };
      const started = Date.now();
      const result = await registry.dispatch(
        "run_code",
        { code: 'return await tools.read("a.txt");', timeout_ms: 100 },
        slowContext,
      );
      assert.equal(result.isError, true);
      assert.ok(Date.now() - started < 1_500);
      /* 让 800ms 才 resolve 的子调用回调跑完；修复前这里会触发 QuickJSUseAfterFree。 */
      await new Promise((resolve) => setTimeout(resolve, 600));
      assert.deepEqual(unhandled, []);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
