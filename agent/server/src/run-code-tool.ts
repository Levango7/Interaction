import { getQuickJS } from "quickjs-emscripten";
import type { QuickJSHandle } from "quickjs-emscripten";
import { z } from "zod";
import type { ToolContext, ToolDefinition } from "./types.js";

const runCodeSchema = z.object({
  code: z.string().min(1).max(20_000),
  timeout_ms: z.number().int().min(100).max(30_000).optional(),
});

const MAX_CHILD_CALLS = 24;
const MAX_OUTPUT_CHARS = 8_000;
const MAX_LOG_LINES = 200;
const MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;
const STACK_SIZE_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 5_000;

let quickjsModule:
  | Promise<Awaited<ReturnType<typeof getQuickJS>>>
  | null = null;

function loadQuickJS(): Promise<Awaited<ReturnType<typeof getQuickJS>>> {
  quickjsModule ??= getQuickJS();
  return quickjsModule;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * PTC 第一刀：在 QuickJS WASM 沙盒里用 JavaScript 编排只读工具。
 *
 * 模型不再需要「读一个文件 → 回模型 → 再 grep → 回模型」地往返；它可以写一段
 * 小程序，在沙盒内并发 read/list/grep、过滤大输出，只把精简结论带回上下文。
 *
 * 安全边界：
 * - QuickJS WASM 沙盒没有 Node/网络/文件系统；只能看到注入的 tools 对象。
 * - tools 只映射 workspace_read / workspace_list / workspace_grep / tool_result_read，
 *   复用内核同一套路径包含与敏感文件策略。
 * - 子调用次数、CPU 时间、内存、栈、输出长度都有硬上限。
 */
export const runCodeTool: ToolDefinition = {
  name: "run_code",
  description:
    "Run a short JavaScript program in a read-only sandbox to orchestrate workspace tools in one turn. " +
    "Available: console.log(...), and async tools.read(path), tools.list(path), tools.grep(pattern, glob?). " +
    "Return a JSON-serializable value for a compact result; console output is also returned. " +
    "No writes, no shell, no network. Prefer this over many separate read/grep calls.",
  parameters: {
    type: "object",
    properties: {
      code: {
        type: "string",
        description:
          "JavaScript body of an async function. Use `return` for the result. Example: const fs = await tools.list('.'); return fs;",
      },
      timeout_ms: {
        type: "number",
        description: "Wall-clock budget in ms (100-30000, default 5000)",
      },
    },
    required: ["code"],
    additionalProperties: false,
  },
  requiresApproval: false,
  readOnly: true,
  parse(input) {
    return runCodeSchema.parse(input);
  },
  async invoke(input, ctx) {
    const request = runCodeSchema.parse(input);
    return runSandbox(request.code, request.timeout_ms ?? DEFAULT_TIMEOUT_MS, ctx);
  },
};

async function runSandbox(
  source: string,
  timeoutMs: number,
  ctx: ToolContext,
): Promise<{ content: string; isError?: boolean }> {
  if (!ctx.callTool) {
    return {
      isError: true,
      content: JSON.stringify({
        ok: false,
        error: "programmatic tool calls are not available in this runtime",
      }),
    };
  }
  const QuickJS = await loadQuickJS();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(MEMORY_LIMIT_BYTES);
  runtime.setMaxStackSize(STACK_SIZE_BYTES);
  const deadline = Date.now() + timeoutMs;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const vm = runtime.newContext();

  const output: string[] = [];
  let childCalls = 0;
  const deferredHandles: Array<{ dispose(): void }> = [];
  let evaluatedHandle: QuickJSHandle | undefined;
  let disposed = false;
  let timeoutHandle: NodeJS.Timeout | undefined;

  const safeDump = (handle: Parameters<typeof vm.dump>[0]): unknown => {
    try {
      return vm.dump(handle);
    } catch {
      return "[unserializable]";
    }
  };

  const childCall = async (
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> => {
    childCalls += 1;
    if (childCalls > MAX_CHILD_CALLS) {
      throw new Error("run_code child call limit exceeded");
    }
    const result = await ctx.callTool!(name, args);
    if (result.isError) {
      throw new Error(result.content.slice(0, 500));
    }
    return result.content;
  };

  const asyncString = (promise: Promise<string>) => {
    const deferred = vm.newPromise();
    deferredHandles.push(deferred);
    promise.then(
      (value) => {
        /* 超时返回后 runtime/vm 已释放；迟到的子调用结果不能再碰 QuickJS 句柄。 */
        if (disposed) return;
        const handle = vm.newString(value);
        deferred.resolve(handle);
        handle.dispose();
        vm.runtime.executePendingJobs();
      },
      (error) => {
        if (disposed) return;
        const handle = vm.newString(
          JSON.stringify({ error: errorMessage(error) }),
        );
        deferred.reject(handle);
        handle.dispose();
        vm.runtime.executePendingJobs();
      },
    );
    return deferred.handle;
  };

  try {
    const consoleHandle = vm.newObject();
    const logHandle = vm.newFunction("log", (...args) => {
      if (output.length >= MAX_LOG_LINES) return;
      output.push(args.map((arg) => String(safeDump(arg))).join(" "));
    });
    vm.setProp(consoleHandle, "log", logHandle);
    logHandle.dispose();
    vm.setProp(vm.global, "console", consoleHandle);
    consoleHandle.dispose();

    const toolsHandle = vm.newObject();

    const readHandle = vm.newFunction("read", (...handles) => {
      const relativePath = vm.getString(handles[0]!);
      const offset =
        handles[1] !== undefined ? vm.getNumber(handles[1]) : undefined;
      const length =
        handles[2] !== undefined ? vm.getNumber(handles[2]) : undefined;
      const args: Record<string, unknown> = { path: relativePath };
      if (offset !== undefined) args.offset = offset;
      if (length !== undefined) args.length = length;
      return asyncString(
        childCall("workspace_read", args).then((raw) => {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          return typeof parsed.text === "string" ? parsed.text : raw;
        }),
      );
    });
    vm.setProp(toolsHandle, "read", readHandle);
    readHandle.dispose();

    const listHandle = vm.newFunction("list", (...handles) => {
      const relativePath =
        handles[0] !== undefined ? vm.getString(handles[0]) : ".";
      return asyncString(
        childCall("workspace_list", { path: relativePath }).then((raw) => {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          return JSON.stringify(parsed.entries ?? parsed);
        }),
      );
    });
    vm.setProp(toolsHandle, "list", listHandle);
    listHandle.dispose();

    const grepHandle = vm.newFunction("grep", (...handles) => {
      const pattern = vm.getString(handles[0]!);
      const glob =
        handles[1] !== undefined ? vm.getString(handles[1]) : undefined;
      const args: Record<string, unknown> = { pattern };
      if (glob) args.glob = glob;
      return asyncString(childCall("workspace_grep", args));
    });
    vm.setProp(toolsHandle, "grep", grepHandle);
    grepHandle.dispose();

    vm.setProp(vm.global, "tools", toolsHandle);
    toolsHandle.dispose();

    const wrapped = ["(async () => {", source, "})()"].join("\n");
    const evaluation = vm.evalCode(wrapped, "run_code.js");
    if (evaluation.error) {
      const message = JSON.stringify(vm.dump(evaluation.error));
      evaluation.error.dispose();
      throw new Error(message);
    }
    evaluatedHandle = evaluation.value;
    const nativePromise = vm.resolvePromise(evaluatedHandle);
    // 纯同步程序不会触发 host promise 的 executePendingJobs；这里主动推一轮，
    // 否则 async IIFE 的 promise 会一直 pending。
    vm.runtime.executePendingJobs();
    const settled = await Promise.race([
      nativePromise,
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(
          () => reject(new Error("run_code timed out in host bridge")),
          timeoutMs + 500,
        );
      }),
    ]);
    if (settled.error) {
      const message = JSON.stringify(vm.dump(settled.error));
      settled.error.dispose();
      throw new Error(message);
    }
    const resultHandle = settled.value;
    const value = safeDump(resultHandle);
    resultHandle.dispose();

    const outputText = output.join("\n").slice(0, MAX_OUTPUT_CHARS);
    return {
      content: JSON.stringify({
        ok: true,
        result: value === undefined ? null : value,
        output: outputText,
        child_calls: childCalls,
      }),
    };
  } catch (error) {
    return {
      isError: true,
      content: JSON.stringify({
        ok: false,
        error: errorMessage(error).slice(0, 1_000),
        output: output.join("\n").slice(0, MAX_OUTPUT_CHARS),
        child_calls: childCalls,
      }),
    };
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    disposed = true;
    if (evaluatedHandle?.alive) evaluatedHandle.dispose();
    // 先回收 guest 里创建的 deferred 句柄，再释放 context/runtime；
    // 否则 QuickJS 会因 gc_obj_list 非空直接断言失败。
    for (const deferred of deferredHandles) {
      try {
        deferred.dispose();
      } catch {
        // already disposed by the guest
      }
    }
    vm.dispose();
    runtime.dispose();
  }
}
