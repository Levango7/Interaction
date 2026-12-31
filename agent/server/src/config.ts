import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { McpServerConfig } from "./mcp-client.js";
import { parseHooks, type HookConfig } from "./hooks.js";
import { readPricing, type ModelPricing } from "./pricing.js";

const serverRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const repoRoot = path.resolve(serverRoot, "..", "..");
const moduleDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * 版本号的最后兜底常量。正常路径下版本来自 agent/server/package.json；
 * 这个常量只在「所有候选文件都读不到」时使用（例如内核被单文件打包后
 * 旁车文件缺失）。它必须与 agent/server/package.json 保持一致 —— 由
 * tests/version.test.ts 钉住，改版本时两处一起改。
 */
export const FALLBACK_VERSION = "0.1.0";

function envString(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

function envNumber(name: string, fallback: number): number {
  const raw = envString(name);
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

/** 可选数字环境变量：未配置或非法返回 undefined（不启用）。 */
function envNumberOrUndefined(name: string): number | undefined {
  const raw = envString(name);
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

function envList(name: string, fallback: string[]): string[] {
  const raw = envString(name);
  if (!raw) return fallback;
  return raw.split(",").map((item) => item.trim()).filter(Boolean);
}

function envFlag(name: string): boolean {
  const raw = envString(name);
  return raw ? /^(1|true|yes|on)$/i.test(raw) : false;
}

function envBoolean(name: string, fallback: boolean): boolean {
  const raw = envString(name);
  if (!raw) return fallback;
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  if (/^(1|true|yes|on)$/i.test(raw)) return true;
  return fallback;
}

/** 额外模型配置（AGENT_MODELS）：Key 只来自环境变量本身或 apiKeyEnv 指定的环境变量，不落盘。 */
export interface ExtraModelConfig {
  name: string;
  baseUrl: string;
  apiKey: string;
  temperature: number;
  timeoutMs: number;
  minIntervalMs: number;
}

const RESERVED_MODEL_NAMES = new Set(["prism-demo"]);

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/** 解析 AGENT_MODELS（JSON 数组）：非法配置启动即报错，不静默忽略。 */
export function parseExtraModels(raw: string | undefined): ExtraModelConfig[] {
  if (!raw || !raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("AGENT_MODELS must be valid JSON");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("AGENT_MODELS must be a JSON array");
  }
  const out: ExtraModelConfig[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("AGENT_MODELS entries must be objects");
    }
    const entry = item as Record<string, unknown>;
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    if (!name) throw new Error("AGENT_MODELS entry is missing name");
    if (RESERVED_MODEL_NAMES.has(name)) {
      throw new Error("AGENT_MODELS name is reserved: " + name);
    }
    if (seen.has(name)) {
      throw new Error("AGENT_MODELS has duplicate model name: " + name);
    }
    const baseUrl = typeof entry.baseUrl === "string" ? entry.baseUrl.trim() : "";
    if (!baseUrl || !isHttpUrl(baseUrl)) {
      throw new Error("AGENT_MODELS entry " + name + " has invalid baseUrl");
    }
    let apiKey = typeof entry.apiKey === "string" ? entry.apiKey.trim() : "";
    if (!apiKey && typeof entry.apiKeyEnv === "string" && entry.apiKeyEnv.trim()) {
      apiKey = envString(entry.apiKeyEnv.trim()) ?? "";
    }
    if (!apiKey) {
      throw new Error(
        "AGENT_MODELS entry " + name + " has no apiKey (or apiKeyEnv is empty)",
      );
    }
    const readNumber = (field: string, fallback: number, min: number): number => {
      const value = entry[field];
      if (value === undefined || value === null) return fallback;
      if (typeof value !== "number" || !Number.isFinite(value) || value < min) {
        throw new Error("AGENT_MODELS entry " + name + " has invalid " + field);
      }
      return value;
    };
    seen.add(name);
    out.push({
      name,
      baseUrl,
      apiKey,
      temperature: readNumber("temperature", 0.2, 0),
      timeoutMs: readNumber("timeoutMs", 120_000, 1000),
      minIntervalMs: readNumber("minIntervalMs", 0, 0),
    });
  }
  return out;
}

/** 从 package.json 原文里取出合法版本号；内容损坏或缺字段一律视为「没有版本」。 */
export function parsePackageVersion(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version !== "string") return null;
    const version = parsed.version.trim();
    return version ? version : null;
  } catch {
    return null;
  }
}

