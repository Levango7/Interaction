/**
 * 执行器 git 服务（PR-028 云端工作区 P0）—— 受控的本地 git 操作。
 *
 * 安全边界：
 * - 固定 argv、shell:false；分支名/目录/URL 全部校验，不拼命令行；
 * - provider token 只经 GIT_CONFIG_COUNT/GIT_CONFIG_KEY_0/GIT_CONFIG_VALUE_0
 *   注入 http.extraHeader（不进 argv、不进响应/错误详情）；
 * - 仅 https + provider host 白名单（github.com/gitlab.com/gitee.com），
 *   allowFileUrls 仅供本地测试构造使用；
 * - 目标目录必须位于 executor root 内（realpath 约束），clone 目标必须是
 *   不存在或空目录；仓库 hooks / credential helper / http redirect 一律禁用；
 * - 同一目录串行锁；clone 超时默认 10 分钟、其余 2 分钟；仓库体积上限 1GB。
 */
"use strict";

const fs = require("fs");
const fsp = fs.promises;
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const ALLOWED_PROVIDER_HOSTS = Object.freeze(["github.com", "gitlab.com", "gitee.com"]);
const DEFAULT_CLONE_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_OP_TIMEOUT_MS = 2 * 60 * 1000;
const DEFAULT_PUSH_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_MAX_REPO_BYTES = 1024 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_AUTH_HEADER_CHARS = 4096;
const MAX_DIR_CHARS = 1024;
const MAX_COMMIT_MESSAGE_CHARS = 2000;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;

class GitServiceError extends Error {
  constructor(code, message, status = 400, details) {
    super(message);
    this.name = "GitServiceError";
    this.code = code;
    this.status = status;
    if (details !== undefined) this.details = details;
  }
}

function positiveNumber(value, fallback) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function isSafeBranch(branch) {
  if (typeof branch !== "string") return false;
  if (!BRANCH_RE.test(branch)) return false;
  if (branch.includes("..") || branch.includes("//")) return false;
  if (branch.endsWith("/") || branch.endsWith(".") || branch.endsWith(".lock")) return false;
  for (const part of branch.split("/")) {
    if (!part || part.startsWith(".") || part.endsWith(".lock") || part === "@") return false;
  }
  return true;
}

function isAllowedGitUrl(raw, options = {}) {
  if (typeof raw !== "string" || !raw || raw.length > 2048) return false;
  if (/[\u0000-\u001f\s]/.test(raw)) return false;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.search || url.hash) return false;
  const protocol = url.protocol.toLowerCase();
  if (protocol === "file:") {
    if (options.allowFileUrls !== true) return false;
    return url.host === "" && url.pathname.length > 1;
  }
  if (protocol !== "https:") return false;
  const hosts = Array.isArray(options.allowedHosts)
    ? options.allowedHosts
    : ALLOWED_PROVIDER_HOSTS;
  const host = url.hostname.toLowerCase();
  if (!hosts.map((item) => String(item).toLowerCase()).includes(host)) return false;
  if (url.port && url.port !== "443") return false;
  if (!url.pathname || url.pathname === "/" || url.pathname.includes("..")) return false;
  return true;
}

function validateAuthHeader(value) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") {
    throw new GitServiceError("git_bad_auth_header", "authHeader must be a string", 400);
  }
  const header = value.trim();
  if (!header || header.length > MAX_AUTH_HEADER_CHARS || /[\r\n\0]/.test(header)) {
    throw new GitServiceError("git_bad_auth_header", "authHeader is invalid", 400);
  }
  return header;
}

function buildGitArgs(args, options = {}) {
  const out = [
    "-c",
    "core.hooksPath=" + String(options.emptyHooksDir || ""),
    "-c",
    "credential.helper=",
    "-c",
    "http.followRedirects=false",
    "-c",
    "protocol.ext.allow=never",
    "-c",
    "protocol.file.allow=" + (options.allowFileUrls ? "always" : "never"),
    "-c",
    "submodule.recurse=false",
    "-c",
    "fetch.recurseSubmodules=false",
  ];
  return out.concat(args);
}

