/**
 * 内核子进程宿主 —— 桌面端与 Agent 内核之间的唯一接缝。
 *
 * 为什么用**子进程**而不是在主进程里 import 内核：
 * ① 符合内核架构 A2「宿主可替换」：桌面端只是又一个宿主，走同一条 HTTP/SSE 契约；
 * ② 内核崩溃不会带走整个应用（主进程还活着，可以重启内核并提示用户）；
 * ③ `utilityProcess` 用的是 Electron 自带的 Node 运行时，**不需要额外打包 node.exe**。
 *
 * 端口与凭据：
 * - 端口交给**内核自己选**（AGENT_PORT=0，OS 挑空闲端口），内核启动后从 stdout
 *   回报实际端口。宿主若自己去「先占一个端口再释放」会有竞态，多开必撞。
 * - 每次启动生成一个一次性随机 token，渲染进程经 preload 拿到后按 Bearer 头带上。
 *   token 只在本次进程生命周期内有效，不落盘。
 */
const path = require("path");
const crypto = require("crypto");
const { utilityProcess } = require("electron");

const LISTEN_RE = /\[prism-agent\] listening on http:\/\/([^:/]+):(\d+)/;
const START_TIMEOUT_MS = 20_000;

class KernelHost {
  /**
   * @param {object} options
   * @param {string} options.entry        内核入口（dist/index.js）
   * @param {string} options.workspaceRoot 工作区根目录
   * @param {string} options.dbPath        SQLite 文件路径
   * @param {object} options.model         模型配置 { base, model, key, temperature }
   * @param {(line: string) => void} [options.onLog]
   */
  constructor(options) {
    this.entry = options.entry;
    this.workspaceRoot = options.workspaceRoot;
    this.dbPath = options.dbPath;
    this.model = options.model || {};
    this.webDir = options.webDir || null;
    this.externalToolUrl = options.externalToolUrl || null;
    this.externalToolToken = options.externalToolToken || null;
    this.shellExecutor = options.shellExecutor || null;
    this.onLog = options.onLog || (() => {});
    /** 内核在**成功启动之后**意外退出时通知宿主（主动 stop/restart 不触发）。 */
    this.onExit = options.onExit || (() => {});
    this.child = null;
    this.port = null;
    this.token = null;
  }

  /** 组装内核环境变量。模型配置为空 ⇒ 内核跑确定性 demo 模型（离线可演示）。 */
  buildEnv() {
    const env = Object.assign({}, process.env, {
      AGENT_HOST: "127.0.0.1",
      AGENT_PORT: "0",
      AGENT_AUTH_TOKEN: this.token,
      AGENT_WORKSPACE: this.workspaceRoot,
      AGENT_DB: this.dbPath,
    });
    // 单价 env 先一律清掉：内核的金额只能来自用户在本机配置的表单，
    // 不能让宿主进程自己的 AGENT_MODEL_PRICE_* 渗透进来变成「看起来像真的」金额。
    // 下面确认模型配置两档齐全后再显式注入。
    delete env.AGENT_MODEL_PRICE_INPUT;
    delete env.AGENT_MODEL_PRICE_OUTPUT;
    delete env.AGENT_MODEL_PRICE_CURRENCY;
    // 界面目录显式给：桌面端把内核与界面放在不同目录，靠相对路径推断会错位。
    if (this.webDir) env.AGENT_WEB_DIR = this.webDir;
    // 宿主工具服务（场景桥）：内核据此拿到工坊的场景工具目录并回调执行。
    if (this.externalToolUrl) {
      env.AGENT_EXTERNAL_TOOL_URL = this.externalToolUrl;
      env.AGENT_EXTERNAL_TOOL_TOKEN = this.externalToolToken || "";
    }
    // shell 执行器：由桌面主进程启动并注入；先清掉宿主进程里可能残留的外部 executor，
    // 避免用户 shell 里的旧变量把命令指向别的服务。
    delete env.AGENT_SHELL_EXECUTOR_URL;
    delete env.AGENT_SHELL_EXECUTOR_TOKEN;
    if (this.shellExecutor && this.shellExecutor.url && this.shellExecutor.token) {
      env.AGENT_SHELL_EXECUTOR_URL = this.shellExecutor.url;
      env.AGENT_SHELL_EXECUTOR_TOKEN = this.shellExecutor.token;
    }
    if (this.model && this.model.key) {
      env.AGENT_MODEL_PROVIDER = "openai";
      env.AGENT_MODEL_API_KEY = this.model.key;
      if (this.model.base) env.AGENT_MODEL_BASE_URL = this.model.base;
      if (this.model.model) env.AGENT_MODEL_NAME = this.model.model;
      if (typeof this.model.temperature === "number") {
        env.AGENT_MODEL_TEMPERATURE = String(this.model.temperature);
      }
      // 单价：两档都合法才注入，和内核 pricing.ts 同口径。
      // 没有 Key 的 demo 分支下面会显式删掉这些变量，避免继承宿主的 env 造成假金额。
      if (
        typeof this.model.priceInput === "number" &&
        Number.isFinite(this.model.priceInput) &&
        this.model.priceInput >= 0 &&
        typeof this.model.priceOutput === "number" &&
        Number.isFinite(this.model.priceOutput) &&
        this.model.priceOutput >= 0
      ) {
        env.AGENT_MODEL_PRICE_INPUT = String(this.model.priceInput);
        env.AGENT_MODEL_PRICE_OUTPUT = String(this.model.priceOutput);
        env.AGENT_MODEL_PRICE_CURRENCY = this.model.currency || "¥";
      }
    } else {
      // 没配 Key ⇒ 强制 demo。**不能**留 AGENT_MODEL_PROVIDER=openai 而无 Key，
      // 那会让内核去请求一个不存在凭据的端点，用户看到的是超时而不是「请填 Key」。
      env.AGENT_MODEL_PROVIDER = "fake";
      delete env.AGENT_MODEL_API_KEY;
      delete env.AGENT_MODEL_BASE_URL;
      // demo 内核不产生真实用量 ⇒ 金额必须彻底消失。
      // 显式删而不是「不设」：宿主进程若带了 AGENT_MODEL_PRICE_* 会被 Object.assign 继承进来。
      delete env.AGENT_MODEL_PRICE_INPUT;
      delete env.AGENT_MODEL_PRICE_OUTPUT;
      delete env.AGENT_MODEL_PRICE_CURRENCY;
    }
    return env;
  }

