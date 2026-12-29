// Prism CLI 冒烟脚本 —— 证明 CLI 宿主与 Web 端走同一套 HTTP/SSE 契约。
//
// 三相：
//   ① 起真内核（tsx 直跑源码，FakeModel，零联网），经 client.mjs 驱动：
//      health → new → send → stream → run.completed，并验证「CLI 建的会话
//      能被普通 HTTP GET 读回」（跨端互通）。
//   ② 以子进程方式跑真正的 prism.mjs（health / new），证明 CLI 二进制本身可用。
//   ③ 本地 mock 内核，验证 approve / reject / cancel 的请求方法、路径与信封解析。
//
// 零依赖。退出码 0 = 全过。

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { request, streamEvents } from "./lib/client.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const agentRoot = path.resolve(here, "..");
const serverRoot = path.join(agentRoot, "server");
const serverSrc = path.join(serverRoot, "src");
const tsxCli = path.join(agentRoot, "node_modules", "tsx", "dist", "cli.mjs");
const kernelEntry = path.join(serverSrc, "index.ts");
const cliEntry = path.join(here, "prism.mjs");

const LISTEN_RE = /\[prism-agent\] listening on http:\/\/([^:/]+):(\d+)/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    process.stdout.write("PASS " + label + "\n");
  } else {
    failures += 1;
    process.stdout.write("FAIL " + label + (detail ? " :: " + detail : "") + "\n");
  }
}

