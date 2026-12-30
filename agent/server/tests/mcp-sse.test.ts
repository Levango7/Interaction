import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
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

async function readBody(req: http.IncomingMessage): Promise<{
  id: number;
  method: string;
  params?: { name?: string; arguments?: { text?: string } };
}> {
  let body = "";
  for await (const chunk of req) body += String(chunk);
  return JSON.parse(body);
}

describe("McpClient HTTP SSE", () => {
  it("解析 text/event-stream（注释/通知/多行 data/CRLF）并回传 mcp-session-id", async () => {
    const seenSessionHeaders: Array<{ method: string; sid: string | undefined }> = [];
    const { server, url } = await startHttp((req, res) => {
      res.on("error", () => undefined);
      void (async () => {
        const request = await readBody(req);
        const sid = req.headers["mcp-session-id"];
        seenSessionHeaders.push({
          method: request.method,
          sid: typeof sid === "string" ? sid : undefined,
        });
        if (request.method === "initialize") {
          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "mcp-session-id": "sess-abc",
          });
          res.write(": keepalive\r\n\r\n");
          res.write(
            'event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\r\n\r\n',
          );
          res.write('data: {"jsonrpc":"2.0",\r\n');
          res.write(
            'data: "id":' + String(request.id) + ',"result":{"capabilities":{}}}\r\n\r\n',
          );
          res.end();
          return;
        }
        if (sid !== "sess-abc") {
          res.writeHead(400, { "content-type": "application/json" });
          res.end('{"error":"missing mcp-session-id"}');
          return;
        }
        const result =
          request.method === "tools/list"
            ? {
                tools: [
                  {
                    name: "mcp_echo",
                    description: "echo back",
                    inputSchema: { type: "object", properties: {} },
                  },
                ],
              }
            : {
                content: [
                  {
                    type: "text",
                    text: "echo: " + (request.params?.arguments?.text ?? ""),
                  },
                ],
              };
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(": ping\n\n");
        res.write(
          'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\n\n',
        );
        res.write('data: {"jsonrpc":"2.0",\n');
        res.write(
          'data: "id":' + String(request.id) + ',"result":' + JSON.stringify(result) + "}\n\n",
        );
        res.end();
      })().catch(() => undefined);
    });
    const client = new McpClient({ transport: "http", url, timeoutMs: 2000 });
    try {
      await client.connect();
      const tools = await client.listTools();
      assert.equal(tools[0]?.name, "mcp_echo");
      const result = (await client.callTool("mcp_echo", { text: "hi" })) as {
        content: Array<{ text: string }>;
      };
      assert.match(result.content[0]!.text, /echo: hi/);
      assert.deepEqual(seenSessionHeaders, [
        { method: "initialize", sid: undefined },
        { method: "tools/list", sid: "sess-abc" },
        { method: "tools/call", sid: "sess-abc" },
      ]);
    } finally {
      client.close();
      await stopHttp(server);
    }
  });

  it("SSE 流在响应后保持打开也能立即返回（取消读取）", async () => {
    let openResponse: http.ServerResponse | null = null;
    const { server, url } = await startHttp((req, res) => {
      res.on("error", () => undefined);
      void (async () => {
        const request = await readBody(req);
        if (request.method === "initialize") {
          res.writeHead(200, {
            "content-type": "application/json",
            "mcp-session-id": "sess-open",
          });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: request.id,
              result: { capabilities: {} },
            }),
          );
          return;
        }
        if (request.method === "tools/call") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write(
            'data: {"jsonrpc":"2.0","id":' +
              String(request.id) +
              ',"result":{"content":[{"type":"text","text":"late"}]}}\n\n',
          );
          openResponse = res;
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: request.id,
            result: { tools: [] },
          }),
        );
      })().catch(() => undefined);
    });
    const client = new McpClient({ transport: "http", url, timeoutMs: 2000 });
    try {
      await client.connect();
      let timer: NodeJS.Timeout | null = null;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("sse call did not resolve while stream stayed open")),
          1000,
        );
      });
      const result = (await Promise.race([
        client.callTool("mcp_echo", {}),
        timeout,
      ])) as { content: Array<{ text: string }> };
      if (timer) clearTimeout(timer);
      assert.equal(result.content[0]?.text, "late");
      assert.ok(openResponse && !(openResponse as http.ServerResponse).writableEnded);
    } finally {
      client.close();
      if (openResponse) (openResponse as http.ServerResponse).destroy();
      await stopHttp(server);
    }
  });

  it("畸形 SSE data 会明确失败，而不是静默当成空结果", async () => {
    const { server, url } = await startHttp((req, res) => {
      res.on("error", () => undefined);
      void (async () => {
        const request = await readBody(req);
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write("data: {not-json\n\n");
        res.end();
        void request;
      })().catch(() => undefined);
    });
    const client = new McpClient({ transport: "http", url, timeoutMs: 1000 });
    try {
      await assert.rejects(client.connect(), /invalid sse json|sse stream ended/);
    } finally {
      client.close();
      await stopHttp(server);
    }
  });
});
