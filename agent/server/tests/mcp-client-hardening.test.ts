import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, it } from "node:test";
import { McpClient } from "../src/mcp-client.js";

async function startHttp(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ server: http.Server; url: string }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { server, url: "http://127.0.0.1:" + String(port) };
}

async function stopHttp(server: http.Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

const STDIO_SERVER = [
  'const readline=require("readline");',
  'const rl=readline.createInterface({input:process.stdin});',
  'rl.on("line",(line)=>{ if(!line.trim()) return; const request=JSON.parse(line);',
  'let result={};',
  'if(request.method==="initialize") result={capabilities:{}};',
  'else if(request.method==="tools/list") result={tools:[{name:"mcp_echo",description:"echo",inputSchema:{type:"object",properties:{}}}]};',
  'else if(request.method==="tools/call") result={content:[{type:"text",text:"ok"}]};',
  'process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:request.id,result})+"\\n"); });',
].join("\n");

describe("MCP client hardening", () => {
  it("tools/call 的 timeout 覆盖 body 慢流，不永久挂住 run", async () => {
    const started = Date.now();
    let stalled: http.ServerResponse | null = null;
    const { server, url } = await startHttp((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const request = JSON.parse(body) as { id: number; method: string };
        if (request.method === "tools/call") {
          res.writeHead(200, { "content-type": "application/json" });
          res.write('{"jsonrpc":"2.0",');
          stalled = res; // 故意不 end：旧实现会一直等 response.json()
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: request.id,
            result:
              request.method === "initialize"
                ? { capabilities: {} }
                : { tools: [] },
          }),
        );
      });
    });
    const client = new McpClient({ transport: "http", url, timeoutMs: 150 });
    try {
      await client.connect();
      await assert.rejects(() => client.callTool("slow", {}), /timeout/i);
      assert.ok(Date.now() - started < 2_000, "超时没有生效");
    } finally {
      client.close();
      if (stalled) (stalled as http.ServerResponse).destroy();
      await stopHttp(server);
    }
  });

  it("run 信号取消会中断 MCP HTTP 调用", async () => {
    let stalled: http.ServerResponse | null = null;
    const { server, url } = await startHttp((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const request = JSON.parse(body) as { id: number; method: string };
        if (request.method === "tools/call") {
          res.writeHead(200, { "content-type": "application/json" });
          res.write('{"jsonrpc":"2.0",');
          stalled = res;
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: request.id,
            result: request.method === "initialize" ? { capabilities: {} } : {},
          }),
        );
      });
    });
    const client = new McpClient({ transport: "http", url, timeoutMs: 30_000 });
    try {
      await client.connect();
      const controller = new AbortController();
      const pending = client.callTool("slow", {}, controller.signal);
      setTimeout(() => controller.abort(), 50);
      await assert.rejects(pending, /abort/i);
    } finally {
      client.close();
      if (stalled) (stalled as http.ServerResponse).destroy();
      await stopHttp(server);
    }
  });

  it("stdio 正常链路保持可用", async () => {
    const client = new McpClient({
      transport: "stdio",
      command: process.execPath,
      args: ["-e", STDIO_SERVER],
      timeoutMs: 2_000,
    });
    try {
      await client.connect();
      const tools = await client.listTools();
      assert.equal(tools[0]?.name, "mcp_echo");
      const result = await client.callTool("mcp_echo", {});
      assert.match(JSON.stringify(result), /"ok"/);
    } finally {
      client.close();
    }
  });

  it("stdio 命令不存在时 reject pending，而不是挂死或崩掉进程", async () => {
    const client = new McpClient({
      transport: "stdio",
      command: path.join(process.cwd(), "__no_such_mcp_binary_for_test__"),
      timeoutMs: 500,
    });
    try {
      await assert.rejects(client.connect(), /ENOENT|spawn|mcp/i);
    } finally {
      client.close();
    }
  });

  it("stdio 子进程退出会 reject 正在等待的请求", async () => {
    const client = new McpClient({
      transport: "stdio",
      command: process.execPath,
      args: ["-e", "process.exit(3)"],
      timeoutMs: 1_000,
    });
    try {
      await assert.rejects(client.connect(), /exited|EPIPE|mcp|abort/i);
    } finally {
      client.close();
    }
  });
});
