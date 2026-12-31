import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AgentStore } from "../src/store.js";
import {
  envMcpServers,
  parseMcpServerCreate,
  parseMcpServerPatch,
} from "../src/mcp-servers.js";
import type { McpServerRecord } from "../src/types.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(TEST_DIR, "..");
const AGENT_DIR = path.resolve(SERVER_DIR, "..");
const TSX_CLI = path.join(AGENT_DIR, "node_modules", "tsx", "dist", "cli.mjs");

function baseRecord(overrides: Partial<McpServerRecord> = {}): McpServerRecord {
  return {
    name: "demo",
    transport: "http",
    command: null,
    args: [],
    url: "http://127.0.0.1:9/mcp",
    token: "old-token",
    timeoutMs: 30000,
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe("MCP 服务器配置校验", () => {
  it("env 配置派生 env-N 名称，显式 name 优先", () => {
    const list = envMcpServers([
      { transport: "http", url: "http://127.0.0.1:1/a" },
      { name: " named ", transport: "stdio", command: "npx" },
      { transport: "http", url: "http://127.0.0.1:1/c" },
    ]);
    assert.deepEqual(
      list.map((server) => server.name),
      ["env-1", "named", "env-3"],
    );
    assert.deepEqual(envMcpServers(undefined), []);
  });

  it("create：stdio/http 合法配置归一化；非法字段逐项拒绝", () => {
    const existing = new Set(["taken"]);
    const stdio = parseMcpServerCreate(
      {
        name: " files ",
        transport: "stdio",
        command: " npx ",
        args: ["-y", "server"],
        enabled: false,
      },
      existing,
    );
    assert.deepEqual(stdio, {
      name: "files",
      transport: "stdio",
      command: "npx",
      args: ["-y", "server"],
      url: null,
      token: null,
      timeoutMs: null,
      enabled: false,
    });
    const httpServer = parseMcpServerCreate(
      {
        name: "远端工具",
        transport: "http",
        url: " https://example.com/mcp ",
        token: " secret ",
        timeoutMs: 5000,
      },
      existing,
    );
    assert.equal(httpServer.url, "https://example.com/mcp");
    assert.equal(httpServer.token, "secret");
    assert.equal(httpServer.timeoutMs, 5000);
    assert.equal(httpServer.enabled, true);

    const bad = [
      [{ transport: "http", url: "http://x" }, /name is required/],
      [{ name: "bad/name", transport: "http", url: "http://x" }, /name must be/],
      [{ name: "taken", transport: "http", url: "http://x" }, /already exists/],
      [{ name: "a", transport: "ws", url: "http://x" }, /transport must be/],
      [{ name: "a", transport: "stdio" }, /command is required/],
      [{ name: "a", transport: "http" }, /url is required/],
      [{ name: "a", transport: "http", url: "ftp://x" }, /http or https/],
      [{ name: "a", transport: "http", url: "not a url" }, /valid http\(s\) URL/],
      [{ name: "a", transport: "stdio", command: "x", args: "no" }, /args must be an array/],
      [{ name: "a", transport: "stdio", command: "x", timeoutMs: 5 }, /timeoutMs must be between/],
      [{ name: "a", transport: "stdio", command: "x", timeoutMs: 999999 }, /timeoutMs must be between/],
      [{ name: "a", transport: "stdio", command: "x", enabled: "yes" }, /enabled must be a boolean/],
    ] as const;
    for (const [body, pattern] of bad) {
      assert.throws(
        () => parseMcpServerCreate(body, existing),
        (error: unknown) =>
          error instanceof Error && pattern.test(error.message),
        JSON.stringify(body),
      );
    }
  });

  it("patch：省略 token 保持原值、空串清空；切换 transport 清掉旧字段", () => {
    const kept = parseMcpServerPatch(baseRecord(), { timeoutMs: 1000 });
    assert.equal(kept.token, "old-token");
    assert.equal(kept.timeoutMs, 1000);
    assert.equal(kept.url, "http://127.0.0.1:9/mcp");

    const cleared = parseMcpServerPatch(baseRecord(), { token: "" });
    assert.equal(cleared.token, null);

    const toStdio = parseMcpServerPatch(baseRecord(), {
      transport: "stdio",
      command: "uvx",
      args: ["mcp-server"],
    });
    assert.equal(toStdio.transport, "stdio");
    assert.equal(toStdio.url, null);
    assert.equal(toStdio.token, null);
    assert.deepEqual(toStdio.args, ["mcp-server"]);

    const toHttp = parseMcpServerPatch(
      baseRecord({
        transport: "stdio",
        command: "npx",
        url: null,
        token: null,
      }),
      { transport: "http", url: "http://127.0.0.1:8/mcp", token: "t" },
    );
    assert.equal(toHttp.command, null);
    assert.deepEqual(toHttp.args, []);
    assert.equal(toHttp.url, "http://127.0.0.1:8/mcp");
    assert.equal(toHttp.token, "t");

    assert.throws(
      () => parseMcpServerPatch(baseRecord(), { url: "ftp://bad" }),
      /http or https/,
    );
    assert.throws(
      () =>
        parseMcpServerPatch(
          baseRecord({ transport: "stdio", command: "npx", url: null }),
          { transport: "stdio", command: " " },
        ),
      /command is required/,
    );
  });
});

describe("MCP 管理 API（真实内核 + 模拟 MCP 服务器）", () => {
  let mockServer: http.Server;
  let mockPort: number;
  let root: string;
  let dbPath: string;
  let port: number;
  let token: string;
  let child: ChildProcess | undefined;
  let demoAuthHeaders: Array<string | undefined>;

  interface HttpResult {
    status: number;
    json: {
      ok: boolean;
      data?: {
        servers?: Array<{
          name: string;
          source: string;
          transport: string;
          tokenSet: boolean;
          enabled: boolean;
          connected: boolean;
          tools: string[];
          error?: string;
        }>;
        server?: {
          name: string;
          source: string;
          tokenSet: boolean;
          enabled: boolean;
          connected: boolean;
          tools: string[];
        };
        tools?: Array<{ name: string; source?: string }>;
        events?: Array<{ payload?: { type?: string } }>;
        deleted?: boolean;
      };
      error?: { code: string; message: string };
    };
  }

  async function freePort(): Promise<number> {
    const probe = net.createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const address = probe.address();
    const chosen = address && typeof address === "object" ? address.port : 0;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    return chosen;
  }

  function startMockMcp(): Promise<void> {
    demoAuthHeaders = [];
    return new Promise((resolve) => {
      mockServer = http.createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => {
          body += chunk;
        });
        req.on("end", () => {
          const parsed = JSON.parse(body) as {
            id: number;
            method: string;
            params?: { name?: string };
          };
          const isDemo = (req.url ?? "").startsWith("/demo");
          if (isDemo) {
            demoAuthHeaders.push(
              typeof req.headers.authorization === "string"
                ? req.headers.authorization
                : undefined,
            );
          }
          const toolName = isDemo ? "mcp_demo_echo" : "mcp_env_echo";
          let result: unknown = {};
          if (parsed.method === "initialize") {
            result = { capabilities: {} };
          } else if (parsed.method === "tools/list") {
            result = {
              tools: [
                {
                  name: toolName,
                  description: "echo tool",
                  inputSchema: {
                    type: "object",
                    properties: { text: { type: "string" } },
                  },
                },
              ],
            };
          } else if (parsed.method === "tools/call") {
            result = {
              content: [
                {
                  type: "text",
                  text: "echo: " + String(parsed.params?.name ?? ""),
                },
              ],
            };
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result }),
          );
        });
      });
      mockServer.listen(0, "127.0.0.1", () => {
        const address = mockServer.address();
        mockPort = address && typeof address === "object" ? address.port : 0;
        resolve();
      });
    });
  }

  async function api(
    method: string,
    pathname: string,
    body?: Record<string, unknown>,
  ): Promise<HttpResult> {
    const headers: Record<string, string> = {};
    if (body) headers["content-type"] = "application/json";
    if (token) headers.authorization = "Bearer " + token;
    const response = await fetch(
      "http://127.0.0.1:" + String(port) + pathname,
      {
        method,
        headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
    return {
      status: response.status,
      json: (await response.json()) as HttpResult["json"],
    };
  }

  async function waitForServer(
    predicate: (result: HttpResult) => boolean,
    timeoutMs = 8000,
  ): Promise<HttpResult> {
    const started = Date.now();
    for (;;) {
      const result = await api("GET", "/api/mcp/servers");
      if (predicate(result)) return result;
      if (Date.now() - started > timeoutMs) {
        throw new Error(
          "timed out waiting for MCP server state: " +
            JSON.stringify(result.json),
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  before(async () => {
    await startMockMcp();
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-mcp-http-"));
    dbPath = path.join(root, "agent.db");
    port = await freePort();
    const kernelEnv: NodeJS.ProcessEnv = {
      ...process.env,
      AGENT_PORT: String(port),
      AGENT_DB: dbPath,
      AGENT_WORKSPACE: path.join(root, "workspace"),
      AGENT_DEMO_MODEL: "1",
      AGENT_MCP_SERVERS: JSON.stringify([
        {
          transport: "http",
          url: "http://127.0.0.1:" + String(mockPort) + "/env",
        },
      ]),
    };
    delete kernelEnv.AGENT_AUTH_TOKEN;
    delete kernelEnv.AGENT_AUTH_TOKEN_FILE;
    child = spawn(process.execPath, [TSX_CLI, "src/index.ts"], {
      cwd: SERVER_DIR,
      env: kernelEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", () => undefined);
    child.stderr?.on("data", () => undefined);
    const started = Date.now();
    for (;;) {
      try {
        const response = await fetch(
          "http://127.0.0.1:" + String(port) + "/api/health",
        );
        if (response.ok) break;
      } catch {
        /* starting */
      }
      if (Date.now() - started > 15_000) throw new Error("server did not start");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    token = (await fs.readFile(path.join(root, ".agent-token"), "utf8")).trim();
    await waitForServer((result) =>
      (result.json.data?.servers ?? []).some(
        (server) => server.name === "env-1" && server.connected,
      ),
    );
  });

  after(async () => {
    if (child && child.exitCode === null) {
      const exited = new Promise<void>((resolve) =>
        child?.once("exit", () => resolve()),
      );
      child.kill("SIGTERM");
      await Promise.race([
        exited,
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
      if (child.exitCode === null) {
        const killed = new Promise<void>((resolve) =>
          child?.once("exit", () => resolve()),
        );
        child.kill("SIGKILL");
        await Promise.race([
          killed,
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
      }
    }
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        await fs.rm(root, { recursive: true, force: true });
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  });

  it("env 配置只读展示：列出 env-1 已连接与工具，PATCH/DELETE 返回 409 readonly", async () => {
    const listed = await api("GET", "/api/mcp/servers");
    assert.equal(listed.status, 200);
    const envServer = listed.json.data?.servers?.find(
      (server) => server.name === "env-1",
    );
    assert.ok(envServer);
    assert.equal(envServer.source, "env");
    assert.equal(envServer.connected, true);
    assert.deepEqual(envServer.tools, ["mcp_env_echo"]);

    const patched = await api("PATCH", "/api/mcp/servers/env-1", {
      enabled: false,
    });
    assert.equal(patched.status, 409);
    assert.equal(patched.json.error?.code, "mcp_server_readonly");

    const removed = await api("DELETE", "/api/mcp/servers/env-1");
    assert.equal(removed.status, 409);
    assert.equal(removed.json.error?.code, "mcp_server_readonly");
  });

  it("持久化 MCP 服务器全生命周期：新增→工具生效→停用/启用→重连→删除，token 不回显", async () => {
    const created = await api("POST", "/api/mcp/servers", {
      name: "demo",
      transport: "http",
      url: "http://127.0.0.1:" + String(mockPort) + "/demo",
      token: "secret-token",
      timeoutMs: 5000,
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const createdServer = created.json.data?.server;
    assert.equal(createdServer?.name, "demo");
    assert.equal(createdServer?.source, "store");
    assert.equal(createdServer?.tokenSet, true);
    assert.equal(createdServer?.connected, true);
    assert.deepEqual(createdServer?.tools, ["mcp_demo_echo"]);
    assert.equal(
      JSON.stringify(created.json).includes("secret-token"),
      false,
      "API 响应不得回显 token",
    );
    assert.equal(
      demoAuthHeaders.some((header) => header === "Bearer secret-token"),
      true,
      "连接 MCP 服务器时应带 Bearer token",
    );

    const tools = await api("GET", "/api/tools");
    assert.equal(
      tools.json.data?.tools?.some((tool) => tool.name === "mcp_demo_echo"),
      true,
    );

    const duplicate = await api("POST", "/api/mcp/servers", {
      name: "demo",
      transport: "http",
      url: "http://127.0.0.1:" + String(mockPort) + "/demo",
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.json.error?.code, "mcp_server_exists");

    const invalid = await api("POST", "/api/mcp/servers", {
      name: "broken",
      transport: "http",
      url: "ftp://bad",
    });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.json.error?.code, "invalid_mcp_server");

    /* 持久化：测试进程打开同一个 SQLite 能读到记录与 token（仅库内，不出 API） */
    const reader = new AgentStore(dbPath);
    const stored = reader.getMcpServer("demo");
    reader.close();
    assert.equal(stored?.token, "secret-token");
    assert.equal(stored?.url, "http://127.0.0.1:" + String(mockPort) + "/demo");

    /* 停用：工具从 /api/tools 消失（env 服务器工具仍在） */
    const disabled = await api("PATCH", "/api/mcp/servers/demo", {
      enabled: false,
    });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.json.data?.server?.enabled, false);
    assert.equal(disabled.json.data?.server?.connected, false);
    const afterDisable = await api("GET", "/api/tools");
    const namesAfterDisable = (afterDisable.json.data?.tools ?? []).map(
      (tool) => tool.name,
    );
    assert.equal(namesAfterDisable.includes("mcp_demo_echo"), false);
    assert.equal(namesAfterDisable.includes("mcp_env_echo"), true);

    const reconnectDisabled = await api(
      "POST",
      "/api/mcp/servers/demo/reconnect",
    );
    assert.equal(reconnectDisabled.status, 409);
    assert.equal(reconnectDisabled.json.error?.code, "mcp_server_disabled");

    /* 启用 + 清空 token：重连后 mock 收到的请求不带 Authorization */
    const enabled = await api("PATCH", "/api/mcp/servers/demo", {
      enabled: true,
      token: "",
    });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.json.data?.server?.enabled, true);
    assert.equal(enabled.json.data?.server?.connected, true);
    assert.equal(enabled.json.data?.server?.tokenSet, false);
    const headersBeforeReconnect = demoAuthHeaders.length;
    const reconnect = await api("POST", "/api/mcp/servers/demo/reconnect");
    assert.equal(reconnect.status, 200);
    assert.equal(reconnect.json.data?.server?.tokenSet, false);
    assert.equal(reconnect.json.data?.server?.connected, true);
    assert.equal(
      demoAuthHeaders.slice(headersBeforeReconnect).every(
        (header) => header === undefined,
      ),
      true,
      "清空 token 后重连不应再发送 Authorization",
    );

    /* 删除：记录与工具都消失 */
    const deleted = await api("DELETE", "/api/mcp/servers/demo");
    assert.equal(deleted.status, 200);
    assert.equal(deleted.json.data?.deleted, true);
    const afterDelete = await api("GET", "/api/tools");
    assert.equal(
      (afterDelete.json.data?.tools ?? []).some(
        (tool) => tool.name === "mcp_demo_echo",
      ),
      false,
    );
    const missing = await api("DELETE", "/api/mcp/servers/demo");
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error?.code, "mcp_server_not_found");

    const trail = await api("GET", "/api/audit?limit=50");
    const types = new Set(
      (trail.json.data?.events ?? []).map((event) => event.payload?.type),
    );
    for (const type of [
      "mcp.server_added",
      "mcp.server_updated",
      "mcp.server_reconnected",
      "mcp.server_removed",
    ]) {
      assert.equal(types.has(type), true, "缺少审计事件 " + type);
    }
  });
});
