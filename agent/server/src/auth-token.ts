import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const AUTH_TOKEN_FILE_NAME = ".agent-token";

export interface EnsuredAuthToken {
  token: string;
  file: string;
  generated: boolean;
}

/** loopback 默认令牌文件与内核数据库同目录（0600）。 */
export function defaultAuthTokenFile(dbPath: string): string {
  return path.join(path.dirname(path.resolve(dbPath)), AUTH_TOKEN_FILE_NAME);
}

/** 文件里的本地令牌必须足够长且只含 URL-safe 字符，避免误把短口令当随机 token。 */
export function isValidAuthToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{32,}$/.test(token);
}

function readExistingToken(file: string): string | null {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(
      "Unable to read auth token file " +
        file +
        ": " +
        (error instanceof Error ? error.message : String(error)),
      { cause: error },
    );
  }
  const token = raw.trim();
  if (!isValidAuthToken(token)) {
    throw new Error(
      "Auth token file " +
        file +
        " is invalid or empty. Delete it to regenerate, or set AGENT_AUTH_TOKEN explicitly.",
    );
  }
  return token;
}

/**
 * loopback 默认鉴权令牌：第一次生成 32 字节随机值并写入 0600 文件，
 * 之后每次启动复用同一文件。已存在但非法时 fail-closed，不静默覆盖。
 * 显式 AGENT_AUTH_TOKEN 由调用方优先处理，不会走到这里。
 */
export function ensureLoopbackAuthToken(
  dbPath: string,
  fileOverride?: string,
): EnsuredAuthToken {
  const file = fileOverride
    ? path.resolve(fileOverride)
    : defaultAuthTokenFile(dbPath);
  const existing = readExistingToken(file);
  if (existing) return { token: existing, file, generated: false };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  } catch (error) {
    throw new Error(
      "Unable to create auth token directory for " +
        file +
        ": " +
        (error instanceof Error ? error.message : String(error)),
      { cause: error },
    );
  }
  const token = randomBytes(32).toString("base64url");
  try {
    fs.writeFileSync(file, token + "\n", {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    return { token, file, generated: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      const raced = readExistingToken(file);
      if (raced) return { token: raced, file, generated: false };
    }
    throw new Error(
      "Unable to write auth token file " +
        file +
        ": " +
        (error instanceof Error ? error.message : String(error)),
      { cause: error },
    );
  }
}
