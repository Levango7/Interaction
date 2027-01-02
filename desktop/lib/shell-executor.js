/**
 * 桌面版本地执行器 —— 只监听 loopback，供内核的 shell_run 与云端工作区 git
 * 服务（`/git/*`，见 git-service.js）调用。
 *
 * 安全边界：
 * - 只绑定 127.0.0.1，随机高熵 Bearer token；拒绝带 Origin 的浏览器请求（内核用 Node fetch，不带 Origin）。
 * - 内核侧 shell_run 仍然 requiresApproval=true，每条命令都要用户审批；执行器不是权限闸门，
 *   它是"宿主提供的那双手"。
 * - 命令以当前桌面用户权限运行，因此审批卡必须展示完整命令；超时/取消会杀掉整个进程树。
 * - 输出限长（每流 512KB）并标记 truncated；超时默认 30s，小于 shell-tool 的 35s HTTP 超时。
 * - `/git/*` 与 `/run` 共用同一 token/root/Origin 拒绝；git 操作固定 argv（见 git-service.js）。
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn, spawnSync } = require("child_process");
const { GitService, GitServiceError } = require("./git-service.js");

const MAX_BODY_BYTES = 32 * 1024;
const MAX_COMMAND_CHARS = 4_000;
const MAX_OUTPUT_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;

function writeJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function tokenMatches(header, expected) {
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
  const got = Buffer.from(header.slice("Bearer ".length), "utf8");
  const want = Buffer.from(expected, "utf8");
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("body too large"), { status: 413, code: "body_too_large" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error("invalid JSON body"), { status: 400, code: "invalid_json" }));
      }
    });
    req.on("error", (error) => reject(error));
  });
}

/** 选当前平台的 shell：Windows 用 PowerShell（与命令面板的 PS> 提示一致），其它用 sh。 */
function shellSpec(command) {
  if (process.platform === "win32") {
    const roots = [
      process.env.SystemRoot,
      process.env.windir,
      process.env.ComSpec ? path.dirname(path.dirname(process.env.ComSpec)) : "",
    ].filter(Boolean);
    for (const root of roots) {
      const ps = path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      if (fs.existsSync(ps)) {
        return {
          file: ps,
          /* Windows PowerShell 5.1 对失败的 native 命令只返回 1；显式把
             $LASTEXITCODE 作为进程退出码，shell_run 才能拿到真实退出码。 */
          args: [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n" +
              "$OutputEncoding = [System.Text.Encoding]::UTF8\n" +
              command +
              "\nif ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }",
          ],
        };
      }
    }
    const comspec = process.env.ComSpec || "cmd.exe";
    return { file: comspec, args: ["/d", "/s", "/c", command] };
  }
  return { file: process.env.SHELL || "/bin/sh", args: ["-c", command] };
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

class LocalShellExecutor {
  constructor(options = {}) {
    this.root = path.resolve(options.root || process.cwd());
    this.token = options.token || crypto.randomBytes(24).toString("hex");
    this.timeoutMs =
      Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? Math.floor(options.timeoutMs)
        : DEFAULT_TIMEOUT_MS;
    this.maxOutputBytes =
      Number.isFinite(options.maxOutputBytes) && options.maxOutputBytes > 0
        ? Math.floor(options.maxOutputBytes)
        : MAX_OUTPUT_BYTES;
    this.server = null;
    this.port = 0;
    this.url = null;
    this._active = new Set();
    const gitOptions =
      options.git && typeof options.git === "object" ? options.git : {};
    this.git = new GitService({ ...gitOptions, root: this.root });
  }

  start() {
    if (this.server) {
      return Promise.resolve({ url: this.url, token: this.token, port: this.port });
    }
    this.server = http.createServer((req, res) => {
      void this._handle(req, res);
    });
    return new Promise((resolve, reject) => {
      const onError = (error) => {
        this.server = null;
        reject(error);
      };
      this.server.once("error", onError);
      this.server.listen(0, "127.0.0.1", () => {
        this.server.removeListener("error", onError);
        const address = this.server.address();
        this.port = address && typeof address === "object" ? address.port : 0;
        this.url = "http://127.0.0.1:" + String(this.port);
        resolve({ url: this.url, token: this.token, port: this.port });
      });
    });
  }

  stop() {
    const server = this.server;
    this.server = null;
    this.url = null;
    this.port = 0;
    this.git.dispose();
    for (const kill of this._active) {
      try {
        kill();
      } catch {
        /* 忽略 */
      }
    }
    this._active.clear();
    if (!server) return Promise.resolve();
    return new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
      // 兜底：连接迟迟不关时不阻塞退出
      const timer = setTimeout(resolve, 2000);
      timer.unref?.();
    });
  }

  async _handle(req, res) {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname.startsWith("/git/")) {
      /* 浏览器跨站页面会带 Origin；内核的 Node fetch 不带，一律拒绝。 */
      if (req.headers.origin) {
        writeJson(res, 403, { error: "origin_not_allowed" });
        return;
      }
      if (!tokenMatches(req.headers.authorization, this.token)) {
        writeJson(res, 401, { error: "unauthorized" });
        return;
      }
      await this._handleGit(req, res, url);
      return;
    }
    if (url.pathname !== "/run") {
      writeJson(res, 404, { error: "not_found" });
      return;
    }
    if (req.method !== "POST") {
      writeJson(res, 405, { error: "method_not_allowed" });
      return;
    }
    /* 浏览器跨站页面会带 Origin；内核的 Node fetch 不带，一律拒绝。 */
    if (req.headers.origin) {
      writeJson(res, 403, { error: "origin_not_allowed" });
      return;
    }
    if (!tokenMatches(req.headers.authorization, this.token)) {
      writeJson(res, 401, { error: "unauthorized" });
      return;
    }
    const contentType = String(req.headers["content-type"] || "").toLowerCase();
    if (!contentType.startsWith("application/json")) {
      writeJson(res, 415, { error: "unsupported_media_type" });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      writeJson(res, error.status || 400, { error: error.code || "bad_request" });
      return;
    }
    const command = typeof body.command === "string" ? body.command.trim() : "";
    if (!command || command.length > MAX_COMMAND_CHARS) {
      writeJson(res, 400, { error: "bad_command" });
      return;
    }
    let cwd = this.root;
    if (body.cwd !== undefined) {
      if (typeof body.cwd !== "string" || !body.cwd.trim()) {
        writeJson(res, 400, { error: "bad_cwd" });
        return;
      }
      cwd = path.resolve(body.cwd);
      let stat;
      try {
        stat = await fs.promises.stat(cwd);
      } catch {
        writeJson(res, 400, { error: "cwd_not_found" });
        return;
      }
      if (!stat.isDirectory()) {
        writeJson(res, 400, { error: "cwd_not_directory" });
        return;
      }
    }

    let kill = null;
    let aborted = false;
    res.on("close", () => {
      if (!res.writableEnded) {
        aborted = true;
        if (kill) kill();
      }
    });

    const result = await new Promise((resolve) => {
      let settled = false;
      let stdout = "";
      let stderr = "";
      let truncated = false;
      let timedOut = false;
      const { file, args } = shellSpec(command);
      let child;
      try {
        child = spawn(file, args, {
          cwd,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          detached: process.platform !== "win32",
        });
      } catch (error) {
        resolve({
          exitCode: null,
          stdout: "",
          stderr: error instanceof Error ? error.message : String(error),
          timedOut: false,
        });
        return;
      }
      kill = () => killTree(child);
      this._active.add(kill);
      if (aborted) kill();

      const append = (current, chunk) => {
        if (current.length >= this.maxOutputBytes) {
          truncated = true;
          return current;
        }
        const next = current + chunk;
        if (next.length > this.maxOutputBytes) {
          truncated = true;
          return next.slice(0, this.maxOutputBytes);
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
        kill();
      }, this.timeoutMs);
      timer.unref?.();

      const finish = (exitCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this._active.delete(kill);
        resolve({
          exitCode,
          stdout,
          stderr,
          timedOut,
          ...(truncated ? { truncated: true } : {}),
        });
      };
      child.on("error", (error) => {
        stderr = append(stderr, (stderr ? "\n" : "") + error.message);
        finish(null);
      });
      child.on("close", (code, signal) => {
        finish(code === null && signal ? null : code);
      });
    });

    if (!res.writableEnded) writeJson(res, 200, result);
  }

  async _handleGit(req, res, url) {
    const { pathname } = url;
    try {
      if (
        pathname === "/git/status" ||
        pathname === "/git/branches" ||
        pathname === "/git/diff"
      ) {
        if (req.method !== "GET") {
          writeJson(res, 405, { error: "method_not_allowed" });
          return;
        }
        const dir = url.searchParams.get("dir");
        if (!dir) {
          throw new GitServiceError("git_bad_request", "dir is required", 400);
        }
        let result;
        if (pathname === "/git/status") result = await this.git.status({ dir });
        else if (pathname === "/git/branches") result = await this.git.branches({ dir });
        else result = await this.git.diff({ dir });
        writeJson(res, 200, result);
        return;
      }
      if (
        pathname === "/git/clone" ||
        pathname === "/git/fetch" ||
        pathname === "/git/pull" ||
        pathname === "/git/commit" ||
        pathname === "/git/push" ||
        pathname === "/git/checkout"
      ) {
        if (req.method !== "POST") {
          writeJson(res, 405, { error: "method_not_allowed" });
          return;
        }
        const contentType = String(req.headers["content-type"] || "").toLowerCase();
        if (!contentType.startsWith("application/json")) {
          writeJson(res, 415, { error: "unsupported_media_type" });
          return;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          writeJson(res, error.status || 400, { error: error.code || "bad_request" });
          return;
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          writeJson(res, 400, { error: "git_bad_request", detail: "JSON body must be an object" });
          return;
        }
        let result;
        if (pathname === "/git/clone") result = await this.git.clone(body);
        else if (pathname === "/git/fetch") result = await this.git.fetch(body);
        else if (pathname === "/git/pull") result = await this.git.pull(body);
        else if (pathname === "/git/commit") result = await this.git.commit(body);
        else if (pathname === "/git/push") result = await this.git.push(body);
        else result = await this.git.checkout(body);
        writeJson(res, 200, result);
        return;
      }
      writeJson(res, 404, { error: "not_found" });
    } catch (error) {
      if (error instanceof GitServiceError) {
        const payload = { error: error.code, detail: error.message };
        if (error.details && typeof error.details === "object") {
          payload.details = error.details;
        }
        writeJson(res, error.status || 400, payload);
        return;
      }
      writeJson(res, 500, {
        error: "git_internal_error",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

module.exports = { LocalShellExecutor, MAX_COMMAND_CHARS, MAX_OUTPUT_BYTES, DEFAULT_TIMEOUT_MS };
