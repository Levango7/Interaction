/**
 * http harness —— 黑盒腿。
 *
 * 用子进程起**真内核**（`agent/server/src/index.ts`，经 tsx 直跑源码，不评构建产物），
 * 然后只经 `docs/prism/CONTRACT.md` §2 冻结的 HTTP + SSE 契约驱动它。
 * 覆盖进程边界、端口回报、统一信封、SSE 按 seq 回放、鉴权缺省这些 inproc 腿测不到的东西。
 *
 * 零联网保证（三层）：
 *   ① 环境里**删掉** `AGENT_MODEL_API_KEY` / `AGENT_EXTERNAL_TOOL_URL` /
 *      `AGENT_SHELL_EXECUTOR_*`，并显式 `AGENT_MODEL_PROVIDER=fake`；
 *   ② 子进程用 `--import` 预加载 `no-egress.mjs`，任何非 loopback fetch 直接抛错并落日志；
 *   ③ 跑完读 `PRISM_EVAL_EGRESS_LOG`，非空即判失败。
 * 评测进程自己只连 127.0.0.1（loopback），不算出网。
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { kernelEntry, noEgressGuard, resolveTsxCli, serverRoot } from "./paths.mjs";
import { buildObservation } from "./observe.mjs";
import { readEgressLog } from "./no-egress.mjs";

const LISTEN_RE = /\[prism-agent\] listening on http:\/\/([^:/]+):(\d+)/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/* 默认鉴权后，黑盒 harness 自己从持久化文件读取 loopback token。 */
let harnessToken = null;

const ENV_TO_DELETE = [
  "AGENT_MODEL_API_KEY",
  "AGENT_MODEL_BASE_URL",
  "AGENT_MODEL_NAME",
  "AGENT_MODEL_PROVIDER",
  "AGENT_DEMO_MODEL",
  "AGENT_AUTH_TOKEN",
  "AGENT_AUTH_TOKEN_FILE",
  "AGENT_EXTERNAL_TOOL_URL",
  "AGENT_EXTERNAL_TOOL_TOKEN",
  "AGENT_SHELL_EXECUTOR_URL",
  "AGENT_SHELL_EXECUTOR_TOKEN",
  "AGENT_ALLOW_EXTERNAL_WORKSPACE",
  "AGENT_ALLOW_INSECURE_HTTP",
  "AGENT_HOST",
  "AGENT_PORT",
  "AGENT_DB",
  "AGENT_WORKSPACE",
  "AGENT_WEB_DIR",
];

export class KernelServer {
  constructor() {
    this.child = null;
    this.tmp = null;
    this.base = null;
    this.port = null;
    this.stdout = "";
    this.stderr = "";
    this.egressLog = null;
    this.notes = [];
  }

