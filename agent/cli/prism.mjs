#!/usr/bin/env node
// Prism CLI host —— 通过与 Web 端**同一套** HTTP/SSE 契约驱动内核。
// 客户端实现见 ./lib/client.mjs（冒烟脚本也复用它，不写第二套逻辑）。
// 契约见 docs/prism/CONTRACT.md §2。

import process from "node:process";
import { ApiError, request, streamEvents } from "./lib/client.mjs";

const PRISM_VERSION = "0.1.0";

function argValue(name) {
  const index = process.argv.indexOf("--" + name);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

function flag(name) {
  return process.argv.includes("--" + name);
}

function positional(start) {
  return process.argv.slice(start).filter((item) => !item.startsWith("--"));
}

function print(data) {
  process.stdout.write(data + "\n");
}

function die(error) {
  if (error instanceof ApiError) {
    process.stderr.write(
      "prism: " + error.code + " (" + error.status + ") " + error.message + "\n",
    );
  } else {
    process.stderr.write("prism: " + (error?.message ?? String(error)) + "\n");
  }
  process.exitCode = 1;
}

async function cmdHealth() {
  const data = await request("/api/health");
  print(
    "kernel=" +
      (data.version ?? "?") +
      " model=" +
      (data.model?.provider ?? "?") +
      " workspace=" +
      (data.workspaceRoot ?? "?") +
      " shell=" +
      (data.shell?.enabled ? "on" : "off"),
  );
}

async function cmdSessions() {
  const data = await request("/api/sessions");
  for (const session of data.sessions ?? []) {
    print(session.id + "  " + (session.title ?? "(untitled)"));
  }
}

async function cmdNew() {
  const title = argValue("title");
  const data = await request("/api/sessions", {
    method: "POST",
    body: JSON.stringify(title ? { title } : {}),
  });
  print(data.session.id);
}

async function cmdSend() {
  const [sessionId, ...rest] = positional(2);
  const message = rest.join(" ");
  if (!sessionId || !message) {
    die(
      new Error(
        "usage: prism send <sessionId> <message> [--model M] [--permission-mode ask|read-only] [--mode code|work|design]",
      ),
    );
    return;
  }
  const payload = { content: message };
  const model = argValue("model");
  if (model) payload.model = model;
  const permissionMode = argValue("permission-mode");
  if (permissionMode) payload.permissionMode = permissionMode;
  const mode = argValue("mode");
  if (mode) payload.mode = mode;
  const contextLimit = argValue("context-limit");
  if (contextLimit) payload.contextLimit = Number(contextLimit);
  const data = await request(
    "/api/sessions/" + encodeURIComponent(sessionId) + "/messages",
    { method: "POST", body: JSON.stringify(payload) },
  );
  print(data.runId);
}

async function cmdStream() {
  const [sessionId] = positional(2);
  if (!sessionId) {
    die(new Error("usage: prism stream <sessionId> [--after N]"));
    return;
  }
  const after = Number(argValue("after") ?? 0);
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());
  await streamEvents(
    sessionId,
    Number.isFinite(after) ? after : 0,
    (event) => print(event.type + " " + JSON.stringify(event.payload ?? {})),
    controller.signal,
  );
}

async function cmdApprove() {
  const [approvalId] = positional(2);
  const decision = flag("reject") ? "reject" : "approve";
  const reason = argValue("reason");
  if (!approvalId) {
    die(new Error("usage: prism approve <approvalId> [--reject] [--reason R]"));
    return;
  }
  const data = await request("/api/approvals/" + encodeURIComponent(approvalId), {
    method: "POST",
    body: JSON.stringify(reason ? { decision, reason } : { decision }),
  });
  print("resolved " + decision + " run=" + data.runId);
}

async function cmdCancel() {
  const [runId] = positional(2);
  if (!runId) {
    die(new Error("usage: prism cancel <runId>"));
    return;
  }
  await request("/api/runs/" + encodeURIComponent(runId) + "/cancel", {
    method: "POST",
    body: "{}",
  });
  print("cancelled " + runId);
}

