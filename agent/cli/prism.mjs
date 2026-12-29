#!/usr/bin/env node
// Prism CLI host —— 通过与 Web 端**同一套** HTTP/SSE 契约驱动内核。
// 客户端实现见 ./lib/client.mjs（冒烟脚本也复用它，不写第二套逻辑）。
// 契约见 docs/prism/CONTRACT.md §2。

import process from "node:process";
import { ApiError, request, streamEvents } from "./lib/client.mjs";
import {
  buildSendPayload,
  parseCliArgs,
  parseNonNegativeInt,
} from "./lib/args.mjs";

const PRISM_VERSION = "0.1.0";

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

async function cmdNew(args) {
  const title = args.options.title;
  const data = await request("/api/sessions", {
    method: "POST",
    body: JSON.stringify(title ? { title } : {}),
  });
  print(data.session.id);
}

async function cmdSend(args) {
  const [sessionId, ...rest] = args.positionals;
  const message = rest.join(" ");
  if (!sessionId || !message) {
    die(
      new Error(
        "usage: prism send <sessionId> <message> [--model M] [--permission-mode ask|read-only|plan|acceptEdits] [--mode code|work|design]",
      ),
    );
    return;
  }
  const payload = buildSendPayload(message, args.options);
  const data = await request(
    "/api/sessions/" + encodeURIComponent(sessionId) + "/messages",
    { method: "POST", body: JSON.stringify(payload) },
  );
  print(data.runId);
}

async function cmdStream(args) {
  const [sessionId] = args.positionals;
  if (!sessionId) {
    die(new Error("usage: prism stream <sessionId> [--after N]"));
    return;
  }
  const after =
    args.options.after === undefined
      ? 0
      : parseNonNegativeInt(args.options.after, "after");
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());
  await streamEvents(
    sessionId,
    after,
    (event) => print(event.type + " " + JSON.stringify(event.payload ?? {})),
    controller.signal,
  );
}

async function cmdApprove(args) {
  const [approvalId] = args.positionals;
  const decision = args.flags.has("reject") ? "reject" : "approve";
  const reason = args.options.reason;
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

async function cmdCancel(args) {
  const [runId] = args.positionals;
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

async function cmdContext(args) {
  const [sessionId] = args.positionals;
  if (!sessionId) {
    die(new Error("usage: prism context <sessionId> [--limit N]"));
    return;
  }
  const limit =
    args.options.limit === undefined
      ? undefined
      : parseNonNegativeInt(args.options.limit, "limit");
  const query =
    limit === undefined ? "" : "?limit=" + encodeURIComponent(String(limit));
  const data = await request(
    "/api/sessions/" + encodeURIComponent(sessionId) + "/context" + query,
  );
  print(JSON.stringify(data.context ?? data, null, 2));
}

function readLine(prompt) {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    if (process.stdin.readableEnded) {
      resolve(null);
      return;
    }
    let buffer = "";
    const finish = (value) => {
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.pause();
      resolve(value);
    };
    const onData = (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline >= 0) finish(buffer.slice(0, newline).trim());
    };
    const onEnd = () => finish(null);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", onData);
    process.stdin.on("end", onEnd);
    process.stdin.resume();
  });
}

const TERMINAL_EVENTS = new Set([
  "run.completed",
  "run.failed",
  "run.cancelled",
]);

async function cmdChat(args) {
  const message = args.positionals.join(" ");
  if (!message) {
    die(
      new Error(
        "usage: prism chat <message> [--title T] [--permission-mode M] [--mode M]",
      ),
    );
    return;
  }
  const title = args.options.title;
  const session = await request("/api/sessions", {
    method: "POST",
    body: JSON.stringify(title ? { title } : {}),
  });
  print("session " + session.session.id);
  // 与 send 共用同一份请求体构造：帮助里承诺的选项不能在 chat 上静默失效。
  const run = await request(
    "/api/sessions/" + encodeURIComponent(session.session.id) + "/messages",
    { method: "POST", body: JSON.stringify(buildSendPayload(message, args.options)) },
  );
  print("run " + run.runId);
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());
  let terminal = null;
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
        // stdin 关闭（管道/EOF）不等于同意：按拒绝处理，不能让 CLI 永久挂起。
        const decision =
          typeof answer === "string" && answer.toLowerCase() === "y"
            ? "approve"
            : "reject";
        if (approval.id) {
          await request("/api/approvals/" + encodeURIComponent(approval.id), {
            method: "POST",
            body: JSON.stringify({ decision }),
          });
        }
      }
      if (
        TERMINAL_EVENTS.has(event.type) &&
        event.payload?.runId === run.runId
      ) {
        terminal = event.type;
      }
    },
    controller.signal,
    { stopWhen: () => terminal !== null },
  );
  if (terminal === "run.failed" || terminal === "run.cancelled") {
    process.exitCode = 1;
  }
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
      "  stream <sessionId> [--after N]   跟随 SSE 事件（Ctrl+C 退出）",
      "  approve <approvalId> [--reject]  审批（可加 --reason）",
      "  cancel <runId>                   中断 run",
      "  tools                            列出工具元数据",
      "  context <sessionId> [--limit N]  上下文占用快照",
      "  chat <message>                   新会话 + 发送 + 跟随到 run 终态（交互审批）",
      "",
      "options:",
      "  --model M --permission-mode ask|read-only|plan|acceptEdits --mode code|work|design",
      "  --context-limit N --reasoning-effort low|medium|high",
      "",
      "env:",
      "  PRISM_BASE_URL (默认 http://127.0.0.1:18787)",
      "  PRISM_AUTH_TOKEN (Bearer；loopback 默认 token 见内核的 .agent-token 或首次启动日志)",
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
if (!command || command === "--help" || command === "-h") {
  usage();
  process.exit(0);
}
const handler = COMMANDS[command];
if (!handler) {
  die(new Error("unknown command: " + command));
  process.exit(1);
}
try {
  const args = parseCliArgs(process.argv.slice(3));
  if (args.flags.has("help")) {
    usage();
  } else {
    await handler(args);
  }
} catch (error) {
  die(error);
}
