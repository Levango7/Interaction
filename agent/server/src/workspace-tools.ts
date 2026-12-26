import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  relativePath,
  resolveReadable,
  resolveWritable,
  ToolArgumentError,
} from "./path-safety.js";
import type { ToolDefinition } from "./types.js";
import { compileSafePattern } from "./safe-pattern.js";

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

export function isSensitivePath(candidate: string): boolean {
  // 规范化的 posix 路径：`.git/./config`、`.ssh/../.ssh/id_rsa` 等别名都必须
  // 落在同一条敏感规则上，不能靠调用方传原始字符串。
  const normalized = path.posix
    .normalize(candidate.replace(/\\/g, "/"))
    .replace(/^\.\//, "")
    .toLowerCase();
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

/**
 * 解析“目标最终会落到哪里”的真实路径（目标可能尚不存在）：找到最近的已存在
 * 祖先并 realpath，再拼回缺失的后缀。用于把 symlink/junction 别名还原成
 * 真实相对路径后重查敏感规则。
 */
async function canonicalTargetPath(target: string): Promise<string> {
  const missing: string[] = [];
  let probe = target;
  for (;;) {
    try {
      const real = await fs.realpath(probe);
      return path.join(real, ...missing);
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return target;
      missing.unshift(path.basename(probe));
      probe = parent;
    }
  }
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

const editSchema = z.object({
  path: z.string().min(1),
  oldText: z.string().min(1).max(MAX_WRITE_BYTES),
  newText: z.string().max(MAX_WRITE_BYTES),
  replaceAll: z.boolean().optional(),
});

const moveSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  overwrite: z.boolean().optional(),
});

const deleteSchema = z.object({
  path: z.string().min(1),
  recursive: z.boolean().optional(),
});

const grepSchema = z.object({
  pattern: z.string().min(1).max(500),
  path: z.string().optional(),
  glob: z.string().max(200).optional(),
  maxResults: z.number().int().min(1).max(500).optional(),
  caseSensitive: z.boolean().optional(),
  fixed: z.boolean().optional(),
});

const MAX_GREP_FILE_BYTES = 200_000;

/** 只支持 * / ** / ? 的最小 glob；在无第三方的内核里够用且行为可预测。 */
function globToRegExp(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, "/");
  let source = "";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    if (!char) continue;
    if (char === "*") {
      if (normalized[index + 1] === "*") {
        index += 1;
        source += ".*";
        if (normalized[index + 1] === "/") {
          index += 1;
          source += "/?";
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (char === "?") {
      source += "[^/]";
      continue;
    }
    source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + source + "$");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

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
      if (isSensitivePath(relativePath(root, dir))) {
        throw new ToolArgumentError("sensitive paths cannot be listed");
      }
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
      const root = await fs.realpath(ctx.workspaceRoot);
      if (isSensitivePath(relativePath(root, file))) {
        throw new ToolArgumentError("sensitive paths are not readable");
      }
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
    autoApproveInAcceptEdits: true,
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
        ctx.gitDir,
      );
      const root = await fs.realpath(ctx.workspaceRoot);
      const canonicalTarget = await canonicalTargetPath(target);
      if (isSensitivePath(relativePath(root, canonicalTarget))) {
        throw new ToolArgumentError("sensitive paths are not writable");
      }
      const content = String(input.content);
      const bytes = Buffer.byteLength(content, "utf8");
      if (bytes > MAX_WRITE_BYTES) {
        throw new ToolArgumentError("content is too large");
      }
      if (ctx.signal.aborted) throw new ToolArgumentError("cancelled");
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, "utf8");
      const written = await fs.readFile(target, "utf8").catch(() => null);
      if (written !== content) {
        throw new ToolArgumentError("write verification failed");
      }
      return {
        content: JSON.stringify(
          {
            path: relativePath(ctx.workspaceRoot, target),
            bytes,
            written: true,
            verified: true,
          },
          null,
          2,
        ),
      };
    },
  },
  {
    name: "workspace_grep",
  description:
    "Grep file contents in the workspace. Regex or literal; glob filter; capped results. Read-only.",
  parameters: {
    type: "object",
    properties: {
      pattern: {
        type: "string",
        description: "Regex, or literal when fixed=true",
      },
      path: {
        type: "string",
        description: "Relative path (default .)",
      },
      glob: {
        type: "string",
        description: "Glob filter",
      },
      maxResults: {
        type: "number",
        description: "Max matches (default 100)",
      },
      caseSensitive: {
        type: "boolean",
        description: "Case-sensitive (default true)",
      },
      fixed: {
        type: "boolean",
        description: "Literal pattern, not regex",
      },
    },
      required: ["pattern"],
      additionalProperties: false,
    },
    requiresApproval: false,
    readOnly: true,
    parse(input) {
      return grepSchema.parse(input);
    },
    async invoke(input, ctx) {
      const requested = String(input.path ?? ".");
      if (isSensitivePath(requested)) {
        throw new ToolArgumentError("sensitive paths cannot be searched");
      }
      const caseSensitive = input.caseSensitive !== false;
      const raw = input.fixed
        ? escapeRegExp(String(input.pattern))
        : String(input.pattern);
      const source = caseSensitive ? raw : raw.toLowerCase();
      let matcher: ReturnType<typeof compileSafePattern>;
      try {
        matcher = compileSafePattern(source);
      } catch (error) {
        throw new ToolArgumentError(
          error instanceof Error ? error.message : "invalid search pattern",
        );
      }
      const maxResults = Number(input.maxResults ?? 100);
      const glob = typeof input.glob === "string" && input.glob ? input.glob : null;
      const globMatcher = glob ? globToRegExp(glob) : null;
      const root = await fs.realpath(ctx.workspaceRoot);
      const start = await resolveReadable(ctx.workspaceRoot, requested);
      if (isSensitivePath(relativePath(root, start))) {
        throw new ToolArgumentError("sensitive paths cannot be searched");
      }
      const startStat = await fs.stat(start);
      const files: string[] = [];
      if (startStat.isFile()) {
        files.push(start);
      } else if (startStat.isDirectory()) {
        await walk(root, start, 20, (entry) => {
          if (entry.isDirectory) return false;
          if (entry.size > MAX_GREP_FILE_BYTES) return false;
          if (isSensitivePath(entry.relative)) return false;
          if (globMatcher) {
            const candidate =
              glob && glob.includes("/")
                ? entry.relative
                : (entry.relative.split("/").pop() ?? entry.relative);
            if (!globMatcher.test(candidate)) return false;
          }
          files.push(path.join(root, entry.relative));
          return false;
        });
      } else {
        throw new ToolArgumentError("not a file or directory");
      }

      const matches: Array<{
        path: string;
        line: number;
        column: number;
        text: string;
      }> = [];
      let scannedFiles = 0;
      let skippedBinary = 0;
      let truncated = false;
      for (const file of files) {
        const buffer = await fs.readFile(file).catch(() => null);
        if (!buffer) continue;
        if (buffer.includes(0)) {
          skippedBinary += 1;
          continue;
        }
        scannedFiles += 1;
        const text = buffer.toString("utf8");
        const lines = text.split(/\r?\n/);
        for (let index = 0; index < lines.length; index += 1) {
          const line = lines[index] ?? "";
          const haystack = caseSensitive ? line : line.toLowerCase();
          let at: number | null;
          try {
            at = matcher.match(haystack);
          } catch (error) {
            throw new ToolArgumentError(
              error instanceof Error ? error.message : "search failed",
            );
          }
          if (at === null) continue;
          matches.push({
            path: relativePath(root, file),
            line: index + 1,
            column: at + 1,
            text: line.length > 400 ? line.slice(0, 400) : line,
          });
          if (matches.length >= maxResults) {
            truncated = true;
            break;
          }
        }
        if (truncated) break;
      }

      return {
        content: JSON.stringify(
          {
            pattern: String(input.pattern),
            fixed: input.fixed === true,
            caseSensitive,
            scannedFiles,
            skippedBinary,
            matchCount: matches.length,
            truncated,
            matches,
          },
          null,
          2,
        ),
      };
    },
  },
  {
    name: "workspace_edit",
    description:
      "Edit a UTF-8 file by exact oldText/newText replacement, without rewriting the rest of the file. Fails when oldText is missing or ambiguous unless replaceAll=true. Requires explicit user approval.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path" },
        oldText: { type: "string", description: "Exact text to replace" },
        newText: { type: "string", description: "Replacement text" },
        replaceAll: {
          type: "boolean",
          description: "Replace every occurrence (default false: exactly one required)",
        },
      },
      required: ["path", "oldText", "newText"],
      additionalProperties: false,
    },
    requiresApproval: true,
    readOnly: false,
    autoApproveInAcceptEdits: true,
    parse(input) {
      return editSchema.parse(input);
    },
    async invoke(input, ctx) {
      if (ctx.signal.aborted) throw new ToolArgumentError("cancelled");
      const requested = String(input.path);
      if (isSensitivePath(requested)) {
        throw new ToolArgumentError("sensitive paths are not writable");
      }
      const target = await resolveWritable(
        ctx.workspaceRoot,
        requested,
        ctx.gitDir,
      );
      const stat = await fs.stat(target).catch(() => null);
      if (!stat || !stat.isFile()) throw new ToolArgumentError("not a file");
      if (stat.size > MAX_WRITE_BYTES) throw new ToolArgumentError("file is too large");
      const before = await fs.readFile(target);
      if (before.includes(0)) throw new ToolArgumentError("binary file");
      const original = before.toString("utf8");
      const oldText = String(input.oldText);
      const newText = String(input.newText);
      const occurrences = original.split(oldText).length - 1;
      if (occurrences === 0) {
        throw new ToolArgumentError("oldText was not found");
      }
      if (occurrences > 1 && input.replaceAll !== true) {
        throw new ToolArgumentError(
          "oldText occurs " + occurrences + " times; pass replaceAll=true or make it unique",
        );
      }
      const updated =
        input.replaceAll === true
          ? original.split(oldText).join(newText)
          : original.replace(oldText, newText);
      const bytes = Buffer.byteLength(updated, "utf8");
      if (bytes > MAX_WRITE_BYTES) throw new ToolArgumentError("result is too large");
      if (ctx.signal.aborted) throw new ToolArgumentError("cancelled");
      await fs.writeFile(target, updated, "utf8");
      const after = await fs.readFile(target, "utf8").catch(() => null);
      if (after === null) {
        throw new ToolArgumentError("edit verification failed: file missing");
      }
      if (newText ? !after.includes(newText) : after.includes(oldText)) {
        throw new ToolArgumentError("edit verification failed: content mismatch");
      }
      return {
        content: JSON.stringify(
          {
            path: relativePath(ctx.workspaceRoot, target),
            replaced: input.replaceAll === true ? occurrences : 1,
            bytes,
            edited: true,
            verified: true,
          },
          null,
          2,
        ),
      };
    },
  },
  {
    name: "workspace_move",
    description:
      "Move or rename a file/directory inside the workspace. Requires explicit user approval.",
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "Relative source path" },
        to: { type: "string", description: "Relative destination path" },
        overwrite: {
          type: "boolean",
          description: "Allow replacing an existing destination (default false)",
        },
      },
      required: ["from", "to"],
      additionalProperties: false,
    },
    requiresApproval: true,
    readOnly: false,
    autoApproveInAcceptEdits: true,
    parse(input) {
      return moveSchema.parse(input);
    },
    async invoke(input, ctx) {
      if (ctx.signal.aborted) throw new ToolArgumentError("cancelled");
      const sourceRequest = String(input.from);
      const targetRequest = String(input.to);
      if (isSensitivePath(sourceRequest) || isSensitivePath(targetRequest)) {
        throw new ToolArgumentError("sensitive paths are not movable");
      }
      const source = await resolveReadable(ctx.workspaceRoot, sourceRequest);
      const target = await resolveWritable(
        ctx.workspaceRoot,
        targetRequest,
        ctx.gitDir,
      );
      if (source === target) throw new ToolArgumentError("source and destination are the same");
      const sourceStat = await fs.stat(source).catch(() => null);
      if (!sourceStat) throw new ToolArgumentError("source was not found");
      const targetStat = await fs.stat(target).catch(() => null);
      if (targetStat && input.overwrite !== true) {
        throw new ToolArgumentError("destination already exists");
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      if (targetStat) await fs.rm(target, { recursive: true, force: true });
      try {
        await fs.rename(source, target);
      } catch {
        await fs.cp(source, target, { recursive: true });
        await fs.rm(source, { recursive: true, force: true });
      }
      const targetAfter = await fs.stat(target).catch(() => null);
      const sourceAfter = await fs.stat(source).catch(() => null);
      if (!targetAfter || sourceAfter) {
        throw new ToolArgumentError("move verification failed");
      }
      return {
        content: JSON.stringify(
          {
            from: relativePath(ctx.workspaceRoot, source),
            to: relativePath(ctx.workspaceRoot, target),
            moved: true,
            verified: true,
          },
          null,
          2,
        ),
      };
    },
  },
  {
    name: "workspace_delete",
    description:
      "Delete a file or directory inside the workspace by moving it into the workspace .trash " +
      "folder (recoverable with workspace_move using trashedTo). Directories require " +
      "recursive=true. Requires explicit user approval.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path" },
        recursive: {
          type: "boolean",
          description: "Required when deleting a non-empty directory",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    requiresApproval: true,
    readOnly: false,
    parse(input) {
      return deleteSchema.parse(input);
    },
    async invoke(input, ctx) {
      if (ctx.signal.aborted) throw new ToolArgumentError("cancelled");
      const requested = String(input.path);
      if (isSensitivePath(requested)) {
        throw new ToolArgumentError("sensitive paths are not deletable");
      }
      const target = await resolveReadable(ctx.workspaceRoot, requested);
      const stat = await fs.lstat(target).catch(() => null);
      if (!stat) throw new ToolArgumentError("path was not found");
      if (stat.isSymbolicLink()) throw new ToolArgumentError("symbolic links are not deletable");
      if (stat.isDirectory() && input.recursive !== true) {
        throw new ToolArgumentError("directory deletion requires recursive=true");
      }
      const rel = relativePath(ctx.workspaceRoot, target).replace(/\\/g, "/");
      const trashRoot = path.join(ctx.workspaceRoot, ".trash");
      const insideTrash = rel === ".trash" || rel.startsWith(".trash/");
      let trashedTo: string | undefined;
      if (insideTrash) {
        /* 明确删除回收站里的条目时永久清理，避免把 .trash 移进自身。 */
        await fs.rm(target, { recursive: input.recursive === true, force: false });
      } else {
        await fs.mkdir(trashRoot, { recursive: true });
        const baseName = path.basename(target) || "item";
        const trashTarget = path.join(
          trashRoot,
          String(Date.now()) + "-" + randomUUID().slice(0, 8) + "-" + baseName,
        );
        try {
          await fs.rename(target, trashTarget);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== "EXDEV") throw error;
          if (stat.isDirectory()) {
            await fs.cp(target, trashTarget, { recursive: true });
          } else {
            await fs.copyFile(target, trashTarget);
          }
          await fs.rm(target, { recursive: input.recursive === true, force: false });
        }
        trashedTo = relativePath(ctx.workspaceRoot, trashTarget).replace(/\\/g, "/");
      }
      const after = await fs.lstat(target).catch(() => null);
      if (after) {
        throw new ToolArgumentError("delete verification failed");
      }
      return {
        content: JSON.stringify(
          {
            path: relativePath(ctx.workspaceRoot, target),
            deleted: true,
            verified: true,
            ...(trashedTo
              ? {
                  trashedTo,
                  restoreHint:
                    "Restore with workspace_move { from: trashedTo, to: path } (requires approval).",
                }
              : {}),
          },
          null,
          2,
        ),
      };
    },
  },
];