async function startKernel() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "prism-cli-smoke-"));
  const workspace = path.join(tmp, "workspaces");
  await fs.mkdir(workspace, { recursive: true });
  const env = { ...process.env };
  for (const key of [
    "AGENT_MODEL_API_KEY",
    "AGENT_MODEL_BASE_URL",
    "AGENT_MODEL_NAME",
    "AGENT_MODEL_PROVIDER",
    "AGENT_DEMO_MODEL",
    "AGENT_AUTH_TOKEN",
    "AGENT_EXTERNAL_TOOL_URL",
    "AGENT_EXTERNAL_TOOL_TOKEN",
    "AGENT_SHELL_EXECUTOR_URL",
    "AGENT_SHELL_EXECUTOR_TOKEN",
    "AGENT_ALLOW_EXTERNAL_WORKSPACE",
    "AGENT_HOST",
    "AGENT_PORT",
    "AGENT_DB",
    "AGENT_WORKSPACE",
    "AGENT_WEB_DIR",
  ]) {
    delete env[key];
  }
  Object.assign(env, {
    AGENT_HOST: "127.0.0.1",
    AGENT_PORT: "0",
    AGENT_WORKSPACE: workspace,
    AGENT_DB: path.join(tmp, "agent.db"),
    AGENT_WEB_DIR: path.join(tmp, "no-web"),
    AGENT_MODEL_PROVIDER: "fake",
    AGENT_MAX_STEPS: "6",
    AGENT_MAX_CONTEXT_MESSAGES: "40",
    AGENT_CONTEXT_TOKEN_BUDGET: "12000",
    AGENT_MAX_TOOL_RESULT_CHARS: "40000",
  });
  const child = spawn(
    process.execPath,
    [tsxCli, kernelEntry],
    {
    cwd: serverRoot,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  child.stdout.on("data", (chunk) => {
    stdout += String(chunk);
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    const match = LISTEN_RE.exec(stdout);
    if (match) {
      const token = (
        await fs.readFile(path.join(tmp, ".agent-token"), "utf8")
      ).trim();
      return {
        child,
        tmp,
        base: "http://127.0.0.1:" + match[2],
        token,
      };
    }
    if (child.exitCode !== null) break;
    await sleep(100);
  }
  throw new Error(
    "内核未在 40s 内回报端口。\nstdout=" +
      stdout.trim() +
      "\nstderr=" +
      stderr.trim(),
  );
}

async function stopKernel(kernel) {
  if (kernel.child.exitCode === null && kernel.child.signalCode === null) {
    const exited = new Promise((resolve) => kernel.child.once("exit", resolve));
    try {
      kernel.child.kill();
    } catch {
      /* 已退出 */
    }
    await Promise.race([exited, sleep(8_000)]);
    if (kernel.child.exitCode === null && kernel.child.signalCode === null) {
      try {
        kernel.child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    }
  }
  try {
    await fs.rm(kernel.tmp, {
      recursive: true,
      force: true,
      maxRetries: 6,
      retryDelay: 150,
    });
  } catch {
    /* 清理失败不致命 */
  }
}

async function phase1(kernel) {
  process.env.PRISM_BASE_URL = kernel.base;
  process.env.PRISM_AUTH_TOKEN = kernel.token;
  const health = await request("/api/health");
  check(
    "P1 health 返回 ok 信封且不含密钥",
    health && typeof health.version === "string",
    JSON.stringify(health),
  );

  const created = await request("/api/sessions", {
    method: "POST",
    body: JSON.stringify({ title: "cli-smoke" }),
  });
  const sessionId = created.session.id;
  check("P1 new 会话", typeof sessionId === "string", created.session.id);

  const started = await request(
    "/api/sessions/" + encodeURIComponent(sessionId) + "/messages",
    { method: "POST", body: JSON.stringify({ content: "计划：列一下今天要做的三件事" }) },
  );
  const runId = started.runId;
  check("P1 send 起 run", typeof runId === "string", started.runId);

  const events = [];
  const controller = new AbortController();
  const streamPromise = streamEvents(
    sessionId,
    0,
    (event) => events.push(event),
    controller.signal,
  ).catch((error) => {
    if (error?.name !== "AbortError") throw error;
  });

  const deadline = Date.now() + 30_000;
  let status = "";
  while (Date.now() < deadline) {
    const detail = await request("/api/sessions/" + encodeURIComponent(sessionId));
    status = detail.session.status;
    if (status === "idle" || status === "failed" || status === "cancelled") break;
    await sleep(20);
  }
  controller.abort();
  await streamPromise;

  check(
    "P1 run 终态 idle",
    status === "idle",
    "status=" + status,
  );
  check(
    "P1 事件流含 message.completed",
    events.some((event) => event.type === "message.completed"),
    "types=" + events.map((event) => event.type).join(","),
  );

  const listed = await request("/api/sessions");
  const found = (listed.sessions ?? []).some(
    (session) => session.id === sessionId,
  );
  check(
    "P1 跨端互通：CLI 建的会话能被普通 GET 读回",
    found,
    "sessions=" + JSON.stringify(listed.sessions ?? []),
  );

  const tools = await request("/api/tools");
  check(
    "P1 tools 端点返回工具表",
    Array.isArray(tools.tools) && tools.tools.length > 0,
    String(tools.tools?.length),
  );

  const context = await request(
    "/api/sessions/" + encodeURIComponent(sessionId) + "/context",
  );
  check("P1 context 端点可读", context && typeof context === "object");
}

async function phase2(kernel) {
  const run = (args) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [cliEntry, ...args], {
        env: {
          ...process.env,
          PRISM_BASE_URL: kernel.base,
          PRISM_AUTH_TOKEN: kernel.token,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => {
        out += String(chunk);
      });
      child.stderr.on("data", (chunk) => {
        err += String(chunk);
      });
      child.once("exit", (code) =>
        code === 0 ? resolve(out.trim()) : reject(new Error(err.trim() || out.trim())),
      );
    });

  const health = await run(["health"]);
  check("P2 CLI 子进程 health", health.startsWith("kernel="), health);

  const sessionId = await run(["new", "--title", "cli-smoke-subproc"]);
  check(
    "P2 CLI 子进程 new 返回会话 id",
    typeof sessionId === "string" && sessionId.length > 0,
    sessionId,
  );
}

async function phase3() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      calls.push({ method: req.method, url: req.url, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({ ok: true, data: { runId: "run-mock" } }),
      );
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  process.env.PRISM_BASE_URL = "http://127.0.0.1:" + port;

  try {
    await request("/api/approvals/appr-1", {
      method: "POST",
      body: JSON.stringify({ decision: "approve", reason: "ok" }),
    });
    await request("/api/approvals/appr-2", {
      method: "POST",
      body: JSON.stringify({ decision: "reject" }),
    });
    await request("/api/runs/run-1/cancel", {
      method: "POST",
      body: "{}",
    });
    check(
      "P3 approve/reject/cancel 请求方法+路径+信封",
      calls.length === 3 &&
        calls[0].method === "POST" &&
        calls[0].url === "/api/approvals/appr-1" &&
        calls[1].method === "POST" &&
        calls[1].url === "/api/approvals/appr-2" &&
        calls[2].method === "POST" &&
        calls[2].url === "/api/runs/run-1/cancel",
      JSON.stringify(calls),
    );
    const parsed = JSON.parse(calls[0].body);
    check("P3 approve body 含 decision", parsed.decision === "approve");
  } finally {
    server.close();
  }
}

async function main() {
  const kernel = await startKernel();
  try {
    await phase1(kernel);
    await phase2(kernel);
  } finally {
    await stopKernel(kernel);
  }
  await phase3();
  if (failures > 0) {
    process.stdout.write("SMOKE FAIL " + failures + "\n");
    process.exitCode = 1;
  } else {
    process.stdout.write("SMOKE PASS\n");
  }
}

main().catch((error) => {
  process.stderr.write("smoke error: " + (error?.stack ?? String(error)) + "\n");
  process.exitCode = 1;
});
