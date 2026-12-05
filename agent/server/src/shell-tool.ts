import { z } from "zod";
import type { ToolDefinition } from "./types.js";

/**
 * shell_run —— 通过**外部本机执行器**运行一条命令。
 *
 * 本文件刻意不包含任何进程创建代码：内核只向配置好的执行器发 HTTP 请求
 * （`AGENT_SHELL_EXECUTOR_URL` + `AGENT_SHELL_EXECUTOR_TOKEN`）。执行器是
 * 独立进程，由用户显式启动，因此：
 *   - 默认不启用（两项 env 不配就不注册这个工具）；
 *   - 每次调用仍需审批（requiresApproval）；
 *   - 命令原文与 cwd 交给执行器，执行器自己再做根目录约束/超时/输出截断。
 */

const shellSchema = z.object({
  command: z.string().min(1).max(4_000),
});

export interface ShellExecutorConfig {
  url: string;
  token: string;
}

export function createShellTool(config: ShellExecutorConfig): ToolDefinition {
  const base = config.url.endsWith("/") ? config.url : config.url + "/";
  const endpoint = new URL("run", base).toString();

  return {
    name: "shell_run",
    description:
      "Run one shell command through the locally configured shell executor and return " +
      "stdout/stderr/exitCode. Only available when the host has configured an executor. " +
      "Every call requires user approval; the command line is forwarded verbatim.",
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "The exact command line to execute.",
        },
      },
      required: ["command"],
      additionalProperties: false,
    },
    requiresApproval: true,
    readOnly: false,
    parallelSafe: false,
    maxResultBytes: 20_000,
    source: "builtin",
    parse(input) {
      return shellSchema.parse(input);
    },
    async invoke(input, ctx) {
      const command = String(input.command ?? "").trim();
      if (!command) throw new Error("empty command");
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new Error("shell executor timeout")),
        35_000,
      );
      const forwardAbort = () => controller.abort(ctx.signal.reason);
      if (ctx.signal.aborted) forwardAbort();
      else ctx.signal.addEventListener("abort", forwardAbort, { once: true });
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: "Bearer " + config.token,
          },
          body: JSON.stringify({ command, cwd: ctx.workspaceRoot }),
          signal: controller.signal,
        });
        const text = await response.text();
        if (!response.ok) {
          return {
            content: JSON.stringify({
              error: "shell_executor_failed",
              status: response.status,
              detail: text.slice(0, 2_000),
            }),
            isError: true,
          };
        }
        return { content: text.slice(0, 40_000) };
      } catch (error) {
        return {
          content: JSON.stringify({
            error: "shell_executor_unreachable",
            detail: error instanceof Error ? error.message : String(error),
          }),
          isError: true,
        };
      } finally {
        clearTimeout(timer);
        ctx.signal.removeEventListener("abort", forwardAbort);
      }
    },
  };
}
