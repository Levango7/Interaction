import type { McpServerConfig } from "./mcp-client.js";
import type { McpServerRecord } from "./types.js";

/**
 * MCP 服务器配置的归一与校验（管理 UI + 持久化配置）。
 *
 * - env 配置（AGENT_MCP_SERVERS）继续生效，没有 name 的按 env-1、env-2… 派生且只读展示；
 * - 持久化配置（mcp_servers 表）可增删改、启停、重连；名字全局唯一（含 env 名）；
 * - token 只写不回显：API 只返回 tokenSet，编辑时省略 token 表示保持原值，传空串/null 清空。
 */

export const MCP_NAME_PATTERN =
  /^[A-Za-z0-9_\u4e00-\u9fff][A-Za-z0-9_.\-\u4e00-\u9fff]{0,63}$/;
export const MCP_ARGS_MAX = 32;
export const MCP_ARG_MAX_CHARS = 500;
export const MCP_TIMEOUT_MIN_MS = 100;
export const MCP_TIMEOUT_MAX_MS = 120_000;

export class McpServerInputError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(
    message: string,
    status = 400,
    code = "invalid_mcp_server",
  ) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface McpServerWrite {
  name: string;
  transport: "stdio" | "http";
  command: string | null;
  args: string[];
  url: string | null;
  token: string | null;
  timeoutMs: number | null;
  enabled: boolean;
}

/** env 配置的显示名：显式 name 优先，否则按序号 env-N（与内核连接时的命名一致）。 */
export function envMcpServers(
  list: McpServerConfig[] | undefined,
): Array<McpServerConfig & { name: string }> {
  return (list ?? []).map((server, index) => ({
    ...server,
    name: server.name?.trim() || "env-" + String(index + 1),
  }));
}

/** 把持久化记录转成内核/客户端使用的 McpServerConfig。 */
export function mcpConfigFromRecord(record: McpServerRecord): McpServerConfig {
  return {
    name: record.name,
    transport: record.transport,
    ...(record.command ? { command: record.command } : {}),
    ...(record.args.length ? { args: record.args } : {}),
    ...(record.url ? { url: record.url } : {}),
    ...(record.token ? { token: record.token } : {}),
    ...(record.timeoutMs ? { timeoutMs: record.timeoutMs } : {}),
  };
}

function objectBody(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new McpServerInputError("body must be a JSON object");
  }
  return raw as Record<string, unknown>;
}

function parseTransport(raw: unknown): "stdio" | "http" {
  if (raw !== "stdio" && raw !== "http") {
    throw new McpServerInputError("transport must be stdio or http");
  }
  return raw;
}

function validateName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new McpServerInputError("name is required");
  }
  const name = raw.trim();
  if (!name) throw new McpServerInputError("name is required");
  if (!MCP_NAME_PATTERN.test(name)) {
    throw new McpServerInputError(
      "name must be 1-64 characters of letters, digits, CJK, underscore, dot or hyphen",
    );
  }
  return name;
}

function normalizeArgs(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new McpServerInputError("args must be an array of strings");
  }
  if (raw.length > MCP_ARGS_MAX) {
    throw new McpServerInputError(
      "args must have at most " + String(MCP_ARGS_MAX) + " items",
    );
  }
  return raw.map((item) => {
    if (typeof item !== "string") {
      throw new McpServerInputError("args must be an array of strings");
    }
    if (item.length > MCP_ARG_MAX_CHARS) {
      throw new McpServerInputError(
        "each arg must be at most " + String(MCP_ARG_MAX_CHARS) + " characters",
      );
    }
    return item;
  });
}

function normalizeTimeout(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new McpServerInputError("timeoutMs must be a number");
  }
  const value = Math.floor(raw);
  if (value < MCP_TIMEOUT_MIN_MS || value > MCP_TIMEOUT_MAX_MS) {
    throw new McpServerInputError(
      "timeoutMs must be between " +
        String(MCP_TIMEOUT_MIN_MS) +
        " and " +
        String(MCP_TIMEOUT_MAX_MS),
    );
  }
  return value;
}

function normalizeUrl(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new McpServerInputError("url is required for http transport");
  }
  const url = raw.trim();
  if (url.length > 2000) {
    throw new McpServerInputError("url must be at most 2000 characters");
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new McpServerInputError("url must be a valid http(s) URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new McpServerInputError("url must use http or https");
  }
  return url;
}

function normalizeCommand(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new McpServerInputError("command is required for stdio transport");
  }
  const command = raw.trim();
  if (command.length > 500) {
    throw new McpServerInputError("command must be at most 500 characters");
  }
  return command;
}

function normalizeToken(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new McpServerInputError("token must be a string");
  }
  const token = raw.trim();
  if (!token) return null;
  if (token.length > 4000) {
    throw new McpServerInputError("token must be at most 4000 characters");
  }
  return token;
}

function requireBoolean(raw: unknown, field: string): boolean {
  if (typeof raw !== "boolean") {
    throw new McpServerInputError(field + " must be a boolean");
  }
  return raw;
}

export function parseMcpServerCreate(
  raw: unknown,
  existingNames: ReadonlySet<string>,
): McpServerWrite {
  const body = objectBody(raw);
  const name = validateName(body.name);
  if (existingNames.has(name)) {
    throw new McpServerInputError(
      "MCP server already exists: " + name,
      409,
      "mcp_server_exists",
    );
  }
  const transport = parseTransport(body.transport);
  const enabled =
    body.enabled === undefined ? true : requireBoolean(body.enabled, "enabled");
  const timeoutMs = normalizeTimeout(body.timeoutMs);
  if (transport === "stdio") {
    return {
      name,
      transport,
      command: normalizeCommand(body.command),
      args: normalizeArgs(body.args),
      url: null,
      token: null,
      timeoutMs,
      enabled,
    };
  }
  return {
    name,
    transport,
    command: null,
    args: [],
    url: normalizeUrl(body.url),
    token: normalizeToken(body.token),
    timeoutMs,
    enabled,
  };
}

export function parseMcpServerPatch(
  existing: McpServerRecord,
  raw: unknown,
): McpServerWrite {
  const body = objectBody(raw);
  const has = (key: string): boolean =>
    Object.prototype.hasOwnProperty.call(body, key);
  const transport = has("transport")
    ? parseTransport(body.transport)
    : existing.transport;
  const enabled = has("enabled")
    ? requireBoolean(body.enabled, "enabled")
    : existing.enabled;
  const timeoutMs = has("timeoutMs")
    ? normalizeTimeout(body.timeoutMs)
    : existing.timeoutMs;
  if (transport === "stdio") {
    const command = has("command")
      ? normalizeCommand(body.command)
      : existing.transport === "stdio"
        ? existing.command
        : null;
    if (!command) {
      throw new McpServerInputError("command is required for stdio transport");
    }
    const args = has("args")
      ? normalizeArgs(body.args)
      : existing.transport === "stdio"
        ? existing.args
        : [];
    return {
      name: existing.name,
      transport,
      command,
      args,
      url: null,
      token: null,
      timeoutMs,
      enabled,
    };
  }
  const url = has("url")
    ? normalizeUrl(body.url)
    : existing.transport === "http"
      ? existing.url
      : null;
  if (!url) {
    throw new McpServerInputError("url is required for http transport");
  }
  const token = has("token")
    ? normalizeToken(body.token)
    : existing.transport === "http"
      ? existing.token
      : null;
  return {
    name: existing.name,
    transport,
    command: null,
    args: [],
    url,
    token,
    timeoutMs,
    enabled,
  };
}