async function cmdTools() {
  const data = await request("/api/tools");
  for (const tool of data.tools ?? []) {
    print(
      tool.name +
        (tool.requiresApproval ? " [approval]" : "") +
        (tool.readOnly ? " [read-only]" : "") +
        "  " +
        (tool.description ?? ""),
    );
  }
}

async function cmdContext() {
  const [sessionId] = positional(2);
  if (!sessionId) {
    die(new Error("usage: prism context <sessionId> [--limit N]"));
    return;
  }
  const limit = argValue("limit");
  const query = limit
    ? "?limit=" + encodeURIComponent(String(Number(limit)))
    : "";
  const data = await request(
    "/api/sessions/" + encodeURIComponent(sessionId) + "/context" + query,
  );
  print(JSON.stringify(data.context ?? data, null, 2));
}

function readLine(prompt) {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    let buffer = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline >= 0) {
        process.stdin.removeAllListeners("data");
        resolve(buffer.slice(0, newline).trim());
      }
    });
  });
}

async function cmdChat() {
  const message = positional(2).join(" ");
  if (!message) {
    die(
      new Error(
        "usage: prism chat <message> [--title T] [--permission-mode M] [--mode M]",
      ),
    );
    return;
  }
  const title = argValue("title");
  const session = await request("/api/sessions", {
    method: "POST",
    body: JSON.stringify(title ? { title } : {}),
  });
  print("session " + session.session.id);
  const run = await request(
    "/api/sessions/" + encodeURIComponent(session.session.id) + "/messages",
    { method: "POST", body: JSON.stringify({ content: message }) },
  );
  print("run " + run.runId);
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());
  await streamEvents(
    session.session.id,
    0,
    async (event) => {
      print(event.type + " " + JSON.stringify(event.payload ?? {}));
      if (event.type === "approval.requested") {
        const approval = event.payload?.approval ?? {};
        const answer = await readLine(
          "approve " + (approval.toolName ?? "tool") + "? [y/N] ",
        );
        const decision = answer.toLowerCase() === "y" ? "approve" : "reject";
        await request("/api/approvals/" + encodeURIComponent(approval.id), {
          method: "POST",
          body: JSON.stringify({ decision }),
        });
      }
    },
    controller.signal,
  );
}

function usage() {
  print(
    [
      "Prism CLI host v" + PRISM_VERSION,
      "",
      "usage: prism <command> [args] [options]",
      "",
      "commands:",
      "  health                          内核/模型/工作区状态",
      "  sessions                        列出会话（与 Web 端同一份）",
      "  new [--title T]                 新建会话，打印会话 id",
      "  send <sessionId> <message>       起一个 run，打印 runId",
      "  stream <sessionId> [--after N]   流式打印 SSE 事件",
      "  approve <approvalId> [--reject]  审批（可加 --reason）",
      "  cancel <runId>                   中断 run",
      "  tools                            列出工具元数据",
      "  context <sessionId> [--limit N]  上下文占用快照",
      "  chat <message>                   新会话 + 发送 + 流式 + 交互审批",
      "",
      "options:",
      "  --model M --permission-mode ask|read-only --mode code|work|design",
      "  --context-limit N --reasoning-effort low|medium|high",
      "",
      "env:",
      "  PRISM_BASE_URL (默认 http://127.0.0.1:18787)",
      "  PRISM_AUTH_TOKEN (可选 Bearer，桌面宿主场景)",
    ].join("\n"),
  );
}

const COMMANDS = {
  health: cmdHealth,
  sessions: cmdSessions,
  new: cmdNew,
  send: cmdSend,
  stream: cmdStream,
  approve: cmdApprove,
  cancel: cmdCancel,
  tools: cmdTools,
  context: cmdContext,
  chat: cmdChat,
};

const command = process.argv[2];
if (!command || flag("help") || flag("h")) {
  usage();
  process.exit(0);
}
const handler = COMMANDS[command];
if (!handler) {
  die(new Error("unknown command: " + command));
  process.exit(1);
}
try {
  await handler();
} catch (error) {
  die(error);
}
