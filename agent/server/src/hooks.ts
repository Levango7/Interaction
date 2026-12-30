/**
 * 生命周期钩子（hooks）—— 宿主用 `AGENT_HOOKS` 配置的外部扩展。
 *
 * 钩子**不来自模型**：它们配置在内核进程的环境变量里（JSON 数组），
 * 模型无法通过工作区写入去改它们。每条钩子是宿主写的一条 shell 命令：
 *
 *   [
 *     { "event": "tool.before", "match": "shell_run", "command": "node guard.mjs", "timeoutMs": 5000 },
 *     { "event": "run.completed", "command": "notify completed" }
 *   ]
 *
 * 事件：
 * - `tool.before` —— **拦截器**：工具执行前（审批卡创建之前）运行。退出码非 0、超时或
 *   无法执行 → **拒绝该次工具调用**（fail-closed）；stderr 首行作为拒绝原因。
 * - `tool.after`  —— 工具执行完成后通知（不阻塞；失败只告警）。
 * - `run.completed` / `run.failed` —— run 收尾通知（不阻塞；失败只告警）。
 *
 * 命令通过系统 shell 执行（与 npm scripts 同：POSIX 为 sh，Windows 为 cmd）。
 * 载荷以 JSON 经 stdin 传入；同时 `PRISM_HOOK_EVENT` 环境变量给出事件名。
 * 钩子以内核进程的权限运行——只应配置可信命令（等价于 shell 配置）。
 */

import { spawn } from "node:child_process";

export const HOOK_EVENTS = [
  "tool.before",
  "tool.after",
  "run.completed",
  "run.failed",
] as const;

export type HookEvent = (typeof HOOK_EVENTS)[number];

export interface HookConfig {
  event: HookEvent;
  /** 仅 `tool.before` / `tool.after`：工具名精确匹配或 `"*"`；省略=任意工具。 */
  match?: string;
  command: string;
  timeoutMs: number;
}

export const DEFAULT_HOOK_TIMEOUT_MS = 5_000;
export const MAX_HOOK_TIMEOUT_MS = 30_000;
const MAX_HOOK_OUTPUT_CHARS = 2_000;

/** `AGENT_HOOKS`（JSON 数组）解析与校验。非法配置启动即报错（与 AGENT_MODELS 同口径）。 */
export function parseHooks(raw: string | undefined): HookConfig[] {
  if (raw === undefined || raw.trim() === "") return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("AGENT_HOOKS must be valid JSON");
  }
  if (!Array.isArray(data)) {
    throw new Error("AGENT_HOOKS must be a JSON array");
  }
  return data.map((item, index) => {
    const where = "AGENT_HOOKS[" + index + "]";
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(where + " must be an object");
    }
    const entry = item as Record<string, unknown>;
    if (
      typeof entry.event !== "string" ||
      !(HOOK_EVENTS as readonly string[]).includes(entry.event)
    ) {
      throw new Error(
        where + ".event must be one of: " + HOOK_EVENTS.join(", "),
      );
    }
    if (typeof entry.command !== "string" || entry.command.trim() === "") {
      throw new Error(where + ".command is required");
    }
    if (entry.match !== undefined && typeof entry.match !== "string") {
      throw new Error(where + ".match must be a string");
    }
    const event = entry.event as HookEvent;
    const isToolEvent = event === "tool.before" || event === "tool.after";
    if (entry.match !== undefined && !isToolEvent) {
      throw new Error(
        where + ".match is only allowed on tool.before / tool.after",
      );
    }
    let timeoutMs = DEFAULT_HOOK_TIMEOUT_MS;
    if (entry.timeoutMs !== undefined) {
      if (
        typeof entry.timeoutMs !== "number" ||
        !Number.isFinite(entry.timeoutMs) ||
        entry.timeoutMs < 1
      ) {
        throw new Error(where + ".timeoutMs must be a positive number");
      }
      timeoutMs = Math.min(Math.round(entry.timeoutMs), MAX_HOOK_TIMEOUT_MS);
    }
    const match = typeof entry.match === "string" ? entry.match.trim() : "";
    return {
      event,
      ...(match ? { match } : {}),
      command: entry.command.trim(),
      timeoutMs,
    };
  });
}

/** 某条 hook 是否命中（事件 + 工具名）。非 tool 事件无工具名匹配。 */
export function hookMatches(
  hook: HookConfig,
  event: HookEvent,
  toolName?: string,
): boolean {
  if (hook.event !== event) return false;
  if (event !== "tool.before" && event !== "tool.after") return true;
  if (!hook.match || hook.match === "*") return true;
  return hook.match === toolName;
}

export interface HookResult {
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  error?: string;
}

/** 执行一条 hook：payload 走 stdin JSON；退出码 0 才算 ok。 */
export function runHook(
  hook: HookConfig,
  payload: Record<string, unknown>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<HookResult> {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timerRef: { handle?: NodeJS.Timeout } = {};

    const finish = (result: HookResult): void => {
      if (settled) return;
      settled = true;
      if (timerRef.handle) clearTimeout(timerRef.handle);
      resolve(result);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(hook.command, {
        shell: true,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...env, PRISM_HOOK_EVENT: hook.event },
      });
    } catch (error) {
      finish({
        ok: false,
        exitCode: null,
        timedOut: false,
        stdout: "",
        stderr: "",
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    timerRef.handle = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        /* already exited */
      }
      finish({
        ok: false,
        exitCode: null,
        timedOut: true,
        stdout,
        stderr,
        error: "hook timed out after " + hook.timeoutMs + "ms",
      });
    }, hook.timeoutMs);

    child.stdout?.on("data", (chunk: unknown) => {
      stdout = (stdout + String(chunk)).slice(0, MAX_HOOK_OUTPUT_CHARS);
    });
    child.stderr?.on("data", (chunk: unknown) => {
      stderr = (stderr + String(chunk)).slice(0, MAX_HOOK_OUTPUT_CHARS);
    });
    child.on("error", (error: Error) => {
      finish({
        ok: false,
        exitCode: null,
        timedOut,
        stdout,
        stderr,
        error: error.message,
      });
    });
    child.on("close", (code: number | null) => {
      if (timedOut) return;
      finish({
        ok: code === 0,
        exitCode: code,
        timedOut: false,
        stdout,
        stderr,
      });
    });
    try {
      child.stdin?.on("error", () => {
        /* 子进程提前退出导致 EPIPE：结果由 close/error 收口 */
      });
      child.stdin?.write(JSON.stringify(payload));
      child.stdin?.end();
    } catch {
      /* stdin 写失败不改变 hook 结论（仍以退出码为准） */
    }
  });
}
