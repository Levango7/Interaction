// Prism CLI 参数解析 —— 只负责把 argv 变成 {positionals, options, flags}，
// 不读环境变量、不发请求。这样 CLI 的「位置参数错位」可以被纯单测钉住。

export class CliUsageError extends Error {}

const VALUE_OPTIONS = new Set([
  "title",
  "model",
  "permission-mode",
  "mode",
  "context-limit",
  "reasoning-effort",
  "after",
  "reason",
  "limit",
]);

const BOOLEAN_OPTIONS = new Set(["reject", "help"]);

export function parseCliArgs(argv) {
  const positionals = [];
  const options = Object.create(null);
  const flags = new Set();

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token === "-h") {
      flags.add("help");
      continue;
    }
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }

    const equal = token.indexOf("=");
    const name = equal === -1 ? token.slice(2) : token.slice(2, equal);
    if (BOOLEAN_OPTIONS.has(name)) {
      if (equal !== -1) {
        throw new CliUsageError("option --" + name + " does not take a value");
      }
      flags.add(name);
      continue;
    }
    if (!VALUE_OPTIONS.has(name)) {
      throw new CliUsageError("unknown option --" + name);
    }

    let value;
    if (equal !== -1) {
      value = token.slice(equal + 1);
    } else {
      value = argv[i + 1];
      i += 1;
    }
    if (value === undefined || value === "" || value.startsWith("--")) {
      throw new CliUsageError("option --" + name + " needs a value");
    }
    options[name] = value;
  }

  return { positionals, options, flags };
}

const PERMISSION_MODES = new Set(["ask", "read-only", "plan", "acceptEdits"]);
const AGENT_MODES = new Set(["code", "work", "design"]);
const REASONING_EFFORTS = new Set(["low", "medium", "high"]);

/**
 * 构造 POST /api/sessions/:id/messages 的请求体。`send` 与 `chat` 共用，
 * 避免帮助里承诺的选项只在其中一个命令上生效。
 */
export function buildSendPayload(content, options) {
  const payload = { content };

  if (options.model !== undefined) payload.model = options.model;
  if (options.mode !== undefined) {
    if (!AGENT_MODES.has(options.mode)) {
      throw new CliUsageError("--mode must be code, work or design");
    }
    payload.mode = options.mode;
  }
  if (options["permission-mode"] !== undefined) {
    if (!PERMISSION_MODES.has(options["permission-mode"])) {
      throw new CliUsageError(
        "--permission-mode must be ask, read-only, plan or acceptEdits",
      );
    }
    payload.permissionMode = options["permission-mode"];
  }
  if (options["reasoning-effort"] !== undefined) {
    if (!REASONING_EFFORTS.has(options["reasoning-effort"])) {
      throw new CliUsageError(
        "--reasoning-effort must be low, medium or high",
      );
    }
    payload.reasoningEffort = options["reasoning-effort"];
  }
  if (options["context-limit"] !== undefined) {
    const limit = Number(options["context-limit"]);
    if (!Number.isSafeInteger(limit) || limit <= 0) {
      throw new CliUsageError("--context-limit must be a positive integer");
    }
    payload.contextLimit = limit;
  }

  return payload;
}

export function parseNonNegativeInt(raw, optionName) {
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CliUsageError("--" + optionName + " must be a non-negative integer");
  }
  return value;
}
