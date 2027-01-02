import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { ensureLoopbackAuthToken } from "./auth-token.js";
import { contextSummaryView } from "./context-summary-view.js";
import { RateLimiter } from "./rate-limit.js";
import { EventBus } from "./events.js";
import { AgentKernel, KernelError } from "./kernel.js";
import { FakeModel, OpenAIModel } from "./model.js";
import { estimateCost } from "./pricing.js";
import { buildSystemPrompt } from "./prompts.js";
import { AgentStore } from "./store.js";
import { ToolRegistry } from "./tool-registry.js";
import { createShellTool } from "./shell-tool.js";
import { runCodeTool } from "./run-code-tool.js";
import { createWebTools } from "./web-tools.js";
import { GitRepository, isGitProvider } from "./git-providers.js";
import { GitWorkspaceError, GitWorkspaceService } from "./git-workspace.js";
import { HttpExternalToolTransport } from "./external-tools.js";
import { relativePath, resolveReadable } from "./path-safety.js";
import { readWorkspaceFilePreview } from "./workspace-preview.js";
import { workspaceRootPolicy as evaluateWorkspaceRoot } from "./workspace-policy.js";
import {
  WorkspaceChangeError,
  revertWorkspaceChange,
} from "./workspace-changes.js";
import {
  McpServerInputError,
  envMcpServers,
  mcpConfigFromRecord,
  parseMcpServerCreate,
  parseMcpServerPatch,
} from "./mcp-servers.js";
import { describeTools, isPermissionMode } from "./permission-policy.js";
import { AUDIT_SESSION_ID } from "./types.js";
import type { ContentPart, ModelClient, PermissionMode } from "./types.js";

const config = loadConfig();
/* loopback 默认鉴权：未显式设置 AGENT_AUTH_TOKEN 时自动生成/复用持久化随机令牌。
   显式 env 优先；非 loopback 已在 loadConfig 里强制要求显式 token。 */
if (config.isLoopback && !config.authToken) {
  const ensured = ensureLoopbackAuthToken(
    config.dbPath,
    process.env.AGENT_AUTH_TOKEN_FILE?.trim() || undefined,
  );
  config.authToken = ensured.token;
  config.authTokenFile = ensured.file;
  config.authTokenGenerated = ensured.generated;
}
const rateLimiter = new RateLimiter({
  maxRequests: config.rateLimit.maxRequests,
  windowMs: config.rateLimit.windowMs,
});
const store = new AgentStore(config.dbPath, config.workspaceRoot);
const recovered = store.recoverInterruptedRuns();
if (recovered.running || recovered.waiting) {
  console.warn(
    "[prism-agent] recovered sessions: running->failed=" +
      String(recovered.running) +
      " waiting->failed=" +
      String(recovered.waiting),
  );
}
const bus = new EventBus();
const tools = new ToolRegistry();
if (config.runCodeEnabled) {
  tools.register(runCodeTool);
}
/* 云端代码托管连接：token 只存进程内存，重启失效（桌面端另行 safeStorage 回填）。 */
const gitRepos = new GitRepository();
/* 联网工具（web_search / web_fetch）：通用能力，默认注册；SSRF 防护内置。 */
for (const tool of createWebTools(config.web)) {
  tools.register(tool);
}
if (config.shellExecutor) {
  tools.register(createShellTool(config.shellExecutor));
  console.log("[prism-agent] shell executor enabled: " + config.shellExecutor.url);
}

/* ---------- 外部工具（宿主提供） ---------- *
 * 场景：宿主（例如桌面端里的工坊页面）自己实现了某项能力 —— 工坊的 29 个场景工具
 * 就在页面里、���作的是页面自己的 localStorage。把它们登记给内核，
 * 内核就能直接调用，**用户的数据不必迁移，工具也不必重写**。
 * 宿主不可达不是致命错误：先用内置工具跑起来，之后周期性重试。 */
const externalTransport = config.externalToolUrl
  ? new HttpExternalToolTransport({
      baseUrl: config.externalToolUrl,
      token: config.externalToolToken ?? "",
    })
  : null;

async function refreshExternalTools(): Promise<void> {
  if (!externalTransport) return;
  try {
    const specs = await externalTransport.listSpecs();
    const rejected = tools.setExternal(specs, externalTransport);
    if (rejected.length) {
      console.warn(
        "[prism-agent] external tools rejected (builtin name collision): " +
          rejected.join(", "),
      );
    }
    if (specs.length) {
      console.log("[prism-agent] external tools: " + specs.map((s) => s.name).join(", "));
    }
  } catch (error) {
    console.warn(
      "[prism-agent] external tools unavailable: " +
        (error instanceof Error ? error.message : String(error)),
    );
  }
}

const models: ModelClient[] = [];
if (config.model.provider === "openai" && config.model.apiKey) {
  models.push(
    new OpenAIModel({
      baseUrl: config.model.baseUrl,
      apiKey: config.model.apiKey,
      model: config.model.name,
      temperature: config.model.temperature,
      timeoutMs: config.model.timeoutMs,
      minIntervalMs: config.model.minIntervalMs,
    }),
  );
}
for (const extra of config.extraModels ?? []) {
  if (
    config.model.provider === "openai" &&
    config.model.apiKey &&
    extra.name === config.model.name
  ) {
    throw new Error(
      "AGENT_MODELS entry duplicates primary model name: " + extra.name,
    );
  }
  models.push(
    new OpenAIModel({
      baseUrl: extra.baseUrl,
      apiKey: extra.apiKey,
      model: extra.name,
      temperature: extra.temperature,
      timeoutMs: extra.timeoutMs,
      minIntervalMs: extra.minIntervalMs,
    }),
  );
}
models.push(new FakeModel());
const model = models[0];
if (!model) throw new Error("no model configured");
const defaultModel: ModelClient = model;
const verifierModel = config.verifierModel
  ? models.find((item) => item.name === config.verifierModel)
  : undefined;
if (config.verifierModel && !verifierModel) {
  console.warn(
    "[prism-agent] AGENT_VERIFIER_MODEL 未匹配到已配置的模型：" +
      config.verifierModel,
  );
}

const envMcpServerList = envMcpServers(config.mcpServers);
const envMcpNames = new Set(envMcpServerList.map((server) => server.name));
const combinedMcpServers = [
  ...envMcpServerList,
  ...store
    .listMcpServers()
    .filter((record) => record.enabled)
    .map((record) => mcpConfigFromRecord(record)),
];

const kernel = new AgentKernel({
  store,
  bus,
  tools,
  models,
  defaultModel: defaultModel.name,
  workspaceRoot: config.workspaceRoot,
  systemPrompt: buildSystemPrompt({
    workspaceRoot: config.workspaceRoot,
    modelName: defaultModel.name,
    shellEnabled: Boolean(config.shellExecutor),
    runCodeEnabled: config.runCodeEnabled,
  }),
  maxSteps: config.maxSteps,
  maxContextMessages: config.maxContextMessages,
  maxConcurrent: config.maxConcurrent,
  ...(combinedMcpServers.length > 0 ? { mcpServers: combinedMcpServers } : {}),
  contextTokenBudget: config.contextTokenBudget,
  maxToolResultChars: config.maxToolResultChars,
  maxRunDurationMs: config.maxRunDurationMs,
  ...(config.maxCost !== undefined ? { maxCost: config.maxCost } : {}),
  ...(config.circuitBreaker ? { circuitBreaker: config.circuitBreaker } : {}),
  schedule: config.schedule,
  ...(verifierModel ? { verifier: { model: verifierModel } } : {}),
  ...(config.autoResume ? { autoResume: config.autoResume } : {}),
  ...(config.model.pricing ? { pricing: config.model.pricing } : {}),
  ...(config.hooks.length > 0 ? { hooks: config.hooks } : {}),
  ...(config.requireStepEvidence ? { requireStepEvidence: true } : {}),
  ...(config.requireStepDoneWhen ? { requireStepDoneWhen: true } : {}),
  audit,
});

type McpServerView = {
  name: string;
  transport: "stdio" | "http";
  source: "env" | "store";
  command?: string;
  args?: string[];
  url?: string;
  tokenSet: boolean;
  timeoutMs?: number;
  enabled: boolean;
  connected: boolean;
  tools: string[];
  error?: string;
};