  async start() {
    this.tmp = await fs.mkdtemp(path.join(os.tmpdir(), "prism-eval-http-"));
    const workspaceBase = path.join(this.tmp, "workspaces");
    await fs.mkdir(workspaceBase, { recursive: true });
    this.egressLog = path.join(this.tmp, "egress.log");

    const env = { ...process.env };
    for (const key of ENV_TO_DELETE) delete env[key];
    Object.assign(env, {
      AGENT_HOST: "127.0.0.1",
      AGENT_PORT: "0",
      AGENT_WORKSPACE: workspaceBase,
      AGENT_DB: path.join(this.tmp, "agent.db"),
      AGENT_WEB_DIR: path.join(this.tmp, "no-web"),
      AGENT_MODEL_PROVIDER: "fake",
      AGENT_MAX_STEPS: "6",
      AGENT_MAX_CONTEXT_MESSAGES: "40",
      AGENT_CONTEXT_TOKEN_BUDGET: "12000",
      AGENT_MAX_TOOL_RESULT_CHARS: "40000",
      PRISM_EVAL_EGRESS_LOG: this.egressLog,
      NODE_OPTIONS:
        "--import=" + pathToFileURL(noEgressGuard).href +
        (process.env.NODE_OPTIONS ? " " + process.env.NODE_OPTIONS : ""),
    });

    this.child = spawn(process.execPath, [resolveTsxCli(), kernelEntry()], {
      cwd: serverRoot,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child.stdout.on("data", (chunk) => {
      this.stdout += String(chunk);
    });
    this.child.stderr.on("data", (chunk) => {
      this.stderr += String(chunk);
    });

    const deadline = Date.now() + 40_000;
    while (Date.now() < deadline) {
      const match = LISTEN_RE.exec(this.stdout);
      if (match) {
        this.port = Number(match[2]);
        this.base = "http://127.0.0.1:" + String(this.port);
        harnessToken = (
          await fs.readFile(path.join(this.tmp, ".agent-token"), "utf8")
        ).trim();
        return this;
      }
      if (this.child.exitCode !== null) break;
      await sleep(100);
    }
    throw new Error(
      "内核未在 40s 内回报端口。\nstdout=" + this.stdout.trim() + "\nstderr=" + this.stderr.trim(),
    );
  }

  /** 必须等子进程**真的退出**再删临时目录（Windows 上 SQLite 句柄会挡住 rm）。 */
  async stop() {
    if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
      const exited = new Promise((resolve) => this.child.once("exit", resolve));
      try {
        this.child.kill();
      } catch {
        /* 已退出 */
      }
      await Promise.race([exited, sleep(8_000)]);
      if (this.child.exitCode === null && this.child.signalCode === null) {
        this.notes.push("内核子进程 8s 内未退出，强制 kill");
        try {
          this.child.kill("SIGKILL");
        } catch {
          /* ignore */
        }
        await Promise.race([
          new Promise((resolve) => this.child.once("exit", resolve)),
          sleep(4_000),
        ]);
      }
    }
    if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
      this.notes.push("警告：内核子进程仍存活（僵尸风险）");
    }
    if (this.tmp) {
      try {
        await fs.rm(this.tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
      } catch {
        this.notes.push("临时目录清理失败：" + this.tmp);
      }
    }
  }

  egressAttempts() {
    return readEgressLog(this.egressLog);
  }
}

async function request(base, method, urlPath, body) {
  const init = {
    method,
    headers: harnessToken ? { authorization: "Bearer " + harnessToken } : {},
  };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const response = await fetch(base + urlPath, init);
  const text = await response.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { __raw: text };
  }
  return {
    status: response.status,
    body: parsed,
    errorCode: parsed && parsed.ok === false ? (parsed.error?.code ?? null) : null,
  };
}

/** 极简 SSE 读取器：只解析内核实际会发的 `id/event/data` 三行帧。 */
class SseStream {
  constructor(base, sessionId, after) {
    this.base = base;
    this.sessionId = sessionId;
    this.after = after;
    this.events = [];
    this.controller = new AbortController();
    this.done = false;
    this.error = null;
  }

  async open() {
    const response = await fetch(
      this.base + "/api/sessions/" + this.sessionId + "/events?after=" + String(this.after),
      {
        signal: this.controller.signal,
        headers: {
          accept: "text/event-stream",
          ...(harnessToken ? { authorization: "Bearer " + harnessToken } : {}),
        },
      },
    );
    if (!response.ok || !response.body) {
      throw new Error("SSE 打开失败：status=" + String(response.status));
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const pump = async () => {
      try {
        for (;;) {
          const read = await reader.read();
          if (read.done) break;
          buffer += decoder.decode(read.value, { stream: true });
          let boundary = buffer.indexOf("\n\n");
          while (boundary >= 0) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const parsed = parseFrame(frame);
            if (parsed) this.events.push(parsed);
            boundary = buffer.indexOf("\n\n");
          }
        }
      } catch (error) {
        if (!this.controller.signal.aborted) this.error = error;
      } finally {
        this.done = true;
      }
    };
    this.pump = pump();
    return this;
  }

  async close() {
    try {
      this.controller.abort();
    } catch {
      /* ignore */
    }
    await Promise.race([this.pump, sleep(1_000)]);
  }
}

function parseFrame(frame) {
  const lines = frame.split("\n");
  let id = null;
  let type = null;
  const dataLines = [];
  for (const line of lines) {
    if (line.startsWith(":")) continue;
    if (line.startsWith("id:")) id = Number(line.slice(3).trim());
    else if (line.startsWith("event:")) type = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }
  if (dataLines.length === 0) return null;
  let payload;
  let event;
  try {
    event = JSON.parse(dataLines.join("\n"));
    payload = event.payload ?? {};
  } catch {
    return null;
  }
  return {
    seq: Number.isFinite(id) ? id : Number(event?.seq ?? 0),
    type: type ?? String(event?.type ?? ""),
    runId: event?.runId ?? null,
    createdAt: Number(event?.createdAt ?? 0),
    payload,
  };
}