/** 读取 package.json 原文；读取失败抛错，由 resolveVersionFrom 统一兜住。 */
function readPackageText(file: string): string {
  return fs.readFileSync(file, "utf8");
}

/** 读取器类型：便于测试注入确定性的内容，不必在磁盘上造文件。 */
export type PackageTextReader = (file: string) => string;

/**
 * 版本候选路径，按优先级排列：
 *   ① moduleDir/package.json —— 桌面单文件包（desktop/resources/kernel/package.json，
 *      由 desktop/scripts/prebuild.mjs 注入 version）
 *   ② serverRoot/package.json —— tsx 直跑与 tsc 构建产物都落在这里
 *   ③ serverRoot/../package.json —— agent workspace 根
 * 刻意**不**包含仓库根 package.json：那是旧产品线的版本号，与内核无关。
 */
export function versionCandidates(): string[] {
  return [
    path.join(moduleDir, "package.json"),
    path.join(serverRoot, "package.json"),
    path.join(serverRoot, "..", "package.json"),
  ];
}

/**
 * 按候选顺序取第一个能读出合法 version 的文件。
 * 读取失败、内容损坏、缺 version 字段都只是「跳过这个候选」——
 * **任何失败都不得阻止内核启动**，全部候选失效时退回常量。
 */
export function resolveVersionFrom(
  candidates: string[],
  read: PackageTextReader = readPackageText,
): string {
  for (const file of candidates) {
    let raw: string;
    try {
      raw = read(file);
    } catch {
      continue;
    }
    const version = parsePackageVersion(raw);
    if (version) return version;
  }
  return FALLBACK_VERSION;
}

/** 内核版本号的唯一入口：三种运行形态（tsx / 构建产物 / 桌面单文件包）结果一致。 */
export function resolveVersion(): string {
  return resolveVersionFrom(versionCandidates());
}

export interface AppConfig {
  host: string;
  port: number;
  isLoopback: boolean;
  dbPath: string;
  workspaceRoot: string;
  uiOrigins: string[];
  allowedHosts: string[];
  allowInsecureHttp: boolean;
  allowExternalWorkspace: boolean;
  authToken?: string;
  /** loopback 自动令牌所在文件；显式 AGENT_AUTH_TOKEN 时不设置。 */
  authTokenFile?: string;
  /** true 表示本次启动刚生成令牌（用于只提示一次配对 token）。 */
  authTokenGenerated?: boolean;
  model: {
    provider: "openai" | "fake";
    baseUrl: string;
    apiKey?: string;
    name: string;
    temperature: number;
    timeoutMs: number;
    /** 两次模型请求的最小间隔；免费/限流端点用，缺省 0。 */
    minIntervalMs: number;
    /** 用户/宿主配置的单价；两档都配齐才有，否则 undefined（不内置价表）。 */
    pricing?: ModelPricing;
  };
  /** 额外模型（AGENT_MODELS）：Key 只来自环境变量，仅内存持有。 */
  extraModels?: ExtraModelConfig[];
  maxSteps: number;
  maxContextMessages: number;
  /** 并发 run 上限（调度层）；缺省 4。 */
  maxConcurrent: number;
  contextTokenBudget: number;
  maxToolResultChars: number;
  /** 单次 run 的墙钟预算（毫秒）。 */
  maxRunDurationMs: number;
  /** 单次 run 的估算金额上限（pricing 货币单位）；未配置不启用。 */
  maxCost?: number;
  /** 重试熔断（连续瞬态失败达阈值开路，冷却后半开探针）；缺省关闭。 */
  circuitBreaker?: { threshold: number; cooldownMs: number };
  /** 独立验证器使用的模型名；缺省不启用（只跑确定性核验）。 */
  verifierModel?: string;
  /** 控制面调度：瞬态失败自动续跑；缺省关闭。 */
  autoResume?: { maxAttempts: number; delayMs: number };
  /** PTC 程序化工具编排（run_code）；缺省开启。 */
  runCodeEnabled: boolean;
  /** 宿主提供的外部工具服务地址（宿主自己有场景工具时用）。 */
  externalToolUrl?: string;
  externalToolToken?: string;
  /** 本机 shell 执行器（独立进程）；两项都配置时才注册 shell_run。 */
  shellExecutor?: { url: string; token: string };
  bodyLimitBytes: number;
  /** HTTP API 限流（按客户端地址固定窗口）；maxRequests=0 关闭。 */
  rateLimit: {
    maxRequests: number;
    windowMs: number;
  };
  version: string;
  /** 配置的 MCP 服务器列表（AGENT_MCP_SERVERS）。 */
  mcpServers?: McpServerConfig[];
  /** 定时执行（内核侧到期扫描）。 */
  schedule: {
    enabled: boolean;
    intervalMs: number;
  };
  /** 联网工具（web_search / web_fetch）配置。 */
  web: {
    searchEnabled: boolean;
    searchEndpoint?: string;
    allowHosts: string[];
    fetchMaxBytes: number;
    fetchTimeoutMs: number;
    maxRedirects: number;
  };
  /** 生命周期钩子（AGENT_HOOKS，JSON 数组）；缺省空数组。 */
  hooks: HookConfig[];
  /** 严格步骤证据模式（AGENT_REQUIRE_STEP_EVIDENCE=1）：done 步骤无成功工具证据时完成核验直接失败。 */
  requireStepEvidence: boolean;
  /** 严格完成条件模式（AGENT_REQUIRE_STEP_DONEWHEN=1）：done 步骤未声明 doneWhen 时完成核验直接失败。 */
  requireStepDoneWhen: boolean;
}

