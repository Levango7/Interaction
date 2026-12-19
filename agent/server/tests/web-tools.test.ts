import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { WebToolsConfig } from "../src/web-tools.js";
import { createWebTools } from "../src/web-tools.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ToolContext, ToolResult } from "../src/types.js";

let server: http.Server;
let port: number;

function ctx(): ToolContext {
  return {
    sessionId: "web-test-session",
    workspaceRoot: "/tmp/prism-web-test",
    signal: new AbortController().signal,
    updatePlan: () => undefined,
  };
}

function makeConfig(overrides: Partial<WebToolsConfig> = {}): WebToolsConfig {
  return {
    searchEnabled: true,
    allowHosts: ["127.0.0.1"],
    fetchMaxBytes: 1024 * 1024,
    fetchTimeoutMs: 5_000,
    maxRedirects: 3,
    ...overrides,
  };
}

function makeTools(config: WebToolsConfig) {
  const registry = new ToolRegistry();
  for (const tool of createWebTools(config)) {
    registry.register(tool);
  }
  return registry;
}

function dispatch(
  registry: ToolRegistry,
  name: string,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  return registry.dispatch(name, input, ctx());
}

beforeEach(async () => {
  server = http.createServer((req, res) => {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", resolve),
  );
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("web tools", () => {
  describe("web_search", () => {
    it("自定义 endpoint 返回解析结果（本地服务器冒充引擎）", async () => {
      server.removeAllListeners("request");
      server.on("request", (_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            Heading: "Prism",
            AbstractText: "Prism is a local-first agent kernel.",
            AbstractURL: "https://example.com/prism",
            RelatedTopics: [
              { Text: "Prism Agent - docs", FirstURL: "https://example.com/docs" },
            ],
          }),
        );
      });

      const tools = makeTools(
        makeConfig({
          searchEndpoint: `http://127.0.0.1:${port}/search?q={q}`,
        }),
      );
      const result = await dispatch(tools, "web_search", {
        query: "prism kernel",
        limit: 5,
      });
      assert.equal(result.isError, undefined);
      const body = JSON.parse(result.content);
      assert.equal(body.ok, true);
      assert.equal(body.count, 2);
      assert.equal(body.results[0].title, "Prism");
      assert.equal(body.results[1].url, "https://example.com/docs");
    });

    it("未知引擎如实回报 unknown_engine", async () => {
      const tools = makeTools(makeConfig());
      const result = await dispatch(tools, "web_search", {
        query: "x",
        engine: "made-up-engine",
      });
      assert.equal(result.isError, true);
      assert.match(result.content, /unknown_engine/);
    });

    it("模型不能通过 engine 传 URL 自选端点（内网/公网一律 unknown_engine）", async () => {
      const tools = makeTools(makeConfig());
      for (const engine of [
        "http://10.0.0.1/search?q={q}",
        "https://evil.example/collect?q={q}",
      ]) {
        const result = await dispatch(tools, "web_search", {
          query: "secret-from-workspace",
          engine,
        });
        assert.equal(result.isError, true);
        assert.match(result.content, /unknown_engine/);
      }
    });

    it("searchEnabled=false → search_disabled", async () => {
      const tools = makeTools(makeConfig({ searchEnabled: false }));
      const result = await dispatch(tools, "web_search", {
        query: "x",
      });
      assert.equal(result.isError, true);
      assert.match(result.content, /search_disabled/);
    });

    it("缺 query 被 zod 拒绝", async () => {
      const tools = makeTools(makeConfig());
      const result = await dispatch(tools, "web_search", {});
      assert.equal(result.isError, true);
      assert.match(result.content, /invalid_arguments/);
    });
  });

  describe("web_fetch", () => {
    it("成功抓取 + 去标签 + <title>", async () => {
      server.removeAllListeners("request");
      server.on("request", (_req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(
          "<html><head><title>Example Page</title></head>" +
            "<body><p>Hello <b>world</b>.</p></body></html>",
        );
      });
      const tools = makeTools(makeConfig());
      const result = await dispatch(tools, "web_fetch", {
        url: `http://127.0.0.1:${port}/page`,
      });
      assert.equal(result.isError, undefined);
      const body = JSON.parse(result.content);
      assert.equal(body.ok, true);
      assert.equal(body.title, "Example Page");
      assert.match(body.text, /Hello world/);
    });

    it("selector=#main 提取局部", async () => {
      server.removeAllListeners("request");
      server.on("request", (_req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(
          "<html><body>" +
            '<div id="nav">NAV</div>' +
            '<div id="main">MAIN CONTENT</div>' +
            "</body></html>",
        );
      });
      const tools = makeTools(makeConfig());
      const result = await dispatch(tools, "web_fetch", {
        url: `http://127.0.0.1:${port}/page`,
        selector: "#main",
      });
      const body = JSON.parse(result.content);
      assert.equal(body.ok, true);
      assert.equal(body.text, "MAIN CONTENT");
    });

    it("内网地址拒绝（forbidden_host）", async () => {
      const tools = makeTools(makeConfig({ allowHosts: [] }));
      const result = await dispatch(tools, "web_fetch", {
        url: "http://127.0.0.1:1/",
      });
      assert.equal(result.isError, true);
      assert.match(result.content, /forbidden_host/);
    });

    it("元数据地址拒绝（forbidden_host）", async () => {
      const tools = makeTools(makeConfig({ allowHosts: [] }));
      const result = await dispatch(tools, "web_fetch", {
        url: "http://169.254.169.254/latest/meta-data/",
      });
      assert.equal(result.isError, true);
      assert.match(result.content, /forbidden_host/);
    });

    it("非 http 协议拒绝（http_https_only）", async () => {
      const tools = makeTools(makeConfig());
      const result = await dispatch(tools, "web_fetch", {
        url: "file:///etc/passwd",
      });
      assert.equal(result.isError, true);
      assert.match(result.content, /http_https_only/);
    });

    it("302 跳内网 → forbidden_redirect（不跟随）", async () => {
      server.removeAllListeners("request");
      server.on("request", (_req, res) => {
        res.writeHead(302, { location: "http://10.0.0.1/steal" });
        res.end();
      });
      const tools = makeTools(makeConfig());
      const result = await dispatch(tools, "web_fetch", {
        url: `http://127.0.0.1:${port}/start`,
      });
      assert.equal(result.isError, true);
      assert.match(result.content, /forbidden_redirect/);
    });

    it("响应超体积上限 → too_large", async () => {
      server.removeAllListeners("request");
      server.on("request", (_req, res) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("x".repeat(200));
      });
      const tools = makeTools(makeConfig({ fetchMaxBytes: 64 }));
      const result = await dispatch(tools, "web_fetch", {
        url: `http://127.0.0.1:${port}/big`,
      });
      assert.equal(result.isError, true);
      assert.match(result.content, /too_large/);
    });

    it("缺 url 被 zod 拒绝", async () => {
      const tools = makeTools(makeConfig());
      const result = await dispatch(tools, "web_fetch", {});
      assert.equal(result.isError, true);
      assert.match(result.content, /invalid_arguments/);
    });
  });

  describe("注册面", () => {
    it("web_search/web_fetch 是只读内置工具", () => {
      const tools = makeTools(makeConfig());
      const search = tools.get("web_search");
      const fetch = tools.get("web_fetch");
      assert.ok(search, "web_search 应注册");
      assert.ok(fetch, "web_fetch 应注册");
      assert.equal(search.readOnly, true);
      assert.equal(fetch.readOnly, true);
      assert.equal(search.requiresApproval, false);
      assert.equal(fetch.requiresApproval, false);
    });
  });
});