function slugOf(id) {
  return id.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 60);
}

async function applySetup(workspace, setup) {
  if (!setup) return;
  for (const dir of setup.dirs ?? []) {
    await fs.mkdir(path.join(workspace, dir), { recursive: true });
  }
  for (const file of setup.files ?? []) {
    const target = path.join(workspace, file.path);
    await fs.mkdir(path.dirname(target), { recursive: true });
    if (typeof file.base64 === "string") {
      await fs.writeFile(target, Buffer.from(file.base64, "base64"));
    } else if (file.fill) {
      const char = String(file.fill.char ?? "a");
      const bytes = Number(file.fill.bytes ?? 0);
      await fs.writeFile(target, char.repeat(Math.ceil(bytes / char.length)).slice(0, bytes), "utf8");
    } else if (file.repeat) {
      await fs.writeFile(
        target,
        String(file.repeat.text ?? "").repeat(Number(file.repeat.times ?? 1)),
        "utf8",
      );
    } else {
      await fs.writeFile(target, String(file.content ?? ""), "utf8");
    }
  }
}

async function readInspected(workspace, inspect) {
  const files = {};
  for (const rel of inspect ?? []) {
    try {
      const buffer = await fs.readFile(path.join(workspace, rel));
      files[rel] = { exists: true, bytes: buffer.length, content: buffer.toString("utf8") };
    } catch {
      files[rel] = { exists: false, bytes: null, content: null };
    }
  }
  return files;
}

