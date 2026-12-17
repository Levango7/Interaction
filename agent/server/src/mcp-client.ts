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

export class McpClient {
  private readonly config: McpServerConfig;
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
  }

  async connect(): Promise<void> {
    const started = Date.now();
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "prism-agent", version: "0.1.0" },
    });
    this.latency.initializeMs = Date.now() - started;
    this.initialized = true;
  }

  async listTools(): Promise<ExternalToolSpec[]> {
    if (!this.initialized) await this.connect();
    const started = Date.now();
    const response = await this.request("tools/list", {});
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

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (!this.initialized) await this.connect();
    const started = Date.now();
    /* tools/call 非幂等：不重试。 */
    const response = await this.requestOnce("tools/call", {
      name,
      arguments: args,
    });
    this.latency.callToolMs = Date.now() - started;
    return response.result;
  }

  close(): void {
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        /* 已退出 */
      }
      this.child = null;
    }
    this.pending.clear();
    this.initialized = false;
  }

  private async request(
    method: string,
    params: Record<string, unknown>,
  ): Promise<JsonRpcResponse> {
    /* 幂等腿：瞬时错误重试。 */
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < MAX_IDEMPOTENT_RETRIES; attempt += 1) {
      try {
        return await this.requestOnce(method, params);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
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
  ): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    const payload: JsonRpcRequest = {
      jsonrpc: "2.0",
      id,
      method,
      params,
    };
    if (this.config.transport === "stdio") {
      return this.sendStdio(payload);
    }
    return this.sendHttp(payload);
  }

  private sendStdio(payload: JsonRpcRequest): Promise<JsonRpcResponse> {
    if (!this.child) {
      this.child = spawn(this.config.command ?? "", this.config.args ?? [], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.child.stdout?.on("data", (chunk: Buffer) => {
        this.buffer += String(chunk);
        let newline = this.buffer.indexOf("\n");
        while (newline >= 0) {
          const line = this.buffer.slice(0, newline).trim();
          this.buffer = this.buffer.slice(newline + 1);
          if (line) this.dispatch(line);
          newline = this.buffer.indexOf("\n");
        }
      });
    }
    return new Promise((resolve, reject) => {
      this.pending.set(payload.id, { resolve, reject });
      this.child?.stdin?.write(
        JSON.stringify(payload) + "\n",
        (error) => {
          if (error) this.rejectPending(payload.id, error);
        },
      );
    });
  }

  private async sendHttp(
    payload: JsonRpcRequest,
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
    });
    if (!response.ok) {
      throw new Error("mcp http " + String(response.status));
    }
    const body = (await response.json()) as JsonRpcResponse;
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
}