/** MCP 管理视图：env 配置（只读）+ 持久化配置（可编辑），合并内核运行状态。 */
function mcpServerViews(): McpServerView[] {
  const statusByName = new Map(
    kernel.listMcpServerStatus().map((status) => [status.name, status]),
  );
  const views: McpServerView[] = [];
  for (const server of envMcpServerList) {
    const status = statusByName.get(server.name);
    views.push({
      name: server.name,
      transport: server.transport,
      source: "env",
      ...(server.command ? { command: server.command } : {}),
      ...(server.args?.length ? { args: [...server.args] } : {}),
      ...(server.url ? { url: server.url } : {}),
      tokenSet: Boolean(server.token),
      ...(typeof server.timeoutMs === "number"
        ? { timeoutMs: server.timeoutMs }
        : {}),
      enabled: true,
      connected: status?.connected ?? false,
      tools: status?.tools ?? [],
      ...(status?.error ? { error: status.error } : {}),
    });
  }
  for (const record of store.listMcpServers()) {
    const status = statusByName.get(record.name);
    views.push({
      name: record.name,
      transport: record.transport,
      source: "store",
      ...(record.command ? { command: record.command } : {}),
      ...(record.args.length ? { args: [...record.args] } : {}),
      ...(record.url ? { url: record.url } : {}),
      tokenSet: Boolean(record.token),
      ...(record.timeoutMs !== null ? { timeoutMs: record.timeoutMs } : {}),
      enabled: record.enabled,
      connected: status?.connected ?? false,
      tools: status?.tools ?? [],
      ...(status?.error ? { error: status.error } : {}),
    });
  }
  return views;
}

async function applyStoredMcpServer(name: string): Promise<void> {
  const record = store.getMcpServer(name);
  if (!record || !record.enabled) {
    kernel.removeMcpServer(name);
    return;
  }
  await kernel.reloadMcpServer(name, mcpConfigFromRecord(record));
}

function decodePathSegment(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// Web 界面目录：默认按「内核 dist 与 web 平级」的相对布局找（仓库内与 npm 包通用），
// 但**允许用 AGENT_WEB_DIR 覆盖**——桌面端把内核与界面打进不同目录（resources/kernel
// 与 web/dist），靠相对路径推断会错位，改用显式环境变量更可靠。
const webDist = process.env.AGENT_WEB_DIR
  ? path.resolve(process.env.AGENT_WEB_DIR)
  : path.resolve(fileURLToPath(new URL("../../web/dist", import.meta.url)));
const startedAt = Date.now();

function sendJson(
  response: http.ServerResponse,
  status: number,
  payload: Record<string, unknown>,
): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
  });
  response.end(body);
}

function sendOk(response: http.ServerResponse, data: unknown, status = 200): void {
  sendJson(response, status, { ok: true, data });
}

function sendError(
  response: http.ServerResponse,
  status: number,
  code: string,
  message: string,
  details?: unknown,
): void {
  sendJson(response, status, {
    ok: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  });
}

async function readBody(
  request: http.IncomingMessage,
  limit: number,
): Promise<unknown> {
  const contentType = String(request.headers["content-type"] ?? "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    throw new KernelError("content-type must be application/json", 415, "unsupported_media_type");
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > limit) {
      throw new KernelError("request body is too large", 413, "body_too_large");
    }
    chunks.push(buffer);
  }
  if (bytes === 0) return {};
  const text = Buffer.concat(chunks).toString("utf8");
  try {
    return JSON.parse(text);
  } catch {
    throw new KernelError("invalid JSON body", 400, "invalid_json");
  }
}

function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new KernelError("body must be a JSON object", 400, "invalid_body");
  }
  return value as Record<string, unknown>;
}

function corsHeaders(request: http.IncomingMessage): Record<string, string> {
  const origin = request.headers.origin;
  if (!origin) return {};
  if (!config.uiOrigins.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

function authorized(request: http.IncomingMessage): boolean {
  if (!config.authToken) return true;
  const header = request.headers.authorization ?? "";
  const expected = Buffer.from("Bearer " + config.authToken);
  const actual = Buffer.from(header);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

function hostNameOf(hostHeader: string): string {
  const value = hostHeader.trim().toLowerCase();
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    return end > 0 ? value.slice(1, end) : value;
  }
  return value.split(":")[0] ?? value;
}

function hostAllowed(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  return config.allowedHosts.includes(hostNameOf(hostHeader));
}

function originAllowed(
  origin: string | undefined,
  hostHeader: string | undefined,
): boolean {
  if (!origin) return true;
  if (config.uiOrigins.includes(origin)) return true;
  if (!hostHeader) return false;
  try {
    return new URL(origin).host.toLowerCase() === hostHeader.toLowerCase();
  } catch {
    return false;
  }
}

function eventFrame(event: { seq: number; type: string; payload: unknown }): string {
  return (
    "id: " +
    String(event.seq) +
    "\nevent: " +
    event.type +
    "\ndata: " +
    JSON.stringify(event) +
    "\n\n"
  );
}

function contentLengthOf(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

/**
 * 工作区根路径策略 —— 判定逻辑在 workspace-policy.ts（可单测），这里只做配置接线。
 */
function workspaceRootPolicy(root: string): {
  allowed: boolean;
  external: boolean;
  reason: string;
} {
  return evaluateWorkspaceRoot(root, {
    base: config.workspaceRoot,
    isLoopback: config.isLoopback,
    allowExternal: config.allowExternalWorkspace,
  });
}

/** 审计事件落库：挂在保留 session id 下，不混进任何会话的事件流。 */
function audit(type: string, payload: Record<string, unknown>): void {
  const event = store.addEvent(AUDIT_SESSION_ID, undefined, "audit.log", {
    type,
    ...payload,
  });
  bus.emit(event);
  console.warn("[prism-agent][audit] " + type + " " + JSON.stringify(payload));
}

const gitWorkspaces = new GitWorkspaceService({
  store,
  workspaceRoot: config.workspaceRoot,
  ...(config.shellExecutor ? { executor: config.shellExecutor } : {}),
  gitRepos,
  audit,
});

async function serveStatic(
  requestPath: string,
  response: http.ServerResponse,
): Promise<boolean> {
  if (!fs.existsSync(webDist)) return false;
  let decoded = requestPath;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return false;
  }
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const target = path.resolve(webDist, relative);
  if (target !== webDist && !target.startsWith(webDist + path.sep)) return false;

  let file = target;
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat || !stat.isFile()) {
    file = path.join(webDist, "index.html");
    const fallback = await fsp.stat(file).catch(() => null);
    if (!fallback || !fallback.isFile()) return false;
  }

  const realDist = await fsp.realpath(webDist).catch(() => null);
  const realFile = await fsp.realpath(file).catch(() => null);
  if (!realDist || !realFile) return false;
  if (realFile !== realDist && !realFile.startsWith(realDist + path.sep)) {
    return false;
  }

  const ext = path.extname(file).toLowerCase();
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
  };
  response.writeHead(200, {
    "content-type": types[ext] ?? "application/octet-stream",
    "content-length": contentLengthOf(file),
    "cache-control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    ...(ext === ".html"
      ? {
          "content-security-policy":
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        }
      : {}),
  });
  fs.createReadStream(file).pipe(response);
  return true;
}

