import fs from "node:fs/promises";
import path from "node:path";

export class ToolArgumentError extends Error {}

function withinRoot(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root + path.sep);
}

export async function resolveReadable(
  root: string,
  relativePath: string,
): Promise<string> {
  if (typeof relativePath !== "string" || relativePath.includes("\0")) {
    throw new ToolArgumentError("path must be a normal string");
  }
  if (path.isAbsolute(relativePath)) {
    throw new ToolArgumentError("absolute paths are not allowed");
  }
  const realRoot = await fs.realpath(root);
  const candidate = path.resolve(realRoot, relativePath);
  if (!withinRoot(realRoot, candidate)) {
    throw new ToolArgumentError("path escapes the workspace");
  }
  const realCandidate = await fs.realpath(candidate);
  if (!withinRoot(realRoot, realCandidate)) {
    throw new ToolArgumentError("path escapes the workspace through a symlink");
  }
  return realCandidate;
}

export async function resolveWritable(
  root: string,
  relativePath: string,
  gitDir?: string,
): Promise<string> {
  if (typeof relativePath !== "string" || relativePath.includes("\0")) {
    throw new ToolArgumentError("path must be a normal string");
  }
  if (path.isAbsolute(relativePath)) {
    throw new ToolArgumentError("absolute paths are not allowed");
  }
  const realRoot = await fs.realpath(root);
  const requested = relativePath.replace(/\\/g, "/");
  /* 会话绑定 worktree 后，`.git/...` 写目标重定向到主仓库 gitDir 放行
     （linked worktree 下模型需要写主仓库 .git 才能 git commit），
     但 hooks/ 与 config 仍拒 —— 与 Claude Code 同款细分授权。 */
  if (gitDir && (requested === ".git" || requested.startsWith(".git/"))) {
    return resolveGitWritable(gitDir, requested);
  }
  const candidate = path.resolve(realRoot, relativePath);
  if (!withinRoot(realRoot, candidate)) {
    throw new ToolArgumentError("path escapes the workspace");
  }

  const existingTarget = await fs.lstat(candidate).catch(() => null);
  if (existingTarget) {
    if (existingTarget.isSymbolicLink()) {
      throw new ToolArgumentError("refusing to write through a symlink");
    }
    const realTarget = await fs.realpath(candidate);
    if (!withinRoot(realRoot, realTarget)) {
      throw new ToolArgumentError("path escapes the workspace through a symlink");
    }
  }

  let ancestor = path.dirname(candidate);
  while (!(await fs.stat(ancestor).catch(() => null))) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  const realAncestor = await fs.realpath(ancestor);
  if (!withinRoot(realRoot, realAncestor)) {
    throw new ToolArgumentError("path escapes the workspace through a symlink");
  }
  return candidate;
}

/**
 * 写主仓库 .git 内部文件。放行 index/refs 等 git 运行必需文件，
 * 拒 hooks/ 与 config（执行代码/改远端配置 = 提权面）。
 */
async function resolveGitWritable(
  gitDir: string,
  requested: string,
): Promise<string> {
  const rest = requested === ".git" ? "" : requested.slice(".git/".length);
  if (!rest) {
    throw new ToolArgumentError("refusing to write the .git directory itself");
  }
  if (rest === "config" || rest.startsWith("hooks/")) {
    throw new ToolArgumentError(
      "git hooks and config are not writable through the workspace",
    );
  }
  const realGit = await fs.realpath(gitDir);
  const candidate = path.resolve(realGit, rest);
  if (!withinRoot(realGit, candidate)) {
    throw new ToolArgumentError("git path escapes the repository");
  }
  const existingTarget = await fs.lstat(candidate).catch(() => null);
  if (existingTarget) {
    if (existingTarget.isSymbolicLink()) {
      throw new ToolArgumentError("refusing to write through a symlink");
    }
    const realTarget = await fs.realpath(candidate);
    if (!withinRoot(realGit, realTarget)) {
      throw new ToolArgumentError(
        "git path escapes the repository through a symlink",
      );
    }
  }
  return candidate;
}

export function relativePath(root: string, target: string): string {
  return path.relative(root, target) || ".";
}