function buildGitEnv(baseEnv, authHeader) {
  const env = { ...(baseEnv || process.env) };
  for (const key of Object.keys(env)) {
    if (
      key === "GIT_DIR" ||
      key === "GIT_WORK_TREE" ||
      key === "GIT_INDEX_FILE" ||
      key === "GIT_ASKPASS" ||
      key === "SSH_ASKPASS" ||
      key.startsWith("GIT_CONFIG_")
    ) {
      delete env[key];
    }
  }
  env.GIT_TERMINAL_PROMPT = "0";
  env.GCM_INTERACTIVE = "never";
  const header = validateAuthHeader(authHeader);
  if (header) {
    env.GIT_CONFIG_COUNT = "1";
    env.GIT_CONFIG_KEY_0 = "http.extraHeader";
    env.GIT_CONFIG_VALUE_0 = header;
  }
  return env;
}

function secretTokens(authHeader) {
  if (!authHeader) return [];
  const list = [authHeader];
  const space = authHeader.indexOf(" ");
  if (space > 0) {
    const rest = authHeader.slice(space + 1).trim();
    if (rest) list.push(rest);
  }
  return list;
}

function sanitize(text, secrets) {
  let out = String(text || "");
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  return out;
}

/** 杀掉整个进程树（Windows 用 taskkill /T，Unix 用进程组）。 */
function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32" && child.pid) {
    try {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } catch {
      /* 进程可能已退出 */
    }
    return;
  }
  try {
    if (child.pid) process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      /* 进程可能已退出 */
    }
  }
  const hardKill = setTimeout(() => {
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch {
      /* 进程可能已退出 */
    }
  }, 1500);
  hardKill.unref?.();
}

function parseStatusPorcelainV1(output) {
  const lines = String(output || "").split(/\r?\n/);
  const header = lines.shift() || "";
  let branch = "";
  let upstream = null;
  let ahead = 0;
  let behind = 0;
  if (header.startsWith("## ")) {
    const rest = header.slice(3);
    if (rest.startsWith("No commits yet on ")) {
      branch = rest.slice("No commits yet on ".length);
    } else if (rest.startsWith("HEAD (no branch)")) {
      branch = "HEAD";
    } else {
      const infoMatch = rest.match(/ \[(.+)\]$/);
      const info = infoMatch ? infoMatch[1] : "";
      const left = infoMatch ? rest.slice(0, infoMatch.index) : rest;
      const dots = left.indexOf("...");
      branch = dots >= 0 ? left.slice(0, dots) : left;
      upstream = dots >= 0 ? left.slice(dots + 3) : null;
      const aheadMatch = info.match(/ahead (\d+)/);
      const behindMatch = info.match(/behind (\d+)/);
      if (aheadMatch) ahead = Number(aheadMatch[1]);
      if (behindMatch) behind = Number(behindMatch[1]);
    }
  }
  const entries = lines
    .filter((line) => line.length > 0)
    .map((line) => ({ status: line.slice(0, 2), path: line.slice(3) }));
  return {
    branch,
    upstream,
    ahead,
    behind,
    clean: entries.length === 0,
    entries,
    raw: String(output || ""),
  };
}

class GitService {
  constructor(options = {}) {
    this.root = path.resolve(options.root || process.cwd());
    this.allowFileUrls = options.allowFileUrls === true;
    this.allowedHosts = Array.isArray(options.allowedHosts)
      ? options.allowedHosts.map((item) => String(item))
      : ALLOWED_PROVIDER_HOSTS.slice();
    this.cloneTimeoutMs = positiveNumber(options.cloneTimeoutMs, DEFAULT_CLONE_TIMEOUT_MS);
    this.opTimeoutMs = positiveNumber(options.opTimeoutMs, DEFAULT_OP_TIMEOUT_MS);
    this.pushTimeoutMs = positiveNumber(options.pushTimeoutMs, DEFAULT_PUSH_TIMEOUT_MS);
    this.maxRepoBytes = positiveNumber(options.maxRepoBytes, DEFAULT_MAX_REPO_BYTES);
    this.hooksDir = fs.mkdtempSync(path.join(os.tmpdir(), "prism-git-hooks-"));
    this._locks = new Map();
  }