function fillPlaceholders(text, vars) {
  return String(text).replace(/\{(\w+)\}/g, (whole, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : whole,
  );
}

async function driveRuns({ server, sessionId, caseDef, notes, vars }) {
  const runDefs = caseDef.runs ?? [
    {
      prompt: caseDef.prompt,
      runOptions: caseDef.runOptions,
      approvalPolicy: caseDef.approvalPolicy,
    },
  ];
  for (const runDef of runDefs) {
    const body = { content: runDef.prompt };
    if (runDef.runOptions?.permissionMode) body.permissionMode = runDef.runOptions.permissionMode;
    if (runDef.runOptions?.mode) body.mode = runDef.runOptions.mode;
    if (runDef.runOptions?.reasoningEffort) body.reasoningEffort = runDef.runOptions.reasoningEffort;
    if (typeof runDef.runOptions?.contextLimit === "number") {
      body.contextLimit = runDef.runOptions.contextLimit;
    }
    const started = await request(
      server.base,
      "POST",
      "/api/sessions/" + sessionId + "/messages",
      body,
    );
    if (started.status !== 202) {
      notes.push(
        "起 run 失败：status=" + String(started.status) + " body=" + JSON.stringify(started.body),
      );
      continue;
    }
    const runId = started.body?.data?.runId ?? null;
    vars.runId = runId;

    const policy = runDef.approvalPolicy ?? caseDef.approvalPolicy ?? [
      { decision: "approve" },
    ];
    const deadline = Date.now() + (caseDef.timeoutMs ?? 20_000);
    let policyIndex = 0;
    let waitingWithoutPending = 0;

    while (Date.now() < deadline) {
      const detail = await request(server.base, "GET", "/api/sessions/" + sessionId);
      const status = detail.body?.data?.session?.status;
      if (status === "waiting_approval") {
        const pending = (detail.body?.data?.approvals ?? []).filter(
          (item) => item.status === "pending" && item.runId === runId,
        );
        if (pending.length === 0) {
          waitingWithoutPending += 1;
          if (waitingWithoutPending > 200) {
            notes.push("waiting_approval 但无待决审批，放弃等待");
            break;
          }
          await sleep(15);
          continue;
        }
        waitingWithoutPending = 0;
        const entry = policy[Math.min(policyIndex, policy.length - 1)];
        policyIndex += 1;
        const target = pending[0];
        vars.approvalId = target.id;
        if (entry.decision === "cancel") {
          await request(server.base, "POST", "/api/runs/" + String(runId) + "/cancel", {});
          await sleep(20);
          continue;
        }
        if (entry.decision === "none") {
          await sleep(25);
          continue;
        }
        const payload = { decision: entry.decision === "approve" ? "approve" : "reject" };
        if (entry.reason) payload.reason = entry.reason;
        await request(server.base, "POST", "/api/approvals/" + target.id, payload);
        continue;
      }
      if (status === "idle" || status === "failed" || status === "cancelled") break;
      await sleep(10);
    }
  }
}

async function runHttpSteps({ server, caseDef, vars, http }) {
  for (const step of caseDef.httpSteps ?? []) {
    const urlPath = fillPlaceholders(step.path, vars);
    if (step.sse === true) {
      const after = Number(fillPlaceholders(String(step.after ?? 0), vars));
      const stream = new SseStream(server.base, vars.sessionId, after);
      await stream.open();
      const deadline = Date.now() + Number(step.timeoutMs ?? 4_000);
      while (Date.now() < deadline) {
        if (step.waitForType && stream.events.some((event) => event.type === step.waitForType)) break;
        if (
          typeof step.waitForCount === "number" &&
          stream.events.length >= step.waitForCount
        ) {
          break;
        }
        await sleep(25);
      }
      await sleep(Number(step.idleMs ?? 0));
      const seen = stream.events.length;
      await stream.close();
      http.push({
        label: step.label ?? urlPath,
        sse: true,
        status: 200,
        errorCode: null,
        body: { sse: true, after, events: seen },
        sseEvents: seen,
        sseTypes: stream.events.map((event) => event.type),
      });
      continue;
    }
    const body =
      step.body === undefined || step.body === null
        ? undefined
        : JSON.parse(fillPlaceholders(JSON.stringify(step.body), vars));
    const result = await request(server.base, step.method ?? "GET", urlPath, body);
    http.push({
      label: step.label ?? urlPath,
      status: result.status,
      errorCode: result.errorCode,
      body: result.body,
    });
    /* capture：把响应里的值存进 vars，供后续步骤做占位符替换。 */
    for (const [name, dotted] of Object.entries(step.capture ?? {})) {
      const value = String(dotted)
        .split(".")
        .reduce((acc, key) => (acc === null || acc === undefined ? acc : acc[key]), result.body);
      if (value !== null && value !== undefined) vars[name] = value;
    }
  }
}

export async function runHttpCase(caseDef, server) {
  const notes = [];
  const http = [];
  const workspace = path.join(server.tmp, "workspaces", slugOf(caseDef.id));
  await fs.mkdir(workspace, { recursive: true });
  await applySetup(workspace, caseDef.setup);

  const projectRes = await request(server.base, "POST", "/api/projects", {
    name: slugOf(caseDef.id),
    workspaceRoot: workspace,
  });
  if (projectRes.status !== 201) {
    throw new Error("建项目失败：" + JSON.stringify(projectRes.body));
  }
  const projectId = projectRes.body?.data?.project?.id ?? null;
  const workspaceId = projectRes.body?.data?.workspace?.id ?? null;

  const sessionRes = await request(server.base, "POST", "/api/sessions", { workspaceId });
  if (sessionRes.status !== 201) {
    throw new Error("建会话失败：" + JSON.stringify(sessionRes.body));
  }
  const sessionId = sessionRes.body?.data?.session?.id;
  const vars = { projectId, workspaceId, sessionId, runId: null, approvalId: null };

  let stream = null;
  const hasRuns = Boolean(caseDef.runs) || typeof caseDef.prompt === "string";
  if (hasRuns) {
    stream = await new SseStream(server.base, sessionId, 0).open();
    await driveRuns({ server, sessionId, caseDef, notes, vars });
    /* 给 SSE 一点时间把最后几帧送到（loopback 上通常已完成）。 */
    await sleep(120);
  }

  if (caseDef.httpSteps) {
    await runHttpSteps({ server, caseDef, vars, http });
  }

  const events = stream ? stream.events.slice() : [];
  if (stream) await stream.close();

  const detail = await request(server.base, "GET", "/api/sessions/" + sessionId);
  const contextRes = await request(server.base, "GET", "/api/sessions/" + sessionId + "/context");

  const raw = {
    harness: "http",
    model: "fake",
    sessionStatus: detail.body?.data?.session?.status ?? null,
    events,
    messages: detail.body?.data?.messages ?? [],
    approvals: detail.body?.data?.approvals ?? [],
    planSteps: detail.body?.data?.plan?.steps ?? [],
    contextSnapshot: contextRes.body?.data?.context ?? null,
    files: await readInspected(workspace, caseDef.inspect),
    modelRequests: [],
    http,
    egress: server.egressAttempts(),
  };

  const observation = buildObservation(raw);
  observation.notes = notes;
  observation.workspace = workspace;
  return observation;
}
