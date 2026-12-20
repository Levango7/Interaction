import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CliUsageError,
  buildSendPayload,
  parseCliArgs,
} from "./lib/args.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "prism.mjs");

function runCli(args, baseUrl, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      env: { ...process.env, PRISM_BASE_URL: baseUrl, PRISM_AUTH_TOKEN: "" },
      stdio: [options.stdin ?? "ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ code: null, stdout, stderr, timedOut: true });
    }, options.timeoutMs ?? 5000);
    child.once("error", reject);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut: false });
    });
  });
}

function eventFrame(event) {
  return "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n";
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => {
      body += String(chunk);
    });
    req.on("end", () => resolve(body));
  });
}

function startMock(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, baseUrl: "http://127.0.0.1:" + address.port });
    });
  });
}

function jsonResponse(res, data) {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true, data }));
}

test("parseCliArgs 把子命令之后的参数正确拆成位置参数与选项", () => {
  const parsed = parseCliArgs([
    "S1",
    "hello",
    "world",
    "--permission-mode",
    "plan",
    "--reasoning-effort=high",
    "--context-limit",
    "20",
    "--reject",
  ]);
  assert.deepEqual(parsed.positionals, ["S1", "hello", "world"]);
  assert.equal(parsed.options["permission-mode"], "plan");
  assert.equal(parsed.options["reasoning-effort"], "high");
  assert.equal(parsed.options["context-limit"], "20");
  assert.equal(parsed.flags.has("reject"), true);
  assert.throws(() => parseCliArgs(["--bogus"]), CliUsageError);
  assert.throws(() => parseCliArgs(["--model"]), CliUsageError);
});

test("buildSendPayload 覆盖帮助中承诺的选项并拒绝非法值", () => {
  assert.deepEqual(
    buildSendPayload("hello", {
      model: "M",
      "permission-mode": "acceptEdits",
      mode: "design",
      "reasoning-effort": "low",
      "context-limit": "30",
    }),
    {
      content: "hello",
      model: "M",
      permissionMode: "acceptEdits",
      mode: "design",
      reasoningEffort: "low",
      contextLimit: 30,
    },
  );
  assert.throws(
    () => buildSendPayload("x", { "permission-mode": "nope" }),
    CliUsageError,
  );
  assert.throws(
    () => buildSendPayload("x", { "context-limit": "abc" }),
    CliUsageError,
  );
});

