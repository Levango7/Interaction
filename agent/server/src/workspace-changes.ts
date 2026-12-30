import fs from "node:fs/promises";
import path from "node:path";
import { resolveReadable, resolveWritable } from "./path-safety.js";
import { isSensitivePath } from "./workspace-tools.js";
import type { WorkspaceChange, WorkspaceChangeTool } from "./types.js";

/**
 * 工作区变更账本（Diff/Undo）：写类工具成功后在 SQLite 留一条可撤销记录。
 *
 * 快照口径与写工具自身上限一致（200 KB、UTF-8 文本、非二进制）：beforeText /
 * afterText 都在工具执行前后从磁盘按原文读取，撤销时以「当前内容 === 记录的
 * afterText」做冲突检查——文件在之后又被改过就拒绝撤销，绝不覆盖更新的修改。
 * move / delete 不存全文，只记路径 / 回收站位置；delete 的撤销 = 把回收站条目
 * 移回原位（目录同样适用）。
 */

const MAX_SNAPSHOT_BYTES = 200_000;

export class WorkspaceChangeError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = "workspace_change_error") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isWorkspaceChangeTool(name: string): name is WorkspaceChangeTool {
  return (
    name === "workspace_write" ||
    name === "workspace_edit" ||
    name === "workspace_move" ||
    name === "workspace_delete"
  );
}

/** 统一成 posix 相对路径（去掉 `./` 前缀与反斜杠）；与写工具记录的 path 同形态。 */
export function normalizeChangePath(raw: unknown): string {
  const value = String(raw ?? "").replace(/\\/g, "/");
  return path.posix.normalize(value).replace(/^\.\//, "");
}

async function readTextSnapshot(
  target: string,
): Promise<{ exists: boolean; text: string | null }> {
  const stat = await fs.stat(target).catch(() => null);
  if (!stat) return { exists: false, text: null };
  if (!stat.isFile()) return { exists: true, text: null };
  if (stat.size > MAX_SNAPSHOT_BYTES) return { exists: true, text: null };
  const buffer = await fs.readFile(target).catch(() => null);
  if (!buffer || buffer.includes(0)) return { exists: true, text: null };
  return { exists: true, text: buffer.toString("utf8") };
}

export interface WorkspaceChangeCapture {
  tool: WorkspaceChangeTool;
  path: string;
  fromPath?: string;
  beforeText: string | null;
  existedBefore: boolean;
  workspaceRoot: string;
  gitDir: string | null;
  targetAbs: string;
}

export interface WorkspaceChangeDraft {
  tool: WorkspaceChangeTool;
  path: string;
  fromPath?: string;
  beforeText: string | null;
  afterText: string | null;
  existedBefore: boolean;
  trashedTo: string | null;
  workspaceRoot: string;
  gitDir: string | null;
}

/**
 * 写工具执行前调用：按工具参数读出目标当前状态（缺失 = 新建；存在则快照文本）。
 * 任何失败都返回 null（最坏情况只是没有可撤销记录，不影响工具本身执行）。
 */
export async function beginWorkspaceChange(
  input: { workspaceRoot: string; gitDir?: string },
  tool: string,
  args: Record<string, unknown>,
): Promise<WorkspaceChangeCapture | null> {
  if (!isWorkspaceChangeTool(tool)) return null;
  try {
    const workspaceRoot = input.workspaceRoot;
    const gitDir = input.gitDir ?? null;
    if (tool === "workspace_write" || tool === "workspace_edit") {
      const rel = normalizeChangePath(args.path);
      const targetAbs = await resolveWritable(
        workspaceRoot,
        String(args.path ?? ""),
        input.gitDir,
      );
      const snap = await readTextSnapshot(targetAbs);
      return {
        tool,
        path: rel,
        beforeText: snap.text,
        existedBefore: snap.exists,
        workspaceRoot,
        gitDir,
        targetAbs,
      };
    }
    if (tool === "workspace_move") {
      const fromRel = normalizeChangePath(args.from);
      const toRel = normalizeChangePath(args.to);
      const targetAbs = await resolveWritable(
        workspaceRoot,
        String(args.to ?? ""),
        input.gitDir,
      );
      const snap = await readTextSnapshot(targetAbs);
      return {
        tool,
        path: toRel,
        fromPath: fromRel,
        beforeText: snap.text,
        existedBefore: snap.exists,
        workspaceRoot,
        gitDir,
        targetAbs,
      };
    }
    // workspace_delete
    const rel = normalizeChangePath(args.path);
    const targetAbs = await resolveReadable(workspaceRoot, String(args.path ?? ""));
    const snap = await readTextSnapshot(targetAbs);
    return {
      tool,
      path: rel,
      beforeText: snap.text,
      existedBefore: snap.exists,
      workspaceRoot,
      gitDir,
      targetAbs,
    };
  } catch {
    return null;
  }
}

/** 写工具成功后调用：补全 afterText / trashedTo，生成待落库的变更草稿。 */
export async function finishWorkspaceChange(
  capture: WorkspaceChangeCapture,
  resultContent: unknown,
): Promise<WorkspaceChangeDraft | null> {
  try {
    let record: Record<string, unknown> = {};
    if (typeof resultContent === "string") {
      const parsed = JSON.parse(resultContent) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        record = parsed as Record<string, unknown>;
      }
    } else if (resultContent && typeof resultContent === "object") {
      record = resultContent as Record<string, unknown>;
    }
    let trashedTo: string | null = null;
    if (
      capture.tool === "workspace_delete" &&
      typeof record.trashedTo === "string" &&
      record.trashedTo
    ) {
      trashedTo = normalizeChangePath(record.trashedTo);
    }
    let afterText: string | null = null;
    if (capture.tool === "workspace_write" || capture.tool === "workspace_edit") {
      const snap = await readTextSnapshot(capture.targetAbs);
      afterText = snap.text;
    }
    return {
      tool: capture.tool,
      path: capture.path,
      ...(capture.fromPath ? { fromPath: capture.fromPath } : {}),
      beforeText: capture.beforeText,
      afterText,
      existedBefore: capture.existedBefore,
      trashedTo,
      workspaceRoot: capture.workspaceRoot,
      gitDir: capture.gitDir,
    };
  } catch {
    return null;
  }
}

