import assert from "node:assert/strict";
import http from "node:http";
import { afterEach, beforeEach, describe, it } from "node:test";
import { McpClient } from "../src/mcp-client.js";

let server: http.Server;
let port: number;
let requests: Array<{ method: string; body: unknown }>;
/** initialize 第一次失败（模拟瞬时错误），之后成功。 */
let initializeFailOnce = false;
/** tools/call 第一次失败（非幂等，不应重试）。 */
let callToolFailOnce = false;

function startMock(): Promise<void> {
  requests = [];
  initializeFailOnce = false;
  callToolFailOnce = false;
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const parsed = JSON.parse(body);
        requests.push({ method: req.method ?? "", body: parsed });
        if (
          (initializeFailOnce &&
            parsed.method === "initialize") ||
          (callToolFailOnce && parsed.method === "tools/call")
        ) {
          if (parsed.method === "initialize") {
            initializeFailOnce = false;
          }
          if (parsed.method === "tools/call") {
            callToolFailOnce = false;
          }
          res.writeHead(500);
          res.end();
          return;
        }
        let result: unknown;
        if (parsed.method === "initialize") {
          result = { capabilities: {} };
        } else if (parsed.method === "tools/list") {
          result = {
            tools: [
              {
                name: "mcp_echo",
                description: "echo back",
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
              { type: "text", text: "echo: " + parsed.params.arguments.text },
            ],
          };
        } else {
          result = {};
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result,
          }),
        );
      });
    });
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      resolve();
    });
  });
}

function stopMock(): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe("McpClient", () => {
  beforeEach(() => startMock());
  afterEach(async () => {
    await stopMock();
  });

  function client(): McpClient {
    return new McpClient({
      transport: "http",
      url: "http://127.0.0.1:" + port,
    });
  }

  it("connect + listTools + callTool 全链路", async () => {
    const c = client();
    await c.connect();
    const tools = await c.listTools();
    assert.equal(tools.length, 1);
    assert.equal(tools[0].name, "mcp_echo");
    const result = (await c.callTool("mcp_echo", {
      text: "hi",
    })) as {
      content: Array<{ type: string; text: string }>;
    };
    assert.match(result.content[0].text, /echo: hi/);
    c.close();
  });

  it("幂等腿（initialize）瞬时失败重试一次即过", async () => {
    initializeFailOnce = true;
    const c = client();
    await c.connect();
    /* initialize 失败 1 次 + 重试成功 1 次 = 2 次。 */
    const initializeCount = requests.filter(
      (r) => r.body.method === "initialize",
    ).length;
    assert.equal(initializeCount, 2);
    c.close();
  });

  it("tools/call 非幂等：失败不重放", async () => {
    const c = client();
    await c.connect();
    await c.listTools();
    /* tools/call 失败一次 —— 非幂等腿不重试。 */
    callToolFailOnce = true;
    await assert.rejects(
      c.callTool("mcp_echo", { text: "x" }),
    );
    const callRequests = requests.filter(
      (r) => r.body.method === "tools/call",
    );
    assert.equal(
      callRequests.length,
      1,
      "tools/call 一次都不重放",
    );
    c.close();
  });

  it("延迟读数被记录", async () => {
    const c = client();
    await c.connect();
    await c.listTools();
    assert.ok(c.latency.initializeMs >= 0);
    assert.ok(c.latency.listToolsMs >= 0);
    c.close();
  });
});
