import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { createShellTool } from "../src/shell-tool.js";

interface LastRequest {
  url: string;
  auth: string | undefined;
  body: { command?: string; cwd?: string };
}

let server: http.Server;
let baseUrl = "";
let last: LastRequest | null = null;

before(async () => {
  server = http.createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      raw += chunk;
    });
    request.on("end", () => {
      last = {
        url: request.url ?? "",
        auth: request.headers.authorization,
        body: JSON.parse(raw || "{}") as LastRequest["body"],
      };
      if (last.body.command === "fail") {
        response.writeHead(500, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "boom" }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ exitCode: 0, stdout: "ok\n", stderr: "" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = "http://127.0.0.1:" + String(address.port) + "/";
});

after(() => {
  server.close();
});

function context() {
  return {
    sessionId: "s-shell",
    workspaceRoot: "F:/tmp/workspace",
    signal: new AbortController().signal,
    updatePlan() {
      /* 本工具不更新计划 */
    },
  };
}

describe("shell_run（外部本机执行器）", () => {
  it("把命令与 cwd 转发给执行器并带 Bearer 令牌", async () => {
    const tool = createShellTool({ url: baseUrl, token: "secret-token" });
    const result = await tool.invoke({ command: "echo hi" }, context());
    assert.equal(result.isError, undefined);
    assert.match(result.content, /"stdout":"ok/);
    assert.ok(last);
    assert.equal(last.url, "/run");
    assert.equal(last.auth, "Bearer secret-token");
    assert.equal(last.body.command, "echo hi");
    assert.equal(last.body.cwd, "F:/tmp/workspace");
  });

  it("执行器返回非 2xx 时标记为错误", async () => {
    const tool = createShellTool({ url: baseUrl, token: "secret-token" });
    const result = await tool.invoke({ command: "fail" }, context());
    assert.equal(result.isError, true);
    assert.match(result.content, /shell_executor_failed/);
  });

  it("每次调用都必须审批", () => {
    const tool = createShellTool({ url: baseUrl, token: "secret-token" });
    assert.equal(tool.requiresApproval, true);
    assert.equal(tool.readOnly, false);
    assert.equal(tool.source, "builtin");
  });

  it("空命令直接拒绝", async () => {
    const tool = createShellTool({ url: baseUrl, token: "secret-token" });
    await assert.rejects(() =>
      tool.invoke({ command: "   " }, context()),
    );
  });
});