test("send 使用显式 sessionId、保留消息里的空格，并传出全部选项", async () => {
  const requests = [];
  const { server, baseUrl } = await startMock(async (req, res) => {
    const body = await readBody(req);
    requests.push({ method: req.method, url: req.url, body });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, data: { runId: "R1" } }));
  });
  try {
    const result = await runCli(
      [
        "send",
        "S1",
        "hello",
        "world",
        "--model",
        "M",
        "--permission-mode",
        "plan",
        "--mode",
        "code",
        "--reasoning-effort",
        "high",
        "--context-limit",
        "20",
      ],
      baseUrl,
    );
    assert.equal(result.timedOut, false);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /R1/);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, "POST");
    assert.equal(requests[0].url, "/api/sessions/S1/messages");
    assert.deepEqual(JSON.parse(requests[0].body), {
      content: "hello world",
      model: "M",
      permissionMode: "plan",
      mode: "code",
      reasoningEffort: "high",
      contextLimit: 20,
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("context / approve / cancel 走正确的 URL，未知选项不发请求", async () => {
  const requests = [];
  const { server, baseUrl } = await startMock(async (req, res) => {
    const body = await readBody(req);
    requests.push({ method: req.method, url: req.url, body });
    if (req.url.startsWith("/api/sessions/S1/context")) {
      jsonResponse(res, { context: { ok: true } });
      return;
    }
    if (req.url === "/api/approvals/A1") {
      jsonResponse(res, { runId: "R1" });
      return;
    }
    jsonResponse(res, { cancelled: true });
  });
  try {
    let result = await runCli(["context", "S1", "--limit", "20"], baseUrl);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(requests.at(-1).url, "/api/sessions/S1/context?limit=20");

    result = await runCli(
      ["approve", "A1", "--reject", "--reason", "no thanks"],
      baseUrl,
    );
    assert.equal(result.code, 0, result.stderr);
    assert.equal(requests.at(-1).url, "/api/approvals/A1");
    assert.deepEqual(JSON.parse(requests.at(-1).body), {
      decision: "reject",
      reason: "no thanks",
    });

    result = await runCli(["cancel", "R1"], baseUrl);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(requests.at(-1).url, "/api/runs/R1/cancel");
    assert.equal(requests.at(-1).body, "{}");

    const before = requests.length;
    result = await runCli(["send", "S1", "hi", "--bogus"], baseUrl);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /unknown option --bogus/);
    assert.equal(requests.length, before);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("chat 把选项原样传出，并在 run.completed 后退出而不是永久跟随 SSE", async () => {
  const requests = [];
  const { server, baseUrl } = await startMock(async (req, res) => {
    const body = await readBody(req);
    requests.push({ method: req.method, url: req.url, body });
    if (req.method === "POST" && req.url === "/api/sessions") {
      jsonResponse(res, { session: { id: "S1" } });
      return;
    }
    if (req.method === "POST" && req.url === "/api/sessions/S1/messages") {
      jsonResponse(res, { runId: "R1" });
      return;
    }
    if (req.method === "GET" && req.url === "/api/sessions/S1/events?after=0") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        eventFrame({
          seq: 1,
          sessionId: "S1",
          runId: "R1",
          type: "run.completed",
          payload: { runId: "R1" },
        }),
      );
      // 故意不 end：服务端 SSE 是长连接，CLI 应自己因终态事件退出。
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: { code: "not_found", message: "no" } }));
  });
  try {
    const result = await runCli(
      [
        "chat",
        "do",
        "a",
        "thing",
        "--model",
        "M",
        "--permission-mode",
        "read-only",
        "--mode",
        "code",
        "--reasoning-effort",
        "low",
        "--context-limit",
        "30",
      ],
      baseUrl,
    );
    assert.equal(result.timedOut, false);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /run\.completed/);
    const sent = requests.find(
      (item) => item.url === "/api/sessions/S1/messages",
    );
    assert.ok(sent);
    assert.deepEqual(JSON.parse(sent.body), {
      content: "do a thing",
      model: "M",
      permissionMode: "read-only",
      mode: "code",
      reasoningEffort: "low",
      contextLimit: 30,
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("chat 在 stdin EOF 时把审批按拒绝处理并继续到终态", async () => {
  let approvalDecision = null;
  let sseResponse = null;
  const { server, baseUrl } = await startMock(async (req, res) => {
    const body = await readBody(req);
    if (req.method === "POST" && req.url === "/api/sessions") {
      jsonResponse(res, { session: { id: "S1" } });
      return;
    }
    if (req.method === "POST" && req.url === "/api/sessions/S1/messages") {
      jsonResponse(res, { runId: "R1" });
      return;
    }
    if (req.method === "GET" && req.url === "/api/sessions/S1/events?after=0") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      sseResponse = res;
      res.write(
        eventFrame({
          seq: 1,
          sessionId: "S1",
          runId: "R1",
          type: "approval.requested",
          payload: { approval: { id: "A1", toolName: "workspace_write" } },
        }),
      );
      return;
    }
    if (req.method === "POST" && req.url === "/api/approvals/A1") {
      approvalDecision = JSON.parse(body).decision;
      jsonResponse(res, { runId: "R1" });
      if (sseResponse) {
        sseResponse.write(
          eventFrame({
            seq: 2,
            sessionId: "S1",
            runId: "R1",
            type: "run.completed",
            payload: { runId: "R1" },
          }),
        );
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });
  try {
    const result = await runCli(["chat", "please write"], baseUrl, {
      timeoutMs: 5000,
    });
    assert.equal(result.timedOut, false, "chat hung with EOF on stdin");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(approvalDecision, "reject");
    assert.match(result.stdout, /run\.completed/);
  } finally {
    if (sseResponse) sseResponse.end();
    server.closeAllConnections();
    server.close();
  }
});
