import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  relativePath,
  resolveReadable,
  resolveWritable,
  ToolArgumentError,
} from "./path-safety.js";
import type { ToolDefinition } from "./types.js";

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".cache",
  "coverage",
  "_probe",
  "_srcbackup",
  ".trash",
]);

const MAX_LIST_ENTRIES = 500;
const MAX_READ_BYTES = 200_000;
const MAX_WRITE_BYTES = 200_000;

const SENSITIVE_BASENAMES = new Set([
  ".env",
  ".npmrc",
  ".pypirc",
  "id_rsa",
  "id_ed25519",
  "credentials",
  "credentials.json",
  "secrets.json",
]);

function isSensitivePath(candidate: string): boolean {
  const normalized = candidate.replace(/\\/g, "/").toLowerCase();
  const base = normalized.split("/").pop() ?? "";
  if (normalized === ".git" || normalized === ".ssh" || normalized === "secrets") {
    return true;
  }
  if (SENSITIVE_BASENAMES.has(base)) return true;
  if (base.startsWith(".env.")) return true;
  if (base === "secrets") return true;
  if (base.endsWith(".pem") || base.endsWith(".key")) return true;
  if (normalized === ".git/config" || normalized.endsWith("/.git/config")) {
    return true;
  }
  return normalized.startsWith(".ssh/") || normalized.includes("/.ssh/");
}

async function walk(
  root: string,
  current: string,
  depth: number,
  onEntry: (entry: {
    relative: string;
    isDirectory: boolean;
    size: number;
  }) => boolean | void,
): Promise<void> {
  const entries = await fs.readdir(current, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const absolute = path.join(current, entry.name);
    const stat = await fs.lstat(absolute).catch(() => null);
    if (!stat || stat.isSymbolicLink()) continue;
    const shouldStop = onEntry({
      relative: relativePath(root, absolute),
      isDirectory: stat.isDirectory(),
      size: stat.size,
    });
    if (shouldStop) return;
    if (stat.isDirectory() && depth > 1) {
      await walk(root, absolute, depth - 1, onEntry);
    }
  }
}

const listSchema = z.object({
  path: z.string().optional(),
  depth: z.number().int().min(1).max(4).optional(),
});

const readSchema = z.object({
  path: z.string().min(1),
  maxBytes: z.number().int().min(1).max(MAX_READ_BYTES).optional(),
});

const writeSchema = z.object({
  path: z.string().min(1),
  content: z.string().max(MAX_WRITE_BYTES),
});

export const workspaceTools: ToolDefinition[] = [
  {
    name: "workspace_list",
    description:
      "List files and directories inside the workspace. Use it before reading or writing to orient yourself.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative directory, defaults to ." },
        depth: {
          type: "number",
          description: "How many directory levels to descend (1-4, default 2)",
        },
      },
      additionalProperties: false,
    },
    requiresApproval: false,
    readOnly: true,
    parse(input) {
      return listSchema.parse(input);
    },
    async invoke(input, ctx) {
      const requested = String(input.path ?? ".");
      if (isSensitivePath(requested)) {
        throw new ToolArgumentError("sensitive paths cannot be listed");
      }
      const dir = await resolveReadable(ctx.workspaceRoot, requested);
      const stat = await fs.stat(dir);
      if (!stat.isDirectory()) throw new ToolArgumentError("not a directory");
      const root = await fs.realpath(ctx.workspaceRoot);
      const entries: string[] = [];
      await walk(root, dir, Number(input.depth ?? 2), (entry) => {
        if (isSensitivePath(entry.relative)) return false;
        const kind = entry.isDirectory ? "dir " : "file";
        const suffix = entry.isDirectory ? "" : "  " + entry.size + "b";
        entries.push(kind + " " + entry.relative + suffix);
        return entries.length >= MAX_LIST_ENTRIES;
      });
      return {
        content: JSON.stringify(
          { root: relativePath(root, dir), entries },
          null,
          2,
        ),
      };
    },
  },
  {
    name: "workspace_read",
    description:
      "Read a UTF-8 text file inside the workspace. Binary files and files above 200 KB are rejected.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path" },
        maxBytes: { type: "number", description: "Optional byte limit" },
      },
      required: ["path"],
      additionalProperties: false,
    },
    requiresApproval: false,
    readOnly: true,
    parse(input) {
      return readSchema.parse(input);
    },
    async invoke(input, ctx) {
      const requested = String(input.path);
      if (isSensitivePath(requested)) {
        throw new ToolArgumentError("sensitive paths are not readable");
      }
      const file = await resolveReadable(ctx.workspaceRoot, requested);
      const stat = await fs.stat(file);
      if (!stat.isFile()) throw new ToolArgumentError("not a file");
      if (stat.size > MAX_READ_BYTES) {
        throw new ToolArgumentError("file is too large");
      }
      const buffer = await fs.readFile(file);
      if (buffer.includes(0)) throw new ToolArgumentError("binary file");
      const limit = Number(input.maxBytes ?? MAX_READ_BYTES);
      return {
        content: JSON.stringify(
          {
            path: relativePath(ctx.workspaceRoot, file),
            bytes: buffer.length,
            truncated: buffer.length > limit,
            text: buffer.subarray(0, limit).toString("utf8"),
          },
          null,
          2,
        ),
      };
    },
  },
  {
    name: "workspace_write",
    description:
      "Create or overwrite a UTF-8 text file inside the workspace. Requires explicit user approval.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path" },
        content: { type: "string", description: "Full file content (max 200 KB)" },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
    requiresApproval: true,
    readOnly: false,
    parse(input) {
      return writeSchema.parse(input);
    },
    async invoke(input, ctx) {
      if (ctx.signal.aborted) throw new ToolArgumentError("cancelled");
      const requested = String(input.path);
      /* F-07：读写敏感边界对齐。读侧 workspace_read / workspace_list 都有这道闸，
       * 写侧此前缺失 —— 批准后可直接覆盖 .env / credentials / *.key 等凭据文件。
       * 复用同一 isSensitivePath()，抛同一 ToolArgumentError（注册表兜成 tool_failed），
       * message 与读侧 "sensitive paths are not readable" 同一口径。 */
      if (isSensitivePath(requested)) {
        throw new ToolArgumentError("sensitive paths are not writable");
      }
      const target = await resolveWritable(
        ctx.workspaceRoot,
        requested,
      );
      const content = String(input.content);
      const bytes = Buffer.byteLength(content, "utf8");
      if (bytes > MAX_WRITE_BYTES) {
        throw new ToolArgumentError("content is too large");
      }
      if (ctx.signal.aborted) throw new ToolArgumentError("cancelled");
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, "utf8");
      return {
        content: JSON.stringify(
          {
            path: relativePath(ctx.workspaceRoot, target),
            bytes,
            written: true,
          },
          null,
          2,
        ),
      };
    },
  },
];