  /**
   * 启动内核并等待它报出实际端口。
   * @returns {Promise<{ port: number, token: string }>}
   */
  start() {
    if (this.child) return Promise.reject(new Error("kernel already running"));
    this.token = crypto.randomBytes(24).toString("hex");

    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(value);
      };

      const timer = setTimeout(() => {
        finish(new Error("内核启动超时（20s）"));
        this.stop();
      }, START_TIMEOUT_MS);

      let child;
      try {
        child = utilityProcess.fork(this.entry, [], {
          env: this.buildEnv(),
          stdio: "pipe",
          serviceName: "prism-agent-kernel",
        });
      } catch (error) {
        finish(new Error("内核进程无法启动：" + (error && error.message ? error.message : String(error))));
        return;
      }
      this.child = child;

      const onStdout = (data) => {
        const text = String(data);
        this.onLog(text.trimEnd());
        const match = LISTEN_RE.exec(text);
        if (match && !settled) {
          this.port = Number(match[2]);
          finish(null, { port: this.port, token: this.token });
        }
      };

      child.stdout?.on("data", onStdout);
      child.stderr?.on("data", (data) => this.onLog("[kernel] " + String(data).trimEnd()));

      child.on("exit", (code) => {
        this.onLog("[kernel] exited with code " + String(code));
        /* 旧子进程的迟到 exit 不能清掉新子进程的 child/port（重启竞态）；
           但若 start() 还在等这个 child，仍要把它拒绝，不能等到 20s 超时。 */
        const wasCurrent = this.child === child;
        if (wasCurrent) {
          this.child = null;
          this.port = null;
        }
        if (!settled) {
          finish(new Error("内核进程提前退出（code " + String(code) + "）"));
          return;
        }
        if (wasCurrent) this.onExit(code);
      });
    });
  }

  stop() {
    const child = this.child;
    this.child = null;
    this.port = null;
    if (!child) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, 3000);
      timer.unref?.();
      child.once("exit", finish);
      try {
        child.kill();
      } catch {
        /* 进程可能已退出 —— 不必报错 */
        finish();
      }
    });
  }

  /**
   * 重启内核（改了模型配置后用）。
   * @returns {Promise<{ port: number, token: string }>}
   */
  async restart() {
    /* 等旧子进程真的退出再 start：固定 400ms sleep 既不能保证句柄释放，
       又可能让旧 exit 事件晚到，清掉新子进程的 port/child。 */
    await this.stop();
    return this.start();
  }

  get apiBase() {
    return this.port ? "http://127.0.0.1:" + String(this.port) : null;
  }
}

/** 内核入口的解析：打包后 resources/kernel/index.js，开发态 ../agent/server/dist/index.js */
function resolveKernelEntry(appRoot) {
  const candidates = [
    path.join(appRoot, "resources", "kernel", "index.js"),
    path.resolve(appRoot, "..", "agent", "server", "dist", "index.js"),
  ];
  for (const candidate of candidates) {
    try {
      if (require("fs").existsSync(candidate)) return candidate;
    } catch {
      /* 忽略 */
    }
  }
  return candidates[0];
}

/** 界面目录：打包后 <appRoot>/web/dist，开发态 ../agent/web/dist */
function resolveWebDist(appRoot) {
  const candidates = [
    path.join(appRoot, "web", "dist"),
    path.resolve(appRoot, "..", "agent", "web", "dist"),
  ];
  for (const candidate of candidates) {
    try {
      if (require("fs").existsSync(path.join(candidate, "index.html"))) {
        return candidate;
      }
    } catch {
      /* 忽略 */
    }
  }
  return candidates[0];
}

module.exports = { KernelHost, resolveKernelEntry, resolveWebDist };
