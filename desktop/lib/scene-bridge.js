/**
 * 宿主工具服务 —— 内核与「工坊页面」之间的场景能力通道。
 *
 * 解决的问题：工坊的场景能力（任务 CRUD、资料库、记录、搜索、记忆…）**实现在页面里，
 * 操作的是页面自己的 localStorage**。要让内核用上它们，有两条路：
 *   ① 把工坊数据迁移进内核 —— 用户数据要搬迁，旧工具要重写，**风险最高**；
 *   ② **让内核去调用页面里的工具** —— 数据原地不动，工具不重写。
 * 本文件是第 ② 条的宿主侧实现。
 *
 * 契约（内核按 `AGENT_EXTERNAL_TOOL_URL` 来拉）：
 *   GET  {base}/list    → { tools: [{ name, description, parameters, requiresApproval?, readOnly? }] }
 *   POST {base}/invoke  ← { name, args }  → { content, isError? }
 *
 * 安全：
 * - 只监听 127.0.0.1，且**每个请求都要 Bearer 令牌**（随机生成，每次启动换新的）；
 * - 令牌只在本进程内用，不落盘、不进 URL；
 * - `/invoke` 只允许调用**已注册**的工具（白名单），不是宿主让页面执行什么都行。
 */
const http = require("http");
const crypto = require("crypto");

const DEFAULT_TIMEOUT_MS = 30_000;

class SceneToolBridge {
  /**
   * @param {object} options
   * @param {(request: {name: string, args: object}) => Promise<{content: string, isError?: boolean}>} options.execute
   *        真正执行工具的回调（由主进程转给页面）。
   */
  constructor(options) {
    this.execute = options.execute;
    this.token = crypto.randomBytes(24).toString("hex");
    this.tools = [];
    this.server = null;
    this.port = null;
    this.pending = new Map();
  }

  setTools(specs) {
    this.tools = Array.isArray(specs) ? specs : [];
  }

  getToolNames() {
    return this.tools.map((tool) => tool.name);
  }

  start() {
    if (this.server) return Promise.resolve(this.baseUrl);
    return new Promise((resolve, reject) => {
      const server = http.createServer((request, response) => {
        this.handle(request, response).catch(() => {
          if (!response.writableEnded) {
            response.writeHead(500, { "content-type": "application/json" });
            response.end(JSON.stringify({ error: "bridge_failed" }));
          }
        });
      });
      server.on("error", reject);
      server.listen(0, "127.0.0.1", () => {
        this.server = server;
        const address = server.address();
        this.port = address && typeof address === "object" ? address.port : 0;
        resolve(this.baseUrl);
      });
    });
  }

  get baseUrl() {
    return this.port ? "http://127.0.0.1:" + String(this.port) : null;
  }

  stop() {
    if (!this.server) return;
    try {
      this.server.close();
    } catch {
      /* 已关闭 */
    }
    this.server = null;
    this.port = null;
  }

  authorized(request) {
    const header = request.headers.authorization ?? "";
    const expected = Buffer.from("Bearer " + this.token);
    const actual = Buffer.from(header);
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  }

  async handle(request, response) {
    const respond = (status, payload) => {
      const body = JSON.stringify(payload);
      response.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(body),
        "cache-control": "no-store",
      });
      response.end(body);
    };

    if (!this.authorized(request)) {
      respond(401, { error: "unauthorized" });
      return;
    }

    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    if (request.method === "GET" && url.pathname === "/list") {
      respond(200, { tools: this.tools });
      return;
    }

    if (request.method === "POST" && url.pathname === "/invoke") {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) {
          respond(413, { error: "body_too_large" });
          return;
        }
        chunks.push(chunk);
      }
      let payload = {};
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        respond(400, { error: "invalid_json" });
        return;
      }
      const name = String(payload.name ?? "");
      // 白名单：只允许调用已注册的工具。
      if (!this.getToolNames().includes(name)) {
        respond(404, { error: "unknown_tool", tool: name });
        return;
      }
      const args =
        payload.args && typeof payload.args === "object" ? payload.args : {};
      try {
        const result = await this.withTimeout(this.execute({ name, args }));
        respond(200, {
          content: typeof result?.content === "string" ? result.content : "",
          ...(result?.isError ? { isError: true } : {}),
        });
      } catch (error) {
        respond(200, {
          content: JSON.stringify({
            error: "host_tool_failed",
            tool: name,
            message: error instanceof Error ? error.message : String(error),
          }),
          isError: true,
        });
      }
      return;
    }

    respond(404, { error: "not_found" });
  }

  withTimeout(promise) {
    return Promise.race([
      promise,
      new Promise((_resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("host tool timed out")),
          DEFAULT_TIMEOUT_MS,
        );
        timer.unref?.();
      }),
    ]);
  }
}

module.exports = { SceneToolBridge };
