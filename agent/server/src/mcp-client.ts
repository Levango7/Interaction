/**
 * MCP client（PR-013）。
 *
 * 标准 MCP client，支持 stdio + HTTP 两种 transport。
 * 沿用旧产品 DL-D12 的口径：
 *   - 幂等重试：只重试幂等腿（initialize / tools/list），
 *     tools/call 一次都不重放（避免重复执行副作用）。
 *   - 延迟读数：每条腿记录墙钟毫秒，进指标。
 *
 * 传输层最小实现：stdio 用子进程 stdin/stdout 传 JSON-RPC 行；
 * HTTP 用 fetch POST（SSE 流留后续）。
 */
import { spawn } from "node:child_process";
import type { ExternalToolSpec } from "./types.js";

export interface McpServerConfig {
  /** stdio：要 spawn 的命令；http：服务基址。 */
  transport: "stdio" | "http";
  /** stdio 命令（如 npx/uvx）。 */
  command?: string;
  /** stdio 命令参数。 */
  args?: string[];
  /** http 基址（如 http://127.0.0.1:PORT/mcp）。 */
  url?: string;
  /** 可选 Bearer 令牌（http）。 */
  token?: string;
  /** 单次请求的墙钟时限（毫秒）；缺省 30 秒。 */
  timeoutMs?: number;
}

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string };
}

/** 每条腿的延迟读数（毫秒）。 */
export interface McpLatency {
  initializeMs: number;
  listToolsMs: number;
  callToolMs: number;
}

const MAX_IDEMPOTENT_RETRIES = 3;
const DEFAULT_MCP_TIMEOUT_MS = 30_000;
const MAX_MCP_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_STDIO_BUFFER_CHARS = 4 * 1024 * 1024;

function abortReason(signal: AbortSignal, fallback: string): Error {
  return signal.reason instanceof Error ? signal.reason : new Error(fallback);
}

async function readTextCapped(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error("mcp http response too large");
    }
    return text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("mcp http response too large");
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

