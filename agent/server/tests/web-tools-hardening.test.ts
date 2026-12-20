import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import { requestPinned, createWebTools } from "../src/web-tools.js";
import type { WebToolsConfig } from "../src/web-tools.js";
import type { ToolContext, ToolResult } from "../src/types.js";

let server: http.Server;
let port: number;

function config(overrides: Partial<WebToolsConfig> = {}): WebToolsConfig {
  return {
    searchEnabled: true,
    allowHosts: ["127.0.0.1"],
    fetchMaxBytes: 1024 * 1024,
    fetchTimeoutMs: 2_000,
    maxRedirects: 3,
    ...overrides,
  };
}

function toolsFor(overrides: Partial<WebToolsConfig> = {}) {
  const tools = createWebTools(config(overrides));
  const fetchTool = tools.find((tool) => tool.name === "web_fetch")!;
  const searchTool = tools.find((tool) => tool.name === "web_search")!;
  return { fetchTool, searchTool };
}

function ctx(signal: AbortSignal = new AbortController().signal): ToolContext {
  return {
    sessionId: "web-hardening-session",
    workspaceRoot: "/tmp/prism-web-hardening",
    signal,
    updatePlan: () => undefined,
  };
}

beforeEach(async () => {
  server = http.createServer((_req, res) => {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", resolve),
  );
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("web 出网 hardening", () => {
  it("requestPinned 只连接已校验的地址，不重新解析 URL 主机名", async () => {
    server.removeAllListeners("request");
    server.on("request", (req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("pinned " + (req.headers.host ?? ""));
    });
    const result = await requestPinned(
      // 这个 .invalid 域名不可能被正常 DNS 解析；能连上只能是因为用了 pin 的地址。
      new URL(`http://definitely-unresolvable.invalid:${port}/x`),
      [{ address: "127.0.0.1", family: 4 }],
      { signal: ctx().signal, maxBytes: 1024 },
    );
    assert.equal(result.status, 200);
    assert.match(result.body.toString("utf8"), /^pinned definitely-unresolvable\.invalid:/);
  });

  it("requestPinned 不会回到系统 DNS：空地址列表应明确失败", async () => {
    await assert.rejects(() =>
      requestPinned(
        new URL(`http://example.invalid:${port}/x`),
        [],
        { signal: ctx().signal, maxBytes: 1024 },
      ),
    );
  });

  it("body 慢流也受总时限约束，不是只限响应头", async () => {
    server.removeAllListeners("request");
    server.on("request", (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("partial");
      // 故意不 end：旧实现读了头就清 timer，会挂到永远。
    });
    const { fetchTool } = toolsFor({ fetchTimeoutMs: 120 });
    const started = Date.now();
    const result: ToolResult = await fetchTool.invoke(
      { url: `http://127.0.0.1:${port}/slow` },
      ctx(),
    );
    const elapsed = Date.now() - started;
    assert.equal(result.isError, true);
    assert.match(result.content, /timeout/);
    assert.ok(elapsed < 2_000, "超时没有生效，耗时 " + String(elapsed));
  });

  it("run 取消会中断正在读 body 的 web_fetch", async () => {
    server.removeAllListeners("request");
    server.on("request", (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("partial");
    });
    const controller = new AbortController();
    const { fetchTool } = toolsFor({ fetchTimeoutMs: 30_000 });
    const started = Date.now();
    const pending = fetchTool.invoke(
      { url: `http://127.0.0.1:${port}/slow` },
      ctx(controller.signal),
    );
    setTimeout(() => controller.abort(), 80);
    const result: ToolResult = await pending;
    assert.equal(result.isError, true);
    assert.match(result.content, /aborted/);
    assert.ok(Date.now() - started < 2_000, "取消没有中断 body 读取");
  });

  it("web_search 的响应体也受体积上限保护", async () => {
    server.removeAllListeners("request");
    server.on("request", (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ AbstractText: "x".repeat(500) }));
    });
    const { searchTool } = toolsFor({
      searchEndpoint: `http://127.0.0.1:${port}/search?q={q}`,
      fetchMaxBytes: 64,
    });
    const result: ToolResult = await searchTool.invoke(
      { query: "prism" },
      ctx(),
    );
    assert.equal(result.isError, true);
    assert.match(result.content, /too_large/);
  });
});
