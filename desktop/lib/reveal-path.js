/**
 * 「在文件夹中显示」的路径闸门。
 *
 * 渲染进程只传工作区根与相对路径；主进程重新解析、校验真实落点后，才把
 * 本机路径交给 Electron shell.showItemInFolder。不允许绝对路径、越界、
 * 符号链接逃逸、目录或不存在的目标。
 */
const fs = require("node:fs");
const path = require("node:path");

function withinRoot(root, candidate) {
  return candidate === root || candidate.startsWith(root + path.sep);
}

/**
 * @param {string} workspaceRoot 工作区根目录（绝对路径）
 * @param {string} relativePath 文件相对路径
 * @returns {string} 经 realpath 校验后的文件绝对路径
 */
function resolveRevealTarget(workspaceRoot, relativePath) {
  if (typeof workspaceRoot !== "string" || !workspaceRoot.trim()) {
    throw new Error("workspace root is required");
  }
  if (
    typeof relativePath !== "string" ||
    !relativePath.trim() ||
    relativePath.includes("\0")
  ) {
    throw new Error("relative path is required");
  }
  if (path.isAbsolute(relativePath)) {
    throw new Error("absolute paths are not allowed");
  }
  const realRoot = fs.realpathSync(workspaceRoot);
  const candidate = path.resolve(realRoot, relativePath);
  if (!withinRoot(realRoot, candidate)) {
    throw new Error("path escapes the workspace");
  }
  const realTarget = fs.realpathSync(candidate);
  if (!withinRoot(realRoot, realTarget)) {
    throw new Error("path escapes the workspace through a symlink");
  }
  if (!fs.statSync(realTarget).isFile()) {
    throw new Error("target is not a file");
  }
  return realTarget;
}

/**
 * @param {string} workspaceRoot
 * @param {string} relativePath
 * @param {{ showItemInFolder?: (target: string) => void }} shellLike
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
function revealTarget(workspaceRoot, relativePath, shellLike) {
  try {
    const target = resolveRevealTarget(workspaceRoot, relativePath);
    if (typeof shellLike?.showItemInFolder !== "function") {
      return { ok: false, message: "reveal is unavailable on this host" };
    }
    shellLike.showItemInFolder(target);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

module.exports = { resolveRevealTarget, revealTarget };