async function pathExists(target: string): Promise<boolean> {
  return fs
    .stat(target)
    .then(() => true)
    .catch(() => false);
}

async function movePath(source: string, destination: string): Promise<void> {
  try {
    await fs.rename(source, destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    const stat = await fs.lstat(source);
    if (stat.isDirectory()) {
      await fs.cp(source, destination, { recursive: true });
    } else {
      await fs.copyFile(source, destination);
    }
    await fs.rm(source, { recursive: true, force: false });
  }
}

/**
 * 把一条已记录的变更撤销回原状。冲突（文件已被再改 / 原位已存在 / 回收站条目丢失）
 * 一律拒绝，不做「尽力而为」的部分回滚。
 */
export async function revertWorkspaceChange(
  change: WorkspaceChange,
): Promise<void> {
  if (change.revertedAt !== null) {
    throw new WorkspaceChangeError(
      "change has already been reverted",
      409,
      "already_reverted",
    );
  }
  const root = change.workspaceRoot;
  const gitDir = change.gitDir ?? undefined;
  if (!root) {
    throw new WorkspaceChangeError(
      "change has no workspace root",
      409,
      "not_revertable",
    );
  }

  if (change.tool === "workspace_write" || change.tool === "workspace_edit") {
    if (isSensitivePath(change.path)) {
      throw new WorkspaceChangeError(
        "sensitive paths are not writable",
        409,
        "not_revertable",
      );
    }
    if (change.existedBefore && change.beforeText === null) {
      throw new WorkspaceChangeError(
        "previous content was not captured as text; cannot revert",
        409,
        "not_revertable",
      );
    }
    if (change.afterText === null) {
      throw new WorkspaceChangeError(
        "new content was not captured as text; cannot revert",
        409,
        "not_revertable",
      );
    }
    const target = await resolveWritable(root, change.path, gitDir);
    const stat = await fs.stat(target).catch(() => null);
    if (!stat || !stat.isFile()) {
      throw new WorkspaceChangeError(
        "file no longer exists; it was changed after this edit",
        409,
        "conflict",
      );
    }
    const current = await fs.readFile(target, "utf8").catch(() => null);
    if (current !== change.afterText) {
      throw new WorkspaceChangeError(
        "file changed after this edit; revert refused",
        409,
        "conflict",
      );
    }
    if (change.existedBefore) {
      await fs.writeFile(target, change.beforeText ?? "", "utf8");
    } else {
      await fs.rm(target, { force: false });
    }
    return;
  }

  if (change.tool === "workspace_move") {
    if (!change.fromPath) {
      throw new WorkspaceChangeError(
        "move change has no source path",
        409,
        "not_revertable",
      );
    }
    if (change.existedBefore && change.beforeText === null) {
      throw new WorkspaceChangeError(
        "overwritten destination was not captured as text; cannot revert",
        409,
        "not_revertable",
      );
    }
    let source: string;
    let destination: string;
    try {
      source = await resolveReadable(root, change.path);
      destination = await resolveWritable(root, change.fromPath, gitDir);
    } catch (error) {
      throw new WorkspaceChangeError(
        error instanceof Error ? error.message : "invalid path",
        409,
        "not_revertable",
      );
    }
    if (await pathExists(destination)) {
      throw new WorkspaceChangeError(
        "original path now exists; revert refused",
        409,
        "conflict",
      );
    }
    if (!(await pathExists(source))) {
      throw new WorkspaceChangeError(
        "moved path is missing; revert refused",
        409,
        "conflict",
      );
    }
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await movePath(source, destination);
    if (change.existedBefore) {
      /* move 覆盖过一个既有目标：把被覆盖的原始文本放回目标路径。 */
      await fs.mkdir(path.dirname(source), { recursive: true });
      await fs.writeFile(source, change.beforeText ?? "", "utf8");
    }
    return;
  }

  if (change.tool === "workspace_delete") {
    if (!change.trashedTo) {
      throw new WorkspaceChangeError(
        "deleted item is not in the trash; cannot restore",
        409,
        "not_revertable",
      );
    }
    let trashPath: string;
    let destination: string;
    try {
      trashPath = await resolveReadable(root, change.trashedTo);
      destination = await resolveWritable(root, change.path, gitDir);
    } catch (error) {
      throw new WorkspaceChangeError(
        error instanceof Error ? error.message : "invalid path",
        409,
        "not_revertable",
      );
    }
    if (await pathExists(destination)) {
      throw new WorkspaceChangeError(
        "path now exists; restore refused",
        409,
        "conflict",
      );
    }
    if (!(await pathExists(trashPath))) {
      throw new WorkspaceChangeError(
        "trash entry is missing; cannot restore",
        409,
        "conflict",
      );
    }
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await movePath(trashPath, destination);
    return;
  }

  throw new WorkspaceChangeError(
    "unsupported change tool",
    409,
    "not_revertable",
  );
}
