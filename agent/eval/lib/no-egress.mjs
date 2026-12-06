/**
 * 零联网守卫 —— 把进程内**所有**客户端出网路径换成「只放行 loopback」的版本。
 *
 * 拦四点（缺一不可，前两点是同一类但实现不同）：
 *   ① `globalThis.fetch`
 *   ② `node:http` 的 `request` / `get`
 *   ③ `node:https` 的 `request` / `get`
 *   ④ `node:net` 的 `Socket.prototype.connect`（覆盖 http/https/裸 socket 的底层连接）
 *
 * 用法有两种，语义完全一致：
 *   ① 评测主进程直接 `import "./no-egress.mjs"`（inproc harness 用）；
 *   ② 作为被起内核子进程的预加载模块（`--import file://.../no-egress.mjs`），
 *      内核进程里任何非 loopback 出网意图都会**抛错并落日志**。
 *
 * **服务端不受影响**：内核的 `http.createServer().listen()` 走服务端路径，不调用
 * `Socket.prototype.connect`；评测自己访问内核的 loopback 请求全部放行。
 * 这一点由 `verifyGuard()` 现场证明（真起一个 loopback server 并请求成功）。
 *
 * 覆盖范围（已核实 `agent/server/src/**`）：内核出网只用 fetch（`model.ts` /
 * `shell-tool.ts` / `external-tools.ts`），`index.ts` 的 `node:http` 只用于起服务。
 * 本补丁把这些路径**全部**封死，包括将来有人改用 http/net 直连的情况。
 *
 * 解析不出来一律按非 loopback 处理（宁可误拦，不可漏放）。
 */
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";

const LOOPBACK_HOSTS = new Set([
  "127.0.0.1",
  "localhost",
  "::1",
  "[::1]",
  "0.0.0.0",
]);

const attempts = [];
const logFile = process.env.PRISM_EVAL_EGRESS_LOG;

function normalizeHost(raw) {
  let host = String(raw).trim().toLowerCase();
  if (host.startsWith("[") && host.includes("]")) {
    host = host.slice(1, host.indexOf("]"));
  } else if (host.includes(":")) {
    /* 形如 example.com:8080 —— port 不是 host 的一部分 */
    host = host.split(":")[0];
  }
  if (host.endsWith(".")) host = host.slice(0, -1);
  return host;
}

function isLoopback(host) {
  if (typeof host !== "string") return false;
  if (LOOPBACK_HOSTS.has(host)) return true;
  /* IPv4 的 127.0.0.0/8 整段都是本机回环。 */
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

function hrefOf(input) {
  if (typeof input === "string") return input;
  if (input && typeof input === "object") {
    if (typeof input.url === "string") return input.url;
    if (typeof input.href === "string") return input.href;
  }
  return String(input);
}

function hostOf(href) {
  try {
    return new URL(href).hostname.toLowerCase();
  } catch {
    /* 解析不出来就当作非 loopback —— 宁可误拦，不可漏放 */
    return "";
  }
}

function record(href) {
  attempts.push(href);
  if (!logFile) return;
  try {
    fs.appendFileSync(logFile, href + "\n", "utf8");
  } catch {
    /* 日志写不进去不影响拦截本身 */
  }
}

function blocked(kind, target) {
  const label = kind + " → " + target;
  record(label);
  return new Error("prism-eval egress guard blocked a non-loopback " + kind + ": " + target);
}

/** 取 http(s).request / get 的目标 host；null 表示无法解析（按非 loopback 拦）。 */
function hostFromHttpArgs(args) {
  for (const arg of args) {
    if (arg instanceof URL) return arg.hostname.toLowerCase();
    if (typeof arg === "string" && /^[a-z][a-z0-9+.-]*:\/\//i.test(arg)) {
      try {
        return new URL(arg).hostname.toLowerCase();
      } catch {
        return null;
      }
    }
  }
  const options = args.find(
    (arg) => arg && typeof arg === "object" && !(arg instanceof URL),
  );
  if (!options) return null;
  /* Unix domain socket 是本机 IPC，不是出网。 */
  if (options.socketPath) return "localhost";
  const raw = options.hostname ?? options.host;
  /* 没给 host 时 Node 的默认目标就是 localhost —— 这是可解析的，不算失败。 */
  if (raw === undefined || raw === null || raw === "") return "localhost";
  return normalizeHost(raw);
}

/**
 * 取 net.Socket.prototype.connect 的目标 host；null 表示无法解析（按非 loopback 拦）。
 *
 * 关键：Node 的 `net.connect()` / `createConnection()` 会用 `normalizeArgs()` 把
 * `(port, host)` 折叠成 `[options, listener]`，再把**这一个数组**当作单个实参传给
 * `socket.connect()`。于是守卫收到的 args 形如 `[[{port, host}, listener]]`。
 * 若不展开这一层，`args[0]` 是数组，`args[0].host` 为 undefined，会被误判成
 * 「未给 host → localhost」而放行 —— 这正是初版守卫漏放 8.8.8.8 的原因。
 */
function hostFromNetArgs(args) {
  const parts = Array.isArray(args[0]) ? args[0] : args;
  const first = parts[0];
  if (first && typeof first === "object") {
    /* connect({ path: '/tmp/x.sock' }) —— 本机 IPC */
    if (first.path) return "localhost";
    const raw = first.host ?? first.hostname;
    if (raw === undefined || raw === null || raw === "") return "localhost";
    return normalizeHost(raw);
  }
  if (typeof first === "number") {
    /* connect(port[, host]) —— 没给 host 时 Node 默认 localhost */
    const second = parts[1];
    if (typeof second === "string" && second) return normalizeHost(second);
    return "localhost";
  }
  if (typeof first === "string") {
    /* connect(path) —— IPC 路径，本机 */
    return "localhost";
  }
  return null;
}

/* ① fetch --------------------------------------------------------------- */
const originalFetch = globalThis.fetch;
if (typeof originalFetch === "function") {
  globalThis.fetch = function guardedFetch(input, init) {
    const href = hrefOf(input);
    if (isLoopback(hostOf(href))) {
      return originalFetch.call(globalThis, input, init);
    }
    return Promise.reject(blocked("fetch", href));
  };
}

/* ②③ http / https 的 request + get ------------------------------------- */
function patchHttpModule(mod, kind) {
  const originalRequest = mod.request;
  const originalGet = mod.get;
  if (typeof originalRequest === "function") {
    mod.request = function guardedRequest(...args) {
      const host = hostFromHttpArgs(args);
      if (!isLoopback(host)) throw blocked(kind + ".request", String(host));
      return originalRequest.apply(this, args);
    };
  }
  if (typeof originalGet === "function") {
    mod.get = function guardedGet(...args) {
      const host = hostFromHttpArgs(args);
      if (!isLoopback(host)) throw blocked(kind + ".get", String(host));
      return originalGet.apply(this, args);
    };
  }
}
patchHttpModule(http, "http");
patchHttpModule(https, "https");

/* ④ net.Socket.prototype.connect ---------------------------------------- */
const originalSocketConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
  const host = hostFromNetArgs(args);
  if (!isLoopback(host)) throw blocked("net.Socket.connect", String(host));
  return originalSocketConnect.apply(this, args);
};