export function loadConfig(): AppConfig {
  const repoWorkspace = path.resolve(repoRoot, "agent", "workspace");
  const workspaceRoot = path.resolve(envString("AGENT_WORKSPACE") ?? repoWorkspace);
  const forcedFake = envString("AGENT_DEMO_MODEL") === "1";
  const explicitProvider = envString("AGENT_MODEL_PROVIDER");
  const apiKey = envString("AGENT_MODEL_API_KEY");
  const provider =
    explicitProvider === "fake" || forcedFake
      ? "fake"
      : explicitProvider === "openai" || apiKey
        ? "openai"
        : "fake";

  const host = envString("AGENT_HOST") ?? "127.0.0.1";
  const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
  const authToken = envString("AGENT_AUTH_TOKEN");
  if (!isLoopback && !authToken) {
    throw new Error(
      "AGENT_HOST is not loopback. Set AGENT_AUTH_TOKEN before exposing the kernel.",
    );
  }
  const allowInsecureHttp = envString("AGENT_ALLOW_INSECURE_HTTP") === "1";
  if (!isLoopback && !allowInsecureHttp) {
    throw new Error(
      "Non-loopback kernels must sit behind a TLS reverse proxy. " +
        "Set AGENT_ALLOW_INSECURE_HTTP=1 only for an explicitly trusted network.",
    );
  }
  const allowedHosts = envList("AGENT_ALLOWED_HOSTS", [
    host,
    "localhost",
    "127.0.0.1",
    "::1",
  ]).map((item) => item.toLowerCase());
  const pricing = readPricing();
  const extraModels = parseExtraModels(envString("AGENT_MODELS"));

  return {
    host,
    port: envNumber("AGENT_PORT", 18787),
    isLoopback,
    dbPath: path.resolve(
      envString("AGENT_DB") ?? path.join(serverRoot, "data", "agent.db"),
    ),
    workspaceRoot,
    uiOrigins: envList("AGENT_UI_ORIGINS", [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
    ]),
    allowedHosts,
    allowInsecureHttp,
    allowExternalWorkspace: envString("AGENT_ALLOW_EXTERNAL_WORKSPACE") === "1",
    ...(authToken ? { authToken } : {}),
    model: {
      provider,
      baseUrl: envString("AGENT_MODEL_BASE_URL") ?? "https://api.openai.com/v1",
      ...(apiKey ? { apiKey } : {}),
      name: envString("AGENT_MODEL_NAME") ?? "gpt-4.1-mini",
      temperature: envNumber("AGENT_MODEL_TEMPERATURE", 0.2),
      timeoutMs: envNumber("AGENT_MODEL_TIMEOUT_MS", 120_000),
      minIntervalMs: envNumber("AGENT_MODEL_MIN_INTERVAL_MS", 0),
      ...(pricing ? { pricing } : {}),
    },
    ...(extraModels.length ? { extraModels } : {}),
    maxSteps: envNumber("AGENT_MAX_STEPS", 12),
    maxContextMessages: envNumber("AGENT_MAX_CONTEXT_MESSAGES", 80),
    maxConcurrent: envNumber("AGENT_MAX_CONCURRENT", 4),
    contextTokenBudget: envNumber("AGENT_CONTEXT_TOKEN_BUDGET", 12_000),
    maxToolResultChars: envNumber("AGENT_MAX_TOOL_RESULT_CHARS", 40_000),
    maxRunDurationMs: envNumber("AGENT_MAX_RUN_MS", 30 * 60 * 1000),
    ...(envNumberOrUndefined("AGENT_MAX_COST") !== undefined
      ? { maxCost: envNumberOrUndefined("AGENT_MAX_COST") }
      : {}),
    ...(envFlag("AGENT_CIRCUIT_BREAKER")
      ? {
          circuitBreaker: {
            threshold: envNumber("AGENT_CIRCUIT_THRESHOLD", 3),
            cooldownMs: envNumber("AGENT_CIRCUIT_COOLDOWN_MS", 30_000),
          },
        }
      : {}),
    runCodeEnabled: envBoolean("AGENT_RUN_CODE", false),
    ...(envString("AGENT_VERIFIER_MODEL")
      ? { verifierModel: envString("AGENT_VERIFIER_MODEL") as string }
      : {}),
    ...(envFlag("AGENT_AUTO_RESUME")
      ? {
          autoResume: {
            maxAttempts: envNumber("AGENT_AUTO_RESUME_MAX", 1),
            delayMs: envNumber("AGENT_AUTO_RESUME_DELAY_MS", 2000),
          },
        }
      : {}),
    ...(envString("AGENT_EXTERNAL_TOOL_URL")
      ? {
          externalToolUrl: envString("AGENT_EXTERNAL_TOOL_URL") as string,
          externalToolToken: envString("AGENT_EXTERNAL_TOOL_TOKEN") ?? "",
        }
      : {}),
    ...(envString("AGENT_SHELL_EXECUTOR_URL") && envString("AGENT_SHELL_EXECUTOR_TOKEN")
      ? {
          shellExecutor: {
            url: envString("AGENT_SHELL_EXECUTOR_URL") as string,
            token: envString("AGENT_SHELL_EXECUTOR_TOKEN") as string,
          },
        }
      : {}),
    bodyLimitBytes: envNumber("AGENT_BODY_LIMIT_BYTES", 1_000_000),
    rateLimit: {
      maxRequests: Math.max(
        0,
        Math.floor(envNumber("AGENT_RATE_LIMIT_MAX", 1200)),
      ),
      windowMs: Math.max(
        1000,
        Math.floor(envNumber("AGENT_RATE_LIMIT_WINDOW_MS", 60_000)),
      ),
    },
    version: resolveVersion(),
    schedule: {
      enabled:
        envString("AGENT_SCHEDULE_ENABLED") === undefined
          ? true
          : envFlag("AGENT_SCHEDULE_ENABLED"),
      intervalMs: envNumber("AGENT_SCHEDULE_INTERVAL_MS", 30_000),
    },
    ...(envString("AGENT_MCP_SERVERS")
      ? {
          mcpServers: parseMcpServers(
            envString("AGENT_MCP_SERVERS") as string,
          ),
        }
      : {}),
    web: {
      searchEnabled:
        envString("AGENT_WEB_SEARCH_ENABLED") === undefined
          ? true
          : /^(1|true|yes|on)$/i.test(
              envString("AGENT_WEB_SEARCH_ENABLED") as string,
            ),
      ...(envString("AGENT_WEB_SEARCH_ENDPOINT")
        ? {
            searchEndpoint: envString(
              "AGENT_WEB_SEARCH_ENDPOINT",
            ) as string,
          }
        : {}),
      allowHosts: envList("AGENT_WEB_ALLOW_HOSTS", []).map((item) =>
        item.toLowerCase(),
      ),
      fetchMaxBytes: envNumber("AGENT_WEB_FETCH_MAX_BYTES", 1_000_000),
      fetchTimeoutMs: envNumber("AGENT_WEB_FETCH_TIMEOUT_MS", 10_000),
      maxRedirects: envNumber("AGENT_WEB_MAX_REDIRECTS", 3),
    },
    hooks: parseHooks(envString("AGENT_HOOKS")),
    requireStepEvidence: envFlag("AGENT_REQUIRE_STEP_EVIDENCE"),
    requireStepDoneWhen: envFlag("AGENT_REQUIRE_STEP_DONEWHEN"),
  };
}

/** AGENT_MCP_SERVERS 是 JSON 数组；解析失败返回空数组。 */
function parseMcpServers(raw: string): McpServerConfig[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is McpServerConfig => {
        if (typeof item !== "object" || item === null) {
          return false;
        }
        const transport = (item as McpServerConfig).transport;
        return transport === "stdio" || transport === "http";
      },
    );
  } catch {
    return [];
  }
}