  dispose() {
    try {
      fs.rmSync(this.hooksDir, { recursive: true, force: true });
    } catch {
      /* 忽略清理失败 */
    }
    this._locks.clear();
  }

  _withLock(key, fn) {
    const previous = this._locks.get(key) || Promise.resolve();
    const next = previous.catch(() => undefined).then(fn);
    this._locks.set(key, next);
    return next.finally(() => {
      if (this._locks.get(key) === next) this._locks.delete(key);
    });
  }

  async _rootReal() {
    let real;
    try {
      real = await fsp.realpath(this.root);
    } catch {
      throw new GitServiceError("git_root_missing", "executor root does not exist", 500);
    }
    const stat = await fsp.stat(real);
    if (!stat.isDirectory()) {
      throw new GitServiceError("git_root_missing", "executor root is not a directory", 500);
    }
    return real;
  }

  _inside(root, candidate) {
    const rel = path.relative(root, candidate);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  }

  _validateDirInput(dir) {
    if (
      typeof dir !== "string" ||
      !dir.trim() ||
      dir.length > MAX_DIR_CHARS ||
      dir.includes("\0")
    ) {
      throw new GitServiceError("git_bad_dir", "dir is invalid", 400);
    }
  }

  async _resolveExistingDir(dir, rootReal) {
    this._validateDirInput(dir);
    const candidate = path.isAbsolute(dir) ? path.resolve(dir) : path.resolve(rootReal, dir);
    if (!this._inside(rootReal, candidate)) {
      throw new GitServiceError("git_path_outside_root", "directory must be inside executor root", 400);
    }
    let real;
    try {
      real = await fsp.realpath(candidate);
    } catch {
      throw new GitServiceError("git_dir_not_found", "directory does not exist", 400);
    }
    if (!this._inside(rootReal, real)) {
      throw new GitServiceError("git_path_outside_root", "directory must be inside executor root", 400);
    }
    const stat = await fsp.stat(real);
    if (!stat.isDirectory()) {
      throw new GitServiceError("git_not_directory", "target is not a directory", 400);
    }
    return real;
  }

  async _resolveCloneTarget(dir, rootReal) {
    this._validateDirInput(dir);
    const candidate = path.isAbsolute(dir) ? path.resolve(dir) : path.resolve(rootReal, dir);
    if (candidate === rootReal) {
      throw new GitServiceError("git_target_not_empty", "clone target cannot be the executor root", 409);
    }
    if (!this._inside(rootReal, candidate)) {
      throw new GitServiceError("git_path_outside_root", "directory must be inside executor root", 400);
    }
    let exists = true;
    let stat = null;
    try {
      stat = await fsp.lstat(candidate);
    } catch {
      exists = false;
    }
    if (exists) {
      if (!stat.isDirectory()) {
        throw new GitServiceError(
          "git_target_not_empty",
          "clone target already exists and is not an empty directory",
          409,
        );
      }
      const real = await fsp.realpath(candidate);
      if (!this._inside(rootReal, real)) {
        throw new GitServiceError("git_path_outside_root", "directory must be inside executor root", 400);
      }
      const entries = await fsp.readdir(real);
      if (entries.length > 0) {
        throw new GitServiceError("git_target_not_empty", "clone target is not empty", 409);
      }
      return { path: real, existed: true };
    }
    const parent = path.dirname(candidate);
    let ancestor = parent;
    while (!fs.existsSync(ancestor)) {
      const next = path.dirname(ancestor);
      if (next === ancestor) break;
      ancestor = next;
    }
    let ancestorReal;
    try {
      ancestorReal = await fsp.realpath(ancestor);
    } catch {
      throw new GitServiceError("git_path_outside_root", "directory must be inside executor root", 400);
    }
    if (!this._inside(rootReal, ancestorReal)) {
      throw new GitServiceError("git_path_outside_root", "directory must be inside executor root", 400);
    }
    await fsp.mkdir(parent, { recursive: true });
    const parentReal = await fsp.realpath(parent);
    if (!this._inside(rootReal, parentReal)) {
      throw new GitServiceError("git_path_outside_root", "directory must be inside executor root", 400);
    }
    return { path: path.join(parentReal, path.basename(candidate)), existed: false };
  }