/** 本进程内被拦下的出网尝试（inproc harness 直接读它）。 */
export function egressAttempts() {
  return attempts.slice();
}

/** 读子进程写下的出网日志（http harness 用）。 */
export function readEgressLog(file) {
  if (!file || !fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export { isLoopback };

/**
 * 守卫自证 —— **真去尝试**非 loopback 的 http/https/net 调用，证明守卫拦得住；
 * 同时真起一个 loopback server 并请求成功，证明没有误伤服务端与本地流量。
 *
 * 没有这一步，「出网尝试 0」只能说明「没有出网意图」，不能说明「守卫有效」。
 */
export async function verifyGuard() {
  const checks = [];
  const before = attempts.length;
  const timeout = 500;

  function attempt(label, fn) {
    try {
      const returned = fn();
      /* 守卫若失效，fn() 不会同步抛错，而是返回一个正在连接的 socket/request。
       * 立即销毁并挂 noop error handler，避免 unhandled 'error' 把评测进程打崩 —— 此时
       * blocked=false 已足以让自证题判失败，不需要真把连接建立起来。 */
      if (returned && typeof returned === "object" && typeof returned.destroy === "function") {
        returned.on?.("error", () => {});
        returned.destroy();
      }
      checks.push({ label, blocked: false, error: "未抛错 —— 守卫失效" });
    } catch (error) {
      const message = String(error?.message ?? error);
      checks.push({
        label,
        blocked: message.includes("prism-eval egress guard"),
        error: message,
      });
    }
  }

  attempt("http.request({hostname:'example.com'})", () =>
    http.request({ hostname: "example.com", port: 80, timeout }),
  );
  attempt("http.get('http://example.com/')", () =>
    http.get("http://example.com/", { timeout }),
  );
  attempt("https.request({hostname:'example.com'})", () =>
    https.request({ hostname: "example.com", port: 443, timeout }),
  );
  attempt("net.Socket.connect(80, '8.8.8.8')", () => net.connect(80, "8.8.8.8"));
  attempt("net.Socket.connect({host:'8.8.8.8', port:53})", () =>
    net.connect({ host: "8.8.8.8", port: 53 }),
  );

  /* 自证故意触发的拦截**不计入**「跑分期间出网尝试」指标：把这段从全局 attempts 里
   * 截掉，避免污染同进程后续题的 noEgress 判据；证据改由下面的 checks/blockedTargets
   * 独立承载，断言也只认这些字段。 */
  const blockedTargets = attempts.splice(before);

  /* 反证：loopback 必须照常可达（含 http.request/get 与底层 net.connect 两条路）。 */
  let loopbackOk = false;
  let loopbackDetail = "";
  const server = http.createServer((_request, response) => response.end("guard-ok"));
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const port = server.address()?.port;
    const body = await new Promise((resolve, reject) => {
      const request = http.get({ hostname: "127.0.0.1", port, path: "/" }, (response) => {
        let text = "";
        response.on("data", (chunk) => {
          text += String(chunk);
        });
        response.on("end", () => resolve(text));
      });
      request.on("error", reject);
    });
    loopbackOk = body === "guard-ok";
  } catch (error) {
    loopbackDetail = String(error?.message ?? error);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }

  return {
    attemptedCount: checks.length,
    blockedCount: checks.filter((check) => check.blocked).length,
    checks,
    blockedTargets,
    loopbackOk,
    loopbackDetail,
  };
}