export class McpClient {
  private readonly config: McpServerConfig;
  private readonly timeoutMs: number;
  private child: ReturnType<typeof spawn> | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (value: JsonRpcResponse) => void; reject: (error: Error) => void }
  >();
  private buffer = "";
  private initialized = false;
  readonly latency: McpLatency = {
    initializeMs: 0,
    listToolsMs: 0,
    callToolMs: 0,
  };

  constructor(config: McpServerConfig) {
    this.config = config;
    this.timeoutMs =
      typeof config.timeoutMs === "number" &&
      Number.isFinite(config.timeoutMs) &&
      config.timeoutMs > 0
        ? config.timeoutMs
        : DEFAULT_MCP_TIMEOUT_MS;
  }

  async connect(signal?: AbortSignal): Promise<void> {
    const started = Date.now();
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "prism-agent", version: "0.1.0" },
    }, signal);
    this.latency.initializeMs = Date.now() - started;
    this.initialized = true;
  }

  async listTools(signal?: AbortSignal): Promise<ExternalToolSpec[]> {
    if (!this.initialized) await this.connect(signal);
    const started = Date.now();
    const response = await this.request("tools/list", {}, signal);
    this.latency.listToolsMs = Date.now() - started;
    const result = response.result as {
      tools?: Array<{
        name: string;
        description?: string;
        inputSchema?: Record<string, unknown>;
      }>;
    };
    return (result.tools ?? []).map((tool) => ({
      name: tool.name,
      description: tool.description ?? "",
      parameters: tool.inputSchema ?? { type: "object", properties: {} },
      /* MCP 工具一律走审批（mcp-tool.ts 亦硬编码 true）；显式声明满足 ExternalToolSpec 必填。 */
      requiresApproval: true,
    }));
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!this.initialized) await this.connect(signal);
    const started = Date.now();
    /* tools/call 非幂等：不重试。 */
    const response = await this.requestOnce(
      "tools/call",
      { name, arguments: args },
      signal,
    );
    this.latency.callToolMs = Date.now() - started;
    return response.result;
  }

  close(): void {
    this.rejectAllPending(new Error("mcp client closed"));
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        /* 已退出 */
      }
      this.child = null;
    }
    this.initialized = false;
    this.buffer = "";
  }

  private async request(
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<JsonRpcResponse> {
    /* 幂等腿：瞬时错误重试。 */
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < MAX_IDEMPOTENT_RETRIES; attempt += 1) {
      try {
        return await this.requestOnce(method, params, signal);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (signal?.aborted) break;
        if (attempt + 1 < MAX_IDEMPOTENT_RETRIES) {
          await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)));
        }
      }
    }
    throw lastError ?? new Error("mcp request failed");
  }

  private async requestOnce(
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    const payload: JsonRpcRequest = {
      jsonrpc: "2.0",
      id,
      method,
      params,
    };
    const controller = new AbortController();
    let timedOut = false;
    const timeoutError = new Error(
      "mcp request timeout after " + String(this.timeoutMs) + "ms",
    );
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(timeoutError);
    }, this.timeoutMs);
    const onAbort = (): void => {
      controller.abort(abortReason(signal as AbortSignal, "mcp request aborted"));
    };
    if (signal?.aborted) {
      onAbort();
    } else {
      signal?.addEventListener("abort", onAbort, { once: true });
    }
    try {
      if (this.config.transport === "stdio") {
        return await this.sendStdio(payload, controller.signal);
      }
      return await this.sendHttp(payload, controller.signal);
    } catch (error) {
      if (timedOut) {
        if (this.config.transport === "stdio") this.resetStdio(timeoutError);
        throw timeoutError;
      }
      throw error instanceof Error ? error : new Error(String(error));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  private sendStdio(
    payload: JsonRpcRequest,
    signal?: AbortSignal,
  ): Promise<JsonRpcResponse> {
    if (signal?.aborted) {
      return Promise.reject(abortReason(signal, "mcp request aborted"));
    }
    if (!this.child) {
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(this.config.command ?? "", this.config.args ?? [], {
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (error) {
        return Promise.reject(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
      this.child = child;
      child.stdout?.on("data", (chunk: Buffer) => {
        if (this.child !== child) return;
        this.buffer += String(chunk);
        if (this.buffer.length > MAX_STDIO_BUFFER_CHARS) {
          this.resetStdio(new Error("mcp stdio buffer size limit exceeded"));
          return;
        }
        let newline = this.buffer.indexOf("\n");
        while (newline >= 0) {
          const line = this.buffer.slice(0, newline).trim();
          this.buffer = this.buffer.slice(newline + 1);
          if (line) this.dispatch(line);
          newline = this.buffer.indexOf("\n");
        }
      });
      /* 不消费 stderr 会把子进程管道写满；内容丢弃，只防止阻塞。 */
      child.stderr?.on("data", () => undefined);
      child.stdin?.on("error", (error) => {
        if (this.child === child) {
          this.resetStdio(
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      });
      child.on("error", (error) => {
        if (this.child === child) {
          this.resetStdio(
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      });
      child.on("exit", (code, exitSignal) => {
        if (this.child !== child) return;
        this.child = null;
        this.initialized = false;
        this.buffer = "";
        this.rejectAllPending(
          new Error(
            "mcp stdio process exited (" +
              String(code ?? exitSignal ?? "unknown") +
              ")",
          ),
        );
      });
    }
    return new Promise((resolve, reject) => {
      const cleanup = (): void => {
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = (): void => {
        const pending = this.pending.get(payload.id);
        if (!pending) return;
        this.pending.delete(payload.id);
        pending.reject(abortReason(signal as AbortSignal, "mcp request aborted"));
      };
      this.pending.set(payload.id, {
        resolve: (value) => {
          cleanup();
          resolve(value);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) {
        onAbort();
        return;
      }
      try {
        this.child?.stdin?.write(
          JSON.stringify(payload) + "\n",
          (error) => {
            if (error) this.rejectPending(payload.id, error);
          },
        );
      } catch (error) {
        this.rejectPending(
          payload.id,
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    });
  }

  private async sendHttp(
    payload: JsonRpcRequest,
    signal?: AbortSignal,
  ): Promise<JsonRpcResponse> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    if (this.config.token) headers.authorization = "Bearer " + this.config.token;
    const response = await fetch(this.config.url ?? "", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal,
    });
    if (!response.ok) {
      throw new Error("mcp http " + String(response.status));
    }
    const text = await readTextCapped(response, MAX_MCP_RESPONSE_BYTES);
    let body: JsonRpcResponse;
    try {
      body = JSON.parse(text) as JsonRpcResponse;
    } catch {
      throw new Error("mcp http invalid json response");
    }
    if (body.error) {
      throw new Error("mcp error: " + body.error.message);
    }
    return body;
  }

  private dispatch(line: string): void {
    let response: JsonRpcResponse;
    try {
      response = JSON.parse(line) as JsonRpcResponse;
    } catch {
      return;
    }
    const pending = this.pending.get(response.id);
    if (pending) {
      this.pending.delete(response.id);
      if (response.error) {
        pending.reject(new Error("mcp error: " + response.error.message));
      } else {
        pending.resolve(response);
      }
    }
  }

  private rejectPending(id: number, error: Error): void {
    const pending = this.pending.get(id);
    if (pending) {
      this.pending.delete(id);
      pending.reject(error);
    }
  }

  private rejectAllPending(error: Error): void {
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const item of pending) item.reject(error);
  }

  private resetStdio(error: Error): void {
    const child = this.child;
    this.child = null;
    this.initialized = false;
    this.buffer = "";
    this.rejectAllPending(error);
    if (child) {
      try {
        child.kill();
      } catch {
        /* 已退出 */
      }
    }
  }
}
