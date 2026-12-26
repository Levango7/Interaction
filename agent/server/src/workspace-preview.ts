import fsp from "node:fs/promises";
import { relativePath, resolveReadable } from "./path-safety.js";
import { isSensitivePath } from "./workspace-tools.js";

/**
 * 用户界面里的「只读文件预览」上限与 Agent 的 workspace_read 保持一致。
 * 预览不执行工具、不触发审批，也不改变任何文件，因此只复用只读路径校验。
 */
export const MAX_PREVIEW_BYTES = 200_000;

export interface WorkspaceFilePreview {
  path: string;
  size: number;
  content: string;
}

export async function readWorkspaceFilePreview(
  root: string,
  requested: string,
): Promise<WorkspaceFilePreview> {
  const normalizedRequest = requested.trim();
  if (!normalizedRequest) {
    throw new Error("path is required");
  }
  if (isSensitivePath(normalizedRequest)) {
    throw new Error("this file cannot be previewed");
  }
  const file = await resolveReadable(root, normalizedRequest);
  const relative = relativePath(root, file).replace(/\\/g, "/");
  if (isSensitivePath(relative)) {
    throw new Error("this file cannot be previewed");
  }
  const stat = await fsp.stat(file);
  if (!stat.isFile()) {
    throw new Error("not a file");
  }
  if (stat.size > MAX_PREVIEW_BYTES) {
    throw new Error("file is too large to preview (max 200 KB)");
  }
  const buffer = await fsp.readFile(file);
  if (buffer.includes(0)) {
    throw new Error("binary file cannot be previewed");
  }
  return {
    path: relative,
    size: stat.size,
    content: buffer.toString("utf8"),
  };
}