async function route(
  request: http.IncomingMessage,
  response: http.ServerResponse,
): Promise<void> {
  const url = new URL(request.url ?? "/", "http://localhost");
  const method = request.method ?? "GET";
  const pathname = url.pathname;

  for (const [key, value] of Object.entries(corsHeaders(request))) {
    response.setHeader(key, value);
  }
  if (method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }

  if (!hostAllowed(request.headers.host)) {
    sendError(response, 403, "host_not_allowed", "host is not allowed");
    return;
  }

  if (
    method !== "GET" &&
    method !== "HEAD" &&
    !originAllowed(request.headers.origin, request.headers.host)
  ) {
    sendError(response, 403, "origin_not_allowed", "origin is not allowed");
    return;
  }

  if (!pathname.startsWith("/api/")) {
    if (await serveStatic(pathname, response)) return;
    if (pathname === "/") {
      sendOk(response, {
        name: "prism-agent",
        message: "UI dev server is expected at http://localhost:5173",
      });
      return;
    }
    sendError(response, 404, "not_found", "not found");
    return;
  }

  /* API 限流（按对端地址，不信任可伪造的转发头）：固定窗口，超限 429 + Retry-After。 */
  const rate = rateLimiter.check(request.socket.remoteAddress ?? "unknown");
  if (!rate.allowed) {
    response.setHeader("retry-after", String(rate.retryAfterSeconds));
    sendError(response, 429, "rate_limited", "too many requests");
    return;
  }

  if (pathname === "/api/health") {
    sendOk(response, {
      name: "prism-agent",
      version: config.version,
      model: { name: defaultModel.name, demo: defaultModel.isDemo },
      defaultModel: kernel.defaultModelName,
      models: kernel.modelsInfo(),
      provider: {
        id: config.model.provider,
        label: config.model.provider === "openai" ? "OpenAI 兼容" : "本地演示",
      },
      providers: [
        {
          id: "openai",
          label: "OpenAI 兼容",
          active: config.model.provider === "openai",
        },
        {
          id: "fake",
          label: "本地演示",
          active: config.model.provider === "fake",
        },
      ],
      workspace: path.basename(config.workspaceRoot),
      shell: { enabled: Boolean(config.shellExecutor) },
      hooks: { enabled: config.hooks.length > 0, count: config.hooks.length },
      uptimeMs: Date.now() - startedAt,
    });
    return;
  }

  if (!authorized(request)) {
    sendError(response, 401, "unauthorized", "missing or invalid bearer token");
    return;
  }

  // 跨会话用量聚合。读库异常一律 500，不降级成假 0（DL-O27）。
  if (pathname === "/api/usage/summary" && method === "GET") {
    try {
      const aggregate = store.getUsageAggregate();
      const hasUsage = aggregate.modelCalls > 0;
      // 金额现场重算、不落库；未配/半配单价或空表时整个 cost 字段不出现。
      const cost = hasUsage
        ? estimateCost(
            {
              inputTokens: aggregate.inputTokens,
              outputTokens: aggregate.outputTokens,
            },
            config.model.pricing,
          )
        : undefined;
      sendOk(response, {
        summary: {
          hasUsage,
          inputTokens: aggregate.inputTokens,
          outputTokens: aggregate.outputTokens,
          totalTokens: aggregate.totalTokens,
          modelCalls: aggregate.modelCalls,
          ...(cost ? { cost } : {}),
        },
      });
    } catch (error) {
      // 只记错误摘要，不打印请求体/凭据/token。
      console.warn("[prism-agent] usage summary failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      sendError(response, 500, "internal_error", "failed to read usage summary");
    }
    return;
  }

  if (pathname === "/api/sessions" && method === "GET") {
    sendOk(response, { sessions: store.listSessions() });
    return;
  }

  if (pathname === "/api/sessions" && method === "POST") {
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    const title = typeof body.title === "string" ? body.title : undefined;
    const workspaceId =
      typeof body.workspaceId === "string"
        ? body.workspaceId
        : store.defaultWorkspaceId;
    const workspace = store.getWorkspace(workspaceId);
    if (!workspace) {
      sendError(response, 400, "bad_request", "workspace not found");
      return;
    }
    const session = store.createSession({
      ...(title ? { title } : {}),
      model: defaultModel.name,
      projectId: workspace.projectId,
      workspaceId: workspace.id,
      workspace: workspace.root,
      scope: "local",
    });
    sendOk(response, { session }, 201);
    return;
  }

  if (pathname === "/api/export" && method === "GET") {
    const backup = store.exportBackup();
    audit("export.created", {
      sessions: backup.sessions.length,
      messages: backup.messages.length,
      tasks: backup.tasks.length,
      memories: backup.memories.length,
      notes: backup.notes.length,
    });
    sendOk(response, backup);
    return;
  }

  if (pathname === "/api/audit" && method === "GET") {
    const limit = Number(url.searchParams.get("limit") ?? "100");
    const capped = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 500) : 100;
    // 取**最新** capped 条：listEvents 是「seq > after」升序，所以 from 要倒推。
    const last = store.lastEventSeq(AUDIT_SESSION_ID);
    const from = Math.max(0, last - capped);
    const events = store.listEvents(AUDIT_SESSION_ID, from, capped);
    sendOk(response, { events, total: last });
    return;
  }

  if (pathname === "/api/tools" && method === "GET") {
    /* P0-B2：发布工具事实 + 按模式预导出的派生结果，前端不重算策略。 */
    sendOk(response, { tools: describeTools(tools.list()) });
    return;
  }

  if (pathname === "/api/mcp/servers" && method === "GET") {
    sendOk(response, { servers: mcpServerViews() });
    return;
  }

  if (pathname === "/api/mcp/servers" && method === "POST") {
    try {
      const body = objectBody(await readBody(request, config.bodyLimitBytes));
      const existingNames = new Set<string>([
        ...envMcpNames,
        ...store.listMcpServers().map((server) => server.name),
      ]);
      const input = parseMcpServerCreate(body, existingNames);
      const record = store.saveMcpServer(input);
      await applyStoredMcpServer(record.name);
      audit("mcp.server_added", {
        name: record.name,
        transport: record.transport,
      });
      sendOk(
        response,
        { server: mcpServerViews().find((item) => item.name === record.name) },
        201,
      );
    } catch (error) {
      if (error instanceof McpServerInputError) {
        sendError(response, error.status, error.code, error.message);
        return;
      }
      throw error;
    }
    return;
  }

  const mcpReconnectMatch = pathname.match(
    /^\/api\/mcp\/servers\/([^/]+)\/reconnect$/,
  );
  if (mcpReconnectMatch && method === "POST") {
    const name = decodePathSegment(mcpReconnectMatch[1]);
    const stored = store.getMcpServer(name);
    const envServer = envMcpServerList.find((server) => server.name === name);
    if (!stored && !envServer) {
      sendError(response, 404, "mcp_server_not_found", "MCP server not found");
      return;
    }
    if (stored && !stored.enabled) {
      sendError(
        response,
        409,
        "mcp_server_disabled",
        "enable the MCP server before reconnecting",
      );
      return;
    }
    if (stored) await applyStoredMcpServer(name);
    else if (envServer) await kernel.reloadMcpServer(name, envServer);
    audit("mcp.server_reconnected", { name });
    sendOk(response, {
      server: mcpServerViews().find((item) => item.name === name),
    });
    return;
  }

  const mcpServerMatch = pathname.match(/^\/api\/mcp\/servers\/([^/]+)$/);
  if (mcpServerMatch) {
    const name = decodePathSegment(mcpServerMatch[1]);
    if (method === "PATCH") {
      const existing = store.getMcpServer(name);
      if (!existing) {
        if (envMcpNames.has(name)) {
          sendError(
            response,
            409,
            "mcp_server_readonly",
            "env-configured MCP server is read-only",
          );
        } else {
          sendError(response, 404, "mcp_server_not_found", "MCP server not found");
        }
        return;
      }
      try {
        const body = objectBody(await readBody(request, config.bodyLimitBytes));
        const patch = parseMcpServerPatch(existing, body);
        const record = store.saveMcpServer(patch);
        await applyStoredMcpServer(record.name);
        audit("mcp.server_updated", {
          name: record.name,
          transport: record.transport,
          enabled: record.enabled,
        });
        sendOk(response, {
          server: mcpServerViews().find((item) => item.name === record.name),
        });
      } catch (error) {
        if (error instanceof McpServerInputError) {
          sendError(response, error.status, error.code, error.message);
          return;
        }
        throw error;
      }
      return;
    }
    if (method === "DELETE") {
      if (envMcpNames.has(name)) {
        sendError(
          response,
          409,
          "mcp_server_readonly",
          "env-configured MCP server is read-only",
        );
        return;
      }
      const deleted = store.deleteMcpServer(name);
      if (!deleted) {
        sendError(response, 404, "mcp_server_not_found", "MCP server not found");
        return;
      }
      kernel.removeMcpServer(name);
      audit("mcp.server_removed", { name });
      sendOk(response, { deleted: true });
      return;
    }
  }

  if (pathname === "/api/memories" && method === "GET") {
    const requested = Number(url.searchParams.get("limit") ?? "");
    const limit =
      Number.isFinite(requested) && requested > 0
        ? Math.min(Math.floor(requested), 500)
        : 100;
    sendOk(response, { memories: store.listAllMemories(limit) });
    return;
  }

  const memoryMatch = pathname.match(/^\/api\/memories\/([^/]+)$/);
  if (memoryMatch && method === "DELETE") {
    const memoryId = memoryMatch[1];
    if (!memoryId) {
      sendError(response, 400, "bad_request", "missing memory id");
      return;
    }
    const deleted = store.deleteMemory(memoryId);
    if (!deleted) {
      sendError(response, 404, "not_found", "memory not found");
      return;
    }
    audit("memory.deleted", { memoryId });
    sendOk(response, { deleted: true });
    return;
  }

  if (pathname === "/api/notes" && method === "GET") {
    const requested = Number(url.searchParams.get("limit") ?? "");
    const limit =
      Number.isFinite(requested) && requested > 0
        ? Math.min(Math.floor(requested), 500)
        : 100;
    sendOk(response, { notes: store.listNotes(limit) });
    return;
  }

  const noteMatch = pathname.match(/^\/api\/notes\/([^/]+)$/);
  if (noteMatch && method === "DELETE") {
    const noteId = noteMatch[1];
    if (!noteId) {
      sendError(response, 400, "bad_request", "missing note id");
      return;
    }
    const deleted = store.deleteNote(noteId);
    if (!deleted) {
      sendError(response, 404, "not_found", "note not found");
      return;
    }
    audit("note.deleted", { noteId });
    sendOk(response, { deleted: true });
    return;
  }

  if (pathname === "/api/git/status" && method === "GET") {
    sendOk(response, { providers: gitRepos.status() });
    return;
  }

  if (pathname === "/api/git/connect" && method === "POST") {
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    if (!isGitProvider(body.provider)) {
      sendError(response, 400, "bad_request", "provider must be github, gitlab or gitee");
      return;
    }
    if (typeof body.token !== "string") {
      sendError(response, 400, "bad_request", "token must be a string");
      return;
    }
    try {
      const provider = await gitRepos.connect(body.provider, body.token);
      sendOk(response, { provider });
    } catch (error) {
      sendError(
        response,
        400,
        "git_connect_failed",
        error instanceof Error ? error.message : "connect failed",
      );
    }
    return;
  }

  if (pathname === "/api/git/disconnect" && method === "POST") {
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    if (!isGitProvider(body.provider)) {
      sendError(response, 400, "bad_request", "provider must be github, gitlab or gitee");
      return;
    }
    gitRepos.disconnect(body.provider);
    sendOk(response, { providers: gitRepos.status() });
    return;
  }

  if (pathname === "/api/git/repos" && method === "GET") {
    const provider = url.searchParams.get("provider");
    if (!isGitProvider(provider)) {
      sendError(response, 400, "bad_request", "provider must be github, gitlab or gitee");
      return;
    }
    try {
      sendOk(response, {
        provider,
        repos: await gitRepos.listRepos(provider),
      });
    } catch (error) {
      sendError(
        response,
        502,
        "git_provider_error",
        error instanceof Error ? error.message : "provider request failed",
      );
    }
    return;
  }

  if (pathname === "/api/projects" && method === "GET") {
    const projects = store.listProjects().map((project) => ({
      ...project,
      workspaces: store.listWorkspaces(project.id),
    }));
    sendOk(response, {
      projects,
      defaultProjectId: store.defaultProjectId,
      defaultWorkspaceId: store.defaultWorkspaceId,
    });
    return;
  }

  if (pathname === "/api/projects" && method === "POST") {
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    if (typeof body.name !== "string" || !body.name.trim()) {
      sendError(response, 400, "bad_request", "name must be a non-empty string");
      return;
    }
    const name = body.name.trim().slice(0, 80);
    const slug = name.replace(/[^\w\u4e00-\u9fa5-]+/g, "-");
    const requested =
      typeof body.workspaceRoot === "string" && body.workspaceRoot.trim()
        ? body.workspaceRoot.trim()
        : path.join(config.workspaceRoot, slug || "project");
    const root = path.resolve(requested);
    const policy = workspaceRootPolicy(root);
    if (!policy.allowed) {
      sendError(response, 403, "workspace_root_not_allowed", policy.reason);
      return;
    }
    fs.mkdirSync(root, { recursive: true });
    const created = store.createProject({ name, workspaceRoot: root });
    if (policy.external) {
      audit("project.workspace_root_external", { name, root });
    }
    sendOk(response, { ...created, external: policy.external }, 201);
    return;
  }

  const projectCloudWorkspaceMatch = pathname.match(
    /^\/api\/projects\/([^/]+)\/workspaces\/cloud$/,
  );
  if (projectCloudWorkspaceMatch && method === "POST") {
    const projectId = projectCloudWorkspaceMatch[1];
    if (!projectId) {
      sendError(response, 400, "bad_request", "missing project id");
      return;
    }
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    const workspace = await gitWorkspaces.cloneWorkspace(projectId, {
      provider: body.provider,
      owner: body.owner,
      repo: body.repo,
      branch: body.branch,
    });
    sendOk(response, { workspace }, 201);
    return;
  }

  const workspaceCloudStatusMatch = pathname.match(
    /^\/api\/workspaces\/([^/]+)\/cloud\/status$/,
  );
  if (workspaceCloudStatusMatch && method === "GET") {
    const workspaceId = workspaceCloudStatusMatch[1];
    if (!workspaceId) {
      sendError(response, 400, "bad_request", "missing workspace id");
      return;
    }
    const result = await gitWorkspaces.workspaceStatus(workspaceId);
    sendOk(response, result);
    return;
  }

  const workspaceCloudPullMatch = pathname.match(
    /^\/api\/workspaces\/([^/]+)\/cloud\/pull$/,
  );
  if (workspaceCloudPullMatch && method === "POST") {
    const workspaceId = workspaceCloudPullMatch[1];
    if (!workspaceId) {
      sendError(response, 400, "bad_request", "missing workspace id");
      return;
    }
    const result = await gitWorkspaces.pullWorkspace(workspaceId);
    sendOk(response, result);
    return;
  }

  const workspaceCloudDiffMatch = pathname.match(
    /^\/api\/workspaces\/([^/]+)\/cloud\/diff$/,
  );
  if (workspaceCloudDiffMatch && method === "GET") {
    const workspaceId = workspaceCloudDiffMatch[1];
    if (!workspaceId) {
      sendError(response, 400, "bad_request", "missing workspace id");
      return;
    }
    const result = await gitWorkspaces.workspaceDiff(workspaceId);
    sendOk(response, result);
    return;
  }

  const workspaceCloudPushMatch = pathname.match(
    /^\/api\/workspaces\/([^/]+)\/cloud\/push$/,
  );
  if (workspaceCloudPushMatch && method === "POST") {
    const workspaceId = workspaceCloudPushMatch[1];
    if (!workspaceId) {
      sendError(response, 400, "bad_request", "missing workspace id");
      return;
    }
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    const result = await gitWorkspaces.pushWorkspace(workspaceId, {
      message: body.message,
      confirm: body.confirm,
    });
    sendOk(response, result);
    return;
  }

  const workspaceCloudBranchesMatch = pathname.match(
    /^\/api\/workspaces\/([^/]+)\/cloud\/branches$/,
  );
  if (workspaceCloudBranchesMatch && method === "GET") {
    const workspaceId = workspaceCloudBranchesMatch[1];
    if (!workspaceId) {
      sendError(response, 400, "bad_request", "missing workspace id");
      return;
    }
    const result = await gitWorkspaces.workspaceBranches(workspaceId);
    sendOk(response, result);
    return;
  }

  const workspaceCloudCheckoutMatch = pathname.match(
    /^\/api\/workspaces\/([^/]+)\/cloud\/checkout$/,
  );
  if (workspaceCloudCheckoutMatch && method === "POST") {
    const workspaceId = workspaceCloudCheckoutMatch[1];
    if (!workspaceId) {
      sendError(response, 400, "bad_request", "missing workspace id");
      return;
    }
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    const result = await gitWorkspaces.checkoutWorkspace(workspaceId, {
      branch: body.branch,
    });
    sendOk(response, result);
    return;
  }

  const workspaceDeleteMatch = pathname.match(
    /^\/api\/workspaces\/([^/]+)$/,
  );
  if (workspaceDeleteMatch && method === "DELETE") {
    const workspaceId = workspaceDeleteMatch[1];
    if (!workspaceId) {
      sendError(response, 400, "bad_request", "missing workspace id");
      return;
    }
    const result = await gitWorkspaces.deleteWorkspace(workspaceId, {
      confirm: url.searchParams.get("confirm") === "true",
    });
    sendOk(response, result);
    return;
  }

  const projectWorkspaceMatch = pathname.match(
    /^\/api\/projects\/([^/]+)\/workspaces$/,
  );
  if (projectWorkspaceMatch && method === "POST") {
    const projectId = projectWorkspaceMatch[1];
    if (!projectId) {
      sendError(response, 400, "bad_request", "missing project id");
      return;
    }
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    if (typeof body.name !== "string" || !body.name.trim()) {
      sendError(response, 400, "bad_request", "name must be a non-empty string");
      return;
    }
    const requested =
      typeof body.root === "string" && body.root.trim()
        ? body.root.trim()
        : path.join(config.workspaceRoot, body.name.trim());
    const root = path.resolve(requested);
    const policy = workspaceRootPolicy(root);
    if (!policy.allowed) {
      sendError(response, 403, "workspace_root_not_allowed", policy.reason);
      return;
    }
    fs.mkdirSync(root, { recursive: true });
    const workspace = store.createWorkspace({
      projectId,
      name: body.name,
      root,
      isDefault: body.isDefault === true,
    });
    if (policy.external) {
      audit("workspace.root_external", { projectId, name: body.name, root });
    }
    sendOk(response, { workspace, external: policy.external }, 201);
    return;
  }

  if (pathname === "/api/tasks" && method === "GET") {
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const workspaceId = url.searchParams.get("workspaceId") ?? undefined;
    sendOk(response, {
      tasks: store.listTasks(projectId, workspaceId),
    });
    return;
  }

  if (pathname === "/api/tasks" && method === "POST") {
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    if (typeof body.title !== "string" || !body.title.trim()) {
      sendError(response, 400, "bad_request", "title must be a non-empty string");
      return;
    }
    const projectId =
      typeof body.projectId === "string"
        ? body.projectId
        : store.defaultProjectId;
    const workspaceId =
      typeof body.workspaceId === "string"
        ? body.workspaceId
        : store.defaultWorkspaceId;
    const workspace = store.getWorkspace(workspaceId);
    if (!workspace || workspace.projectId !== projectId) {
      sendError(response, 400, "bad_request", "workspace does not belong to project");
      return;
    }
    const scheduleAt =
      typeof body.scheduleAt === "number" ? body.scheduleAt : null;
    let sessionId: string | null = null;
    if (body.sessionId !== undefined && body.sessionId !== null) {
      if (typeof body.sessionId !== "string") {
        sendError(response, 400, "bad_request", "sessionId must be a string");
        return;
      }
      if (!store.getSession(body.sessionId)) {
        sendError(response, 400, "bad_request", "session not found");
        return;
      }
      sessionId = body.sessionId;
    }
    const task = store.createTask({
      projectId,
      workspaceId,
      title: body.title,
      scheduleAt,
      sessionId,
    });
    sendOk(response, { task }, 201);
    return;
  }

  const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskMatch) {
    const taskId = taskMatch[1];
    if (!taskId) {
      sendError(response, 400, "bad_request", "missing task id");
      return;
    }
    if (method === "PATCH") {
      const body = objectBody(await readBody(request, config.bodyLimitBytes));
      const patch: {
        title?: string;
        status?: "todo" | "doing" | "done";
        scheduleAt?: number | null;
        sessionId?: string | null;
      } = {};
      if (typeof body.title === "string" && body.title.trim()) {
        patch.title = body.title.trim().slice(0, 160);
      }
      if (body.status === "todo" || body.status === "doing" || body.status === "done") {
        patch.status = body.status;
      }
      if (typeof body.scheduleAt === "number" || body.scheduleAt === null) {
        patch.scheduleAt = body.scheduleAt as number | null;
      }
      if (body.sessionId === null) {
        patch.sessionId = null;
      } else if (body.sessionId !== undefined) {
        if (typeof body.sessionId !== "string") {
          sendError(response, 400, "bad_request", "sessionId must be a string");
          return;
        }
        if (!store.getSession(body.sessionId)) {
          sendError(response, 400, "bad_request", "session not found");
          return;
        }
        patch.sessionId = body.sessionId;
      }
      const task = store.updateTask(taskId, patch);
      if (!task) {
        sendError(response, 404, "not_found", "task not found");
        return;
      }
      sendOk(response, { task });
      return;
    }
    if (method === "DELETE") {
      store.deleteTask(taskId);
      sendOk(response, { deleted: true });
      return;
    }
  }

  const workspaceFileMatch = pathname.match(
    /^\/api\/workspaces\/([^/]+)\/file$/,
  );
  if (workspaceFileMatch && method === "GET") {
    const workspaceId = workspaceFileMatch[1];
    const workspace = workspaceId ? store.getWorkspace(workspaceId) : null;
    if (!workspace) {
      sendError(response, 404, "not_found", "workspace not found");
      return;
    }
    try {
      const preview = await readWorkspaceFilePreview(
        workspace.root,
        url.searchParams.get("path") ?? "",
      );
      sendOk(response, preview);
    } catch (error) {
      sendError(
        response,
        400,
        "bad_path",
        error instanceof Error ? error.message : "invalid path",
      );
    }
    return;
  }

  const workspaceFilesMatch = pathname.match(
    /^\/api\/workspaces\/([^/]+)\/files$/,
  );
  if (workspaceFilesMatch && method === "GET") {
    const workspaceId = workspaceFilesMatch[1];
    if (!workspaceId) {
      sendError(response, 400, "bad_request", "missing workspace id");
      return;
    }
    const workspace = store.getWorkspace(workspaceId);
    if (!workspace) {
      sendError(response, 404, "not_found", "workspace not found");
      return;
    }
    try {
      const requested = url.searchParams.get("path") ?? ".";
      const dir = await resolveReadable(workspace.root, requested);
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const files = entries
        .filter(
          (entry) =>
            entry.name !== ".git" &&
            entry.name !== "node_modules" &&
            entry.name !== "dist",
        )
        .slice(0, 500)
        .map((entry) => ({
          name: entry.name,
          path: relativePath(workspace.root, path.join(dir, entry.name)).replace(/\\/g, "/"),
          type: entry.isDirectory() ? "dir" : "file",
        }));
      sendOk(response, {
        path: relativePath(workspace.root, dir).replace(/\\/g, "/"),
        files,
      });
    } catch (error) {
      sendError(
        response,
        400,
        "bad_path",
        error instanceof Error ? error.message : "invalid path",
      );
    }
    return;
  }

  const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
  if (sessionMatch) {
    const sessionId = sessionMatch[1];
    if (!sessionId) {
      sendError(response, 400, "bad_request", "missing session id");
      return;
    }
    if (method === "GET") {
      const detail = store.getSessionDetail(sessionId);
      if (!detail) {
        sendError(response, 404, "not_found", "session not found");
        return;
      }
      const activeRunId = kernel.activeRunId(sessionId);
      const checkpoint = store.getLatestRunCheckpoint(sessionId);
      const activeStatus =
        detail.session.status === "running" ||
        detail.session.status === "waiting_approval";
      sendOk(response, {
        ...detail,
        activeRunId,
        activeRunPermissionMode: kernel.activeRunPermissionMode(sessionId),
        /* 仅在没有活动 run、会话不处于运行/待审批状态且存在未完成 checkpoint 时
           提供续跑入口；语义与 POST /api/sessions/:id/resume 的准入条件一致。 */
        resumable:
          activeRunId || activeStatus || !checkpoint
            ? null
            : {
                status: checkpoint.status,
                goal: checkpoint.goal,
                lastError: checkpoint.lastError,
                mode: checkpoint.mode ?? null,
                updatedAt: checkpoint.updatedAt,
              },
      });
      return;
    }
    if (method === "PATCH") {
      const body = objectBody(await readBody(request, config.bodyLimitBytes));
      const hasTitle = body.title !== undefined;
      const hasMode = body.permissionMode !== undefined;
      const hasArchived = body.archived !== undefined;
      if (!hasTitle && !hasMode && !hasArchived) {
        sendError(
          response,
          400,
          "bad_request",
          "title, permissionMode or archived is required",
        );
        return;
      }
      let mode: PermissionMode | undefined;
      if (hasMode) {
        if (!isPermissionMode(body.permissionMode)) {
          sendError(
            response,
            400,
            "invalid_permission_mode",
            "permissionMode must be ask, read-only, plan or acceptEdits",
          );
          return;
        }
        mode = body.permissionMode;
      }
      let archived: boolean | undefined;
      if (hasArchived) {
        if (typeof body.archived !== "boolean") {
          sendError(response, 400, "bad_request", "archived must be a boolean");
          return;
        }
        archived = body.archived;
      }
      if (hasTitle) {
        if (typeof body.title !== "string") {
          sendError(response, 400, "bad_request", "title must be a string");
          return;
        }
        kernel.renameSession(sessionId, body.title);
      }
      if (mode) kernel.setPermissionMode(sessionId, mode);
      if (archived !== undefined) kernel.setArchived(sessionId, archived);
      sendOk(response, { session: store.getSession(sessionId) });
      return;
    }
    if (method === "DELETE") {
      const session = store.getSession(sessionId);
      if (!session) {
        sendError(response, 404, "not_found", "session not found");
        return;
      }
      if (session.status === "running" || session.status === "waiting_approval") {
        sendError(response, 409, "busy", "cancel the active run first");
        return;
      }
      store.deleteSession(sessionId);
      sendOk(response, { deleted: true });
      return;
    }
  }

  const contextMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/context$/);
  if (contextMatch && method === "GET") {
    const sessionId = contextMatch[1];
    if (!sessionId) {
      sendError(response, 400, "bad_request", "missing session id");
      return;
    }
    const session = store.getSession(sessionId);
    if (!session) {
      sendError(response, 404, "not_found", "session not found");
      return;
    }
    const requestedLimit = Number(url.searchParams.get("limit") ?? "");
    const limit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(Math.floor(requestedLimit), config.maxContextMessages)
        : config.maxContextMessages;
    const summary = contextSummaryView(store.getContextSummary(sessionId));
    sendOk(response, {
      context: {
        ...kernel.contextSnapshot(sessionId, limit),
        ...(summary ? { summary } : {}),
      },
    });
    return;
  }

  const changesMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/changes$/);
  if (changesMatch && method === "GET") {
    const sessionId = changesMatch[1];
    if (!sessionId) {
      sendError(response, 400, "bad_request", "missing session id");
      return;
    }
    if (!store.getSession(sessionId)) {
      sendError(response, 404, "not_found", "session not found");
      return;
    }
    const requestedLimit = Number(url.searchParams.get("limit") ?? "");
    const limit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(Math.floor(requestedLimit), 500)
        : 100;
    sendOk(response, { changes: store.listWorkspaceChanges(sessionId, limit) });
    return;
  }

  const revertChangeMatch = pathname.match(
    /^\/api\/sessions\/([^/]+)\/changes\/([^/]+)\/revert$/,
  );
  if (revertChangeMatch && method === "POST") {
    const sessionId = revertChangeMatch[1];
    const changeId = decodeURIComponent(revertChangeMatch[2] ?? "");
    if (!sessionId || !changeId) {
      sendError(response, 400, "bad_request", "missing session or change id");
      return;
    }
    const session = store.getSession(sessionId);
    if (!session) {
      sendError(response, 404, "not_found", "session not found");
      return;
    }
    const change = store.getWorkspaceChange(changeId);
    if (!change || change.sessionId !== sessionId) {
      sendError(response, 404, "not_found", "change not found");
      return;
    }
    if (
      session.status === "running" ||
      session.status === "waiting_approval" ||
      kernel.activeRunId(sessionId)
    ) {
      sendError(
        response,
        409,
        "busy",
        "cannot revert while a run is active; stop or wait for it to finish",
      );
      return;
    }
    try {
      await revertWorkspaceChange(change);
    } catch (error) {
      if (error instanceof WorkspaceChangeError) {
        sendError(response, error.status, error.code, error.message);
        return;
      }
      throw error;
    }
    const updated = store.markWorkspaceChangeReverted(changeId);
    if (!updated) {
      /* 并发撤销：另一请求已经把这行标成已撤销。文件已回滚，不再重复回报成功。 */
      sendError(response, 409, "already_reverted", "change has already been reverted");
      return;
    }
    audit("workspace.change_reverted", {
      sessionId,
      runId: change.runId,
      changeId,
      tool: change.tool,
      path: change.path,
    });
    sendOk(response, { change: updated });
    return;
  }

  const messageMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/messages$/);
  if (messageMatch && method === "POST") {
    const sessionId = messageMatch[1];
    if (!sessionId) {
      sendError(response, 400, "bad_request", "missing session id");
      return;
    }
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    const hasParts = Array.isArray(body.parts) && body.parts.length > 0;
    if (!hasParts && typeof body.content !== "string") {
      sendError(response, 400, "bad_request", "content must be a string");
      return;
    }
    /* 本次显式传值只覆盖本次 run；不传则由内核取会话保存的模式。 */
    let requestedMode: PermissionMode | undefined;
    if (body.permissionMode !== undefined && body.permissionMode !== null) {
      if (!isPermissionMode(body.permissionMode)) {
        sendError(
          response,
          400,
          "invalid_permission_mode",
          "permissionMode must be ask, read-only, plan or acceptEdits",
        );
        return;
      }
      requestedMode = body.permissionMode;
    }
    const result = await kernel.startRun(
      sessionId,
      typeof body.content === "string" ? body.content : "",
      {
        ...(hasParts ? { parts: body.parts as ContentPart[] } : {}),
        ...(typeof body.model === "string" ? { model: body.model } : {}),
        ...(body.reasoningEffort === "low" ||
        body.reasoningEffort === "medium" ||
        body.reasoningEffort === "high"
          ? { reasoningEffort: body.reasoningEffort }
          : {}),
        ...(typeof body.contextLimit === "number"
          ? { contextLimit: body.contextLimit }
          : {}),
        ...(requestedMode ? { permissionMode: requestedMode } : {}),
        ...(body.mode === "code" || body.mode === "work" || body.mode === "design"
          ? { mode: body.mode }
          : {}),
      },
    );
    if (requestedMode) {
      audit("permission_mode.run_override", {
        sessionId,
        runId: result.runId,
        permissionMode: requestedMode,
      });
    }
    sendOk(response, result, 202);
    return;
  }

  /* 显式续跑：从最新 checkpoint 继续，不追加用户消息。
     与自动续跑共用内核实现；仅在没有活动 run 时允许。 */
  const resumeMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/resume$/);
  if (resumeMatch && method === "POST") {
    const sessionId = resumeMatch[1];
    if (!sessionId) {
      sendError(response, 400, "bad_request", "missing session id");
      return;
    }
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    let requestedMode: PermissionMode | undefined;
    if (body.permissionMode !== undefined && body.permissionMode !== null) {
      if (!isPermissionMode(body.permissionMode)) {
        sendError(
          response,
          400,
          "invalid_permission_mode",
          "permissionMode must be ask, read-only, plan or acceptEdits",
        );
        return;
      }
      requestedMode = body.permissionMode;
    }
    if (body.mode !== undefined && body.mode !== null) {
      if (body.mode !== "code" && body.mode !== "work" && body.mode !== "design") {
        sendError(
          response,
          400,
          "invalid_mode",
          "mode must be code, work or design",
        );
        return;
      }
    }
    if (
      body.reasoningEffort !== undefined &&
      body.reasoningEffort !== null &&
      body.reasoningEffort !== "low" &&
      body.reasoningEffort !== "medium" &&
      body.reasoningEffort !== "high"
    ) {
      sendError(
        response,
        400,
        "invalid_reasoning",
        "reasoningEffort must be low, medium or high",
      );
      return;
    }
    if (body.model !== undefined && body.model !== null && typeof body.model !== "string") {
      sendError(response, 400, "bad_request", "model must be a string");
      return;
    }
    if (
      body.contextLimit !== undefined &&
      body.contextLimit !== null &&
      (typeof body.contextLimit !== "number" ||
        !Number.isFinite(body.contextLimit))
    ) {
      sendError(response, 400, "bad_request", "contextLimit must be a finite number");
      return;
    }
    const result = kernel.resumeRun(sessionId, {
      ...(typeof body.model === "string" ? { model: body.model } : {}),
      ...(body.reasoningEffort === "low" ||
      body.reasoningEffort === "medium" ||
      body.reasoningEffort === "high"
        ? { reasoningEffort: body.reasoningEffort }
        : {}),
      ...(typeof body.contextLimit === "number"
        ? { contextLimit: body.contextLimit }
        : {}),
      ...(requestedMode ? { permissionMode: requestedMode } : {}),
      ...(body.mode === "code" || body.mode === "work" || body.mode === "design"
        ? { mode: body.mode }
        : {}),
    });
    audit("run.resumed", {
      sessionId,
      runId: result.runId,
      ...(requestedMode ? { permissionMode: requestedMode } : {}),
      ...(body.mode === "code" || body.mode === "work" || body.mode === "design"
        ? { mode: body.mode }
        : {}),
    });
    sendOk(response, result, 202);
    return;
  }

  const eventsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/events$/);
  if (eventsMatch && method === "GET") {
    const sessionId = eventsMatch[1];
    if (!sessionId) {
      sendError(response, 400, "bad_request", "missing session id");
      return;
    }
    if (!store.getSession(sessionId)) {
      sendError(response, 404, "not_found", "session not found");
      return;
    }
    const rawAfter = url.searchParams.get("after") ?? "0";
    const after = Number(rawAfter);
    if (!Number.isSafeInteger(after) || after < 0) {
      sendError(response, 400, "bad_request", "after must be a non-negative safe integer");
      return;
    }
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });

    let ready = false;
    let closed = false;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let unsubscribe: () => void = () => undefined;
    const close = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe();
      if (!response.writableEnded) response.end();
    };
    const write = (chunk: string): boolean => {
      if (closed || response.writableEnded || response.destroyed) return false;
      try {
        response.write(chunk);
        return true;
      } catch {
        close();
        return false;
      }
    };

    if (!write("retry: 2000\n\n")) return;

    const pending: Array<{ seq: number; type: string; payload: unknown }> = [];
    unsubscribe = bus.subscribe(sessionId, (event) => {
      if (!ready) {
        pending.push(event);
        return;
      }
      write(eventFrame(event));
    });
    const backlogLimit = 2000;
    let latest = after;
    while (!closed) {
      const batch = store.listEvents(sessionId, latest, backlogLimit);
      if (batch.length === 0) break;
      for (const event of batch) {
        latest = Math.max(latest, event.seq);
        if (!write(eventFrame(event))) return;
      }
      if (batch.length < backlogLimit) break;
    }
    for (const event of pending) {
      if (event.seq > latest && !write(eventFrame(event))) return;
    }
    ready = true;

    heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
    request.on("close", close);
    response.on("close", close);
    return;
  }

  const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)$/);
  if (approvalMatch && method === "POST") {
    const approvalId = approvalMatch[1];
    if (!approvalId) {
      sendError(response, 400, "bad_request", "missing approval id");
      return;
    }
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    if (body.decision !== "approve" && body.decision !== "reject") {
      sendError(response, 400, "bad_request", "decision must be approve or reject");
      return;
    }
    const result = await kernel.resolveApproval(
      approvalId,
      body.decision === "approve" ? "approved" : "rejected",
      typeof body.reason === "string" ? body.reason : undefined,
    );
    sendOk(response, result, 202);
    return;
  }

  const cancelMatch = pathname.match(/^\/api\/runs\/([^/]+)\/cancel$/);
  if (cancelMatch && method === "POST") {
    const runId = cancelMatch[1];
    if (!runId) {
      sendError(response, 400, "bad_request", "missing run id");
      return;
    }
    const cancelled = kernel.cancel(runId);
    if (!cancelled) {
      sendError(response, 404, "not_found", "run not found or already finished");
      return;
    }
    sendOk(response, { cancelled: true });
    return;
  }

  // 工具调用成功率聚合（自进化第一环）。读库异常一律 500，不降级成假空。
  if (pathname === "/api/tool-stats" && method === "GET") {
    const sessionId = url.searchParams.get("sessionId") ?? undefined;
    const toolName = url.searchParams.get("toolName") ?? undefined;
    try {
      sendOk(response, {
        stats: kernel.toolStats(sessionId, toolName),
      });
    } catch (error) {
      sendError(
        response,
        500,
        "internal_error",
        `failed to read tool stats: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return;
  }

  // 失败模式聚类（自进化第二环）。读库异常一律 500，不降级成假空。
  if (pathname === "/api/failure-modes" && method === "GET") {
    const sessionId = url.searchParams.get("sessionId") ?? undefined;
    const toolName = url.searchParams.get("toolName") ?? undefined;
    try {
      sendOk(response, {
        modes: kernel.failureModes(sessionId, toolName),
      });
    } catch (error) {
      sendError(
        response,
        500,
        "internal_error",
        `failed to read failure modes: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return;
  }

  // 失败模式语义聚类（自进化第二环增强）。读库异常一律 500，不降级成假空。
  if (pathname === "/api/failure-mode-clusters" && method === "GET") {
    const sessionId = url.searchParams.get("sessionId") ?? undefined;
    const toolName = url.searchParams.get("toolName") ?? undefined;
    try {
      sendOk(response, {
        clusters: kernel.failureModeClusters(sessionId, toolName),
      });
    } catch (error) {
      sendError(
        response,
        500,
        "internal_error",
        `failed to read failure mode clusters: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return;
  }

  // 技能草稿（自进化第三环：草稿提议、人审生效）。
  // 草稿不自动进 `skills` 表 / 系统提示——approve 才是生效点。
  if (pathname === "/api/skill-drafts" && method === "GET") {
    const statusParam = url.searchParams.get("status");
    if (
      statusParam &&
      statusParam !== "pending" &&
      statusParam !== "approved" &&
      statusParam !== "rejected"
    ) {
      sendError(response, 400, "bad_request", "invalid status");
      return;
    }
    try {
      sendOk(response, {
        drafts: kernel.listSkillDrafts(
          statusParam as "pending" | "approved" | "rejected" | undefined,
        ),
      });
    } catch (error) {
      sendError(
        response,
        500,
        "internal_error",
        `failed to read skill drafts: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return;
  }

  if (pathname === "/api/skill-drafts/propose" && method === "POST") {
    let sessionId: string | undefined;
    try {
      const body = objectBody(await readBody(request, config.bodyLimitBytes));
      if (body.sessionId !== undefined && typeof body.sessionId !== "string") {
        sendError(response, 400, "bad_request", "sessionId must be a string");
        return;
      }
      sessionId = typeof body.sessionId === "string" ? body.sessionId : undefined;
    } catch (error) {
      sendError(
        response,
        400,
        "bad_request",
        `invalid body: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }
    try {
      sendOk(
        response,
        { drafts: kernel.proposeSkillDrafts(sessionId) },
        201,
      );
    } catch (error) {
      sendError(
        response,
        500,
        "internal_error",
        `failed to propose skill drafts: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return;
  }

  // 由语义聚类生成跨工具草稿（与 /propose 的工具级草稿互补）。
  if (pathname === "/api/skill-drafts/propose-clusters" && method === "POST") {
    let sessionId: string | undefined;
    try {
      const body = objectBody(await readBody(request, config.bodyLimitBytes));
      if (body.sessionId !== undefined && typeof body.sessionId !== "string") {
        sendError(response, 400, "bad_request", "sessionId must be a string");
        return;
      }
      sessionId = typeof body.sessionId === "string" ? body.sessionId : undefined;
    } catch (error) {
      sendError(
        response,
        400,
        "bad_request",
        `invalid body: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }
    try {
      sendOk(
        response,
        { drafts: kernel.proposeClusterSkillDrafts(sessionId) },
        201,
      );
    } catch (error) {
      sendError(
        response,
        500,
        "internal_error",
        `failed to propose cluster skill drafts: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return;
  }

  const draftApproveMatch = pathname.match(
    /^\/api\/skill-drafts\/([^/]+)\/approve$/,
  );
  if (draftApproveMatch && method === "POST") {
    const draftName = draftApproveMatch[1];
    if (!draftName) {
      sendError(response, 400, "bad_request", "missing draft name");
      return;
    }
    try {
      sendOk(response, kernel.approveSkillDraft(draftName));
    } catch (error) {
      if (error instanceof KernelError) {
        sendError(response, error.status, error.code, error.message);
        return;
      }
      sendError(response, 500, "internal_error", "failed to approve skill draft");
    }
    return;
  }

  const draftRejectMatch = pathname.match(
    /^\/api\/skill-drafts\/([^/]+)\/reject$/,
  );
  if (draftRejectMatch && method === "POST") {
    const draftName = draftRejectMatch[1];
    if (!draftName) {
      sendError(response, 400, "bad_request", "missing draft name");
      return;
    }
    try {
      sendOk(response, { draft: kernel.rejectSkillDraft(draftName) });
    } catch (error) {
      if (error instanceof KernelError) {
        sendError(response, error.status, error.code, error.message);
        return;
      }
      sendError(response, 500, "internal_error", "failed to reject skill draft");
    }
    return;
  }

  const draftMatch = pathname.match(/^\/api\/skill-drafts\/([^/]+)$/);
  if (draftMatch && method === "DELETE") {
    const draftName = draftMatch[1];
    if (!draftName) {
      sendError(response, 400, "bad_request", "missing draft name");
      return;
    }
    const deleted = kernel.deleteSkillDraft(draftName);
    if (!deleted) {
      sendError(response, 404, "not_found", "skill draft not found");
      return;
    }
    sendOk(response, { deleted: true });
    return;
  }

  if (pathname === "/api/schedules" && method === "GET") {
    const sessionId = url.searchParams.get("sessionId") ?? undefined;
    sendOk(response, {
      schedules: kernel.listSchedules(sessionId),
    });
    return;
  }

  if (pathname === "/api/schedules" && method === "POST") {
    const body = objectBody(await readBody(request, config.bodyLimitBytes));
    if (typeof body.sessionId !== "string" || !body.sessionId) {
      sendError(response, 400, "bad_request", "sessionId must be a non-empty string");
      return;
    }
    if (typeof body.cron !== "string" || !body.cron.trim()) {
      sendError(response, 400, "bad_request", "cron must be a non-empty string");
      return;
    }
    if (typeof body.goal !== "string" || !body.goal.trim()) {
      sendError(response, 400, "bad_request", "goal must be a non-empty string");
      return;
    }
    if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
      sendError(response, 400, "bad_request", "enabled must be a boolean");
      return;
    }
    try {
      const schedule = kernel.createSchedule({
        sessionId: body.sessionId,
        cron: body.cron,
        goal: body.goal,
        ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
      });
      sendOk(response, { schedule }, 201);
    } catch (error) {
      if (error instanceof KernelError) {
        sendError(response, error.status, error.code, error.message);
        return;
      }
      sendError(response, 500, "internal_error", "failed to create schedule");
    }
    return;
  }

  const scheduleMatch = pathname.match(/^\/api\/schedules\/([^/]+)$/);
  if (scheduleMatch) {
    const scheduleId = scheduleMatch[1];
    if (!scheduleId) {
      sendError(response, 400, "bad_request", "missing schedule id");
      return;
    }
    if (method === "PATCH") {
      const body = objectBody(await readBody(request, config.bodyLimitBytes));
      const patch: {
        cron?: string;
        enabled?: boolean;
        goal?: string;
      } = {};
      if (typeof body.cron === "string" && body.cron.trim()) patch.cron = body.cron;
      if (body.enabled === true || body.enabled === false) patch.enabled = body.enabled;
      if (typeof body.goal === "string" && body.goal.trim()) patch.goal = body.goal;
      if (Object.keys(patch).length === 0) {
        sendError(response, 400, "bad_request", "cron, enabled or goal is required");
        return;
      }
      try {
        const schedule = kernel.updateSchedule(scheduleId, patch);
        if (!schedule) {
          sendError(response, 404, "not_found", "schedule not found");
          return;
        }
        sendOk(response, { schedule });
      } catch (error) {
        if (error instanceof KernelError) {
          sendError(response, error.status, error.code, error.message);
          return;
        }
        sendError(response, 500, "internal_error", "failed to update schedule");
      }
      return;
    }
    if (method === "DELETE") {
      kernel.deleteSchedule(scheduleId);
      sendOk(response, { deleted: true });
      return;
    }
  }

  sendError(response, 404, "not_found", "not found");
}

const server = http.createServer((request, response) => {
  route(request, response).catch((error: unknown) => {
    if (error instanceof KernelError) {
      sendError(response, error.status, error.code, error.message);
      return;
    }
    if (error instanceof GitWorkspaceError) {
      sendError(response, error.status, error.code, error.message, error.details);
      return;
    }
    console.error("[prism-agent] unhandled request error", error);
    sendError(response, 500, "internal_error", "internal error");
  });
});

server.listen(config.port, config.host, async () => {
  // 端口可能被系统改成别的（config.port = 0 时由 OS 选一个空闲端口）。
  // **必须回报实际端口**：桌面宿主靠这一行才知道该连哪个端口 —— 这比让宿主
  // 自己「先占一个端口再释放」去猜端口可靠得多（后者有竞态，多开必撞）。
  const address = server.address();
  const actualPort =
    address && typeof address === "object" ? address.port : config.port;
  console.log(
    "[prism-agent] listening on http://" + config.host + ":" + String(actualPort),
  );
  console.log("[prism-agent] workspace: " + config.workspaceRoot);
  console.log("[prism-agent] model: " + defaultModel.name + (defaultModel.isDemo ? " (demo)" : ""));
  console.log("[prism-agent] db: " + config.dbPath);
  if (config.authToken) {
    if (config.authTokenFile) {
      console.log(
        "[prism-agent] bearer auth enabled; loopback pairing token stored in " +
          config.authTokenFile,
      );
      if (config.authTokenGenerated) {
        console.log(
          "[prism-agent] pairing token (first run; also saved in the file above): " +
            config.authToken,
        );
      }
    } else {
      console.log(
        "[prism-agent] bearer auth enabled; paste AGENT_AUTH_TOKEN in the web pairing screen",
      );
    }
  }
  if (!fs.existsSync(webDist)) {
    console.log("[prism-agent] web/dist not found; run the Vite dev server on :5173");
  }
  // MCP 服务器：连接并注册工具（env 配置 + 管理 UI 持久化配置；失败不阻断启动）。
  if (combinedMcpServers.length > 0) {
    const mcp = await kernel.connectMcpServers();
    console.log(
      "[prism-agent] mcp connected=" +
        mcp.connected +
        " tools=" +
        mcp.tools,
    );
  }
  // 外部工具：先拉一次（失败不阻断启动），之后每 10 秒刷新一次目录 ——
  // 宿主页面可能晚于内核加载完成（工坊页面要等自己的脚本跑起来才有场景工具）。
  if (externalTransport) {
    await refreshExternalTools();
    const timer = setInterval(() => void refreshExternalTools(), 10_000);
    timer.unref?.();
  }
});

function shutdown(): void {
  kernel.shutdown();
  server.closeAllConnections();
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