  async _resolveRepo(dir, rootReal) {
    const real = await this._resolveExistingDir(dir, rootReal);
    const top = await this._runGit(["rev-parse", "--show-toplevel"], {
      cwd: real,
      timeoutMs: this.opTimeoutMs,
    });
    if (top.timedOut || top.exitCode !== 0) {
      throw new GitServiceError("git_not_repository", "directory is not a git repository root", 400);
    }
    let topReal;
    try {
      topReal = await fsp.realpath(top.stdout.trim());
    } catch {
      throw new GitServiceError("git_not_repository", "directory is not a git repository root", 400);
    }
    const same =
      process.platform === "win32"
        ? topReal.toLowerCase() === real.toLowerCase()
        : topReal === real;
    if (!same) {
      throw new GitServiceError("git_not_repository", "directory is not a git repository root", 400);
    }
    return real;
  }

  async _runGit(args, options = {}) {
    const authHeader = options.authHeader;
    const env = buildGitEnv(process.env, authHeader);
    const finalArgs = buildGitArgs(args, {
      emptyHooksDir: this.hooksDir,
      allowFileUrls: this.allowFileUrls,
    });
    const secrets = secretTokens(authHeader);
    const timeoutMs = positiveNumber(options.timeoutMs, this.opTimeoutMs);
    const cwd = options.cwd || this.root;
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn("git", finalArgs, {
          cwd,
          env,
          shell: false,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          detached: process.platform !== "win32",
        });
      } catch (error) {
        reject(
          new GitServiceError(
            "git_unavailable",
            sanitize(error instanceof Error ? error.message : String(error), secrets),
            500,
          ),
        );
        return;
      }
      let stdout = "";
      let stderr = "";
      let truncated = false;
      let timedOut = false;
      let settled = false;
      const append = (current, chunk) => {
        if (current.length >= MAX_OUTPUT_BYTES) {
          truncated = true;
          return current;
        }
        const next = current + chunk;
        if (next.length > MAX_OUTPUT_BYTES) {
          truncated = true;
          return next.slice(0, MAX_OUTPUT_BYTES);
        }
        return next;
      };
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk) => {
        stdout = append(stdout, String(chunk));
      });
      child.stderr?.on("data", (chunk) => {
        stderr = append(stderr, String(chunk));
      });
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs);
      timer.unref?.();
      const finish = (exitCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          exitCode,
          stdout: sanitize(stdout, secrets),
          stderr: sanitize(stderr, secrets),
          timedOut,
          ...(truncated ? { truncated: true } : {}),
        });
      };
      child.on("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          new GitServiceError(
            "git_unavailable",
            sanitize(error.message || "git executable unavailable", secrets),
            500,
          ),
        );
      });
      child.on("close", (code, signal) => {
        finish(code === null && signal ? null : code);
      });
    });
  }

  async _cleanupTarget(target) {
    await fsp.rm(target, { recursive: true, force: true }).catch(() => undefined);
  }

  async _assertRepoSize(dir) {
    let total = 0;
    const walk = async (current) => {
      const entries = await fsp.readdir(current, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        const stat = await fsp.lstat(full);
        if (stat.isSymbolicLink()) {
          total += 1;
        } else if (stat.isDirectory()) {
          await walk(full);
        } else if (stat.isFile()) {
          total += stat.size;
        }
        if (total > this.maxRepoBytes) {
          throw new GitServiceError("git_repo_too_large", "repository exceeds size limit", 413);
        }
      }
    };
    await walk(dir);
  }

  async clone(input = {}) {
    const rootReal = await this._rootReal();
    const url = input.url;
    if (
      !isAllowedGitUrl(url, {
        allowFileUrls: this.allowFileUrls,
        allowedHosts: this.allowedHosts,
      })
    ) {
      throw new GitServiceError("git_url_not_allowed", "repository URL is not allowed", 400);
    }
    const branch =
      input.branch === undefined || input.branch === null || input.branch === ""
        ? undefined
        : input.branch;
    if (branch !== undefined && !isSafeBranch(branch)) {
      throw new GitServiceError("git_invalid_branch", "branch name is invalid", 400);
    }
    const authHeader = validateAuthHeader(input.authHeader);
    const initialTarget = await this._resolveCloneTarget(input.dir, rootReal);
    return this._withLock(initialTarget.path, async () => {
      const target = await this._resolveCloneTarget(input.dir, rootReal);
      const args = ["clone"];
      if (branch !== undefined) args.push("--branch", branch, "--single-branch");
      args.push("--", url, target.path);
      const result = await this._runGit(args, {
        cwd: rootReal,
        timeoutMs: this.cloneTimeoutMs,
        authHeader,
      });
      if (result.timedOut) {
        await this._cleanupTarget(target.path);
        throw new GitServiceError("git_clone_timeout", "git clone timed out", 504);
      }
      if (result.exitCode !== 0) {
        await this._cleanupTarget(target.path);
        throw new GitServiceError("git_clone_failed", "git clone failed", 502, {
          stderr: result.stderr.slice(0, 2000),
        });
      }
      try {
        await this._assertRepoSize(target.path);
      } catch (error) {
        await this._cleanupTarget(target.path);
        if (error instanceof GitServiceError) throw error;
        throw new GitServiceError("git_clone_failed", "git clone verification failed", 502);
      }
      let real = target.path;
      try {
        real = await fsp.realpath(target.path);
      } catch {
        /* 保留原路径 */
      }
      if (!this._inside(rootReal, real)) {
        await this._cleanupTarget(target.path);
        throw new GitServiceError("git_path_outside_root", "clone target escaped executor root", 400);
      }
      return {
        ok: true,
        dir: path.relative(rootReal, real).split(path.sep).join("/"),
        branch: branch || null,
      };
    });
  }

  async fetch(input = {}) {
    const rootReal = await this._rootReal();
    const repo = await this._resolveRepo(input.dir, rootReal);
    const authHeader = validateAuthHeader(input.authHeader);
    return this._withLock(repo, async () => {
      const result = await this._runGit(["fetch", "--prune"], {
        cwd: repo,
        timeoutMs: this.opTimeoutMs,
        authHeader,
      });
      if (result.timedOut) {
        throw new GitServiceError("git_fetch_timeout", "git fetch timed out", 504);
      }
      if (result.exitCode !== 0) {
        throw new GitServiceError("git_fetch_failed", "git fetch failed", 502, {
          stderr: result.stderr.slice(0, 2000),
        });
      }
      return { ok: true, stdout: result.stdout, stderr: result.stderr };
    });
  }

  async pull(input = {}) {
    const rootReal = await this._rootReal();
    const repo = await this._resolveRepo(input.dir, rootReal);
    const authHeader = validateAuthHeader(input.authHeader);
    return this._withLock(repo, async () => {
      const result = await this._runGit(["pull", "--ff-only"], {
        cwd: repo,
        timeoutMs: this.opTimeoutMs,
        authHeader,
      });
      if (result.timedOut) {
        throw new GitServiceError("git_pull_timeout", "git pull timed out", 504);
      }
      if (result.exitCode !== 0) {
        const combined = result.stderr + "\n" + result.stdout;
        if (/Not possible to fast-forward/i.test(combined)) {
          throw new GitServiceError(
            "git_pull_not_fast_forward",
            "pull cannot fast-forward; resolve divergence manually",
            409,
            { stderr: result.stderr.slice(0, 2000) },
          );
        }
        if (/Your local changes.*would be overwritten/i.test(combined)) {
          throw new GitServiceError(
            "git_pull_dirty_worktree",
            "pull would overwrite local changes",
            409,
            { stderr: result.stderr.slice(0, 2000) },
          );
        }
        throw new GitServiceError("git_pull_failed", "git pull failed", 502, {
          stderr: result.stderr.slice(0, 2000),
        });
      }
      return { ok: true, stdout: result.stdout, stderr: result.stderr };
    });
  }

  async commit(input = {}) {
    const rootReal = await this._rootReal();
    const repo = await this._resolveRepo(input.dir, rootReal);
    if (typeof input.message !== "string" || !input.message.trim()) {
      throw new GitServiceError("git_bad_commit_message", "commit message is required", 400);
    }
    const message = input.message;
    if (message.length > MAX_COMMIT_MESSAGE_CHARS || message.includes("\0")) {
      throw new GitServiceError("git_bad_commit_message", "commit message is invalid", 400);
    }
    return this._withLock(repo, async () => {
      const before = await this._runGit(["status", "--porcelain"], {
        cwd: repo,
        timeoutMs: this.opTimeoutMs,
      });
      if (before.timedOut) {
        throw new GitServiceError("git_status_timeout", "git status timed out", 504);
      }
      if (before.exitCode !== 0) {
        throw new GitServiceError("git_status_failed", "git status failed", 502, {
          stderr: before.stderr.slice(0, 2000),
        });
      }
      if (!before.stdout.trim()) {
        throw new GitServiceError("git_nothing_to_commit", "nothing to commit", 409);
      }
      const add = await this._runGit(["add", "-A"], {
        cwd: repo,
        timeoutMs: this.opTimeoutMs,
      });
      if (add.timedOut) {
        throw new GitServiceError("git_commit_timeout", "git add timed out", 504);
      }
      if (add.exitCode !== 0) {
        throw new GitServiceError("git_commit_failed", "git add failed", 502, {
          stderr: add.stderr.slice(0, 2000),
        });
      }
      const result = await this._runGit(["commit", "-m", message], {
        cwd: repo,
        timeoutMs: this.opTimeoutMs,
      });
      if (result.timedOut) {
        throw new GitServiceError("git_commit_timeout", "git commit timed out", 504);
      }
      if (result.exitCode !== 0) {
        throw new GitServiceError("git_commit_failed", "git commit failed", 502, {
          stderr: result.stderr.slice(0, 2000),
        });
      }
      return { ok: true, stdout: result.stdout, stderr: result.stderr };
    });
  }

  async push(input = {}) {
    const rootReal = await this._rootReal();
    const repo = await this._resolveRepo(input.dir, rootReal);
    const authHeader = validateAuthHeader(input.authHeader);
    return this._withLock(repo, async () => {
      const result = await this._runGit(["push"], {
        cwd: repo,
        timeoutMs: this.pushTimeoutMs,
        authHeader,
      });
      if (result.timedOut) {
        throw new GitServiceError("git_push_timeout", "git push timed out", 504);
      }
      if (result.exitCode !== 0) {
        const combined = result.stderr + "\n" + result.stdout;
        if (/non-fast-forward|fetch first|\[rejected\]|Updates were rejected/i.test(combined)) {
          throw new GitServiceError(
            "git_push_rejected",
            "push was rejected by the remote; fetch and reconcile first",
            409,
            { stderr: result.stderr.slice(0, 2000) },
          );
        }
        throw new GitServiceError("git_push_failed", "git push failed", 502, {
          stderr: result.stderr.slice(0, 2000),
        });
      }
      return { ok: true, stdout: result.stdout, stderr: result.stderr };
    });
  }

  async checkout(input = {}) {
    const rootReal = await this._rootReal();
    const repo = await this._resolveRepo(input.dir, rootReal);
    if (!isSafeBranch(input.branch)) {
      throw new GitServiceError("git_invalid_branch", "branch name is invalid", 400);
    }
    const branch = input.branch;
    return this._withLock(repo, async () => {
      const status = await this._runGit(["status", "--porcelain"], {
        cwd: repo,
        timeoutMs: this.opTimeoutMs,
      });
      if (status.timedOut) {
        throw new GitServiceError("git_status_timeout", "git status timed out", 504);
      }
      if (status.exitCode !== 0) {
        throw new GitServiceError("git_status_failed", "git status failed", 502, {
          stderr: status.stderr.slice(0, 2000),
        });
      }
      if (status.stdout.trim()) {
        throw new GitServiceError(
          "git_checkout_dirty",
          "working tree has uncommitted changes; commit or discard them before switching branches",
          409,
        );
      }
      const result = await this._runGit(["checkout", branch], {
        cwd: repo,
        timeoutMs: this.opTimeoutMs,
      });
      if (result.timedOut) {
        throw new GitServiceError("git_checkout_timeout", "git checkout timed out", 504);
      }
      if (result.exitCode !== 0) {
        const combined = result.stderr + "\n" + result.stdout;
        if (/did not match any file\(s\) known to git|pathspec .* did not match/i.test(combined)) {
          throw new GitServiceError("git_branch_not_found", "branch does not exist", 404, {
            stderr: result.stderr.slice(0, 2000),
          });
        }
        throw new GitServiceError("git_checkout_failed", "git checkout failed", 502, {
          stderr: result.stderr.slice(0, 2000),
        });
      }
      return { ok: true, branch, stdout: result.stdout, stderr: result.stderr };
    });
  }

  async status(input = {}) {
    const rootReal = await this._rootReal();
    const repo = await this._resolveRepo(input.dir, rootReal);
    return this._withLock(repo, async () => {
      const result = await this._runGit(["status", "--porcelain=v1", "-b"], {
        cwd: repo,
        timeoutMs: this.opTimeoutMs,
      });
      if (result.timedOut) {
        throw new GitServiceError("git_status_timeout", "git status timed out", 504);
      }
      if (result.exitCode !== 0) {
        throw new GitServiceError("git_status_failed", "git status failed", 502, {
          stderr: result.stderr.slice(0, 2000),
        });
      }
      return parseStatusPorcelainV1(result.stdout);
    });
  }

  async branches(input = {}) {
    const rootReal = await this._rootReal();
    const repo = await this._resolveRepo(input.dir, rootReal);
    return this._withLock(repo, async () => {
      const result = await this._runGit(
        ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"],
        { cwd: repo, timeoutMs: this.opTimeoutMs },
      );
      if (result.timedOut) {
        throw new GitServiceError("git_branches_timeout", "git branches timed out", 504);
      }
      if (result.exitCode !== 0) {
        throw new GitServiceError("git_branches_failed", "git branches failed", 502, {
          stderr: result.stderr.slice(0, 2000),
        });
      }
      const local = [];
      const remote = [];
      for (const line of result.stdout.split(/\r?\n/)) {
        if (line.startsWith("refs/heads/")) {
          local.push(line.slice("refs/heads/".length));
        } else if (line.startsWith("refs/remotes/")) {
          const name = line.slice("refs/remotes/".length);
          if (!name.endsWith("/HEAD")) remote.push(name);
        }
      }
      return { local, remote };
    });
  }

  async diff(input = {}) {
    const rootReal = await this._rootReal();
    const repo = await this._resolveRepo(input.dir, rootReal);
    return this._withLock(repo, async () => {
      const result = await this._runGit(["diff", "--stat"], {
        cwd: repo,
        timeoutMs: this.opTimeoutMs,
      });
      if (result.timedOut) {
        throw new GitServiceError("git_diff_timeout", "git diff timed out", 504);
      }
      if (result.exitCode !== 0) {
        throw new GitServiceError("git_diff_failed", "git diff failed", 502, {
          stderr: result.stderr.slice(0, 2000),
        });
      }
      return { stat: result.stdout };
    });
  }
}

module.exports = {
  GitService,
  GitServiceError,
  ALLOWED_PROVIDER_HOSTS,
  DEFAULT_CLONE_TIMEOUT_MS,
  DEFAULT_OP_TIMEOUT_MS,
  DEFAULT_PUSH_TIMEOUT_MS,
  DEFAULT_MAX_REPO_BYTES,
  MAX_COMMIT_MESSAGE_CHARS,
  isAllowedGitUrl,
  isSafeBranch,
  buildGitArgs,
  buildGitEnv,
  parseStatusPorcelainV1,
};
