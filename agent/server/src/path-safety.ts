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

export function relativePath(root: string, target: string): string {
  return path.relative(root, target) || ".";
}
