#!/usr/bin/env node
/**
 * Prism Agent Web 真浏览器端到端冒烟（零依赖：Chrome/Chromium + CDP）。
 *
 * 与 jsdom 单测不同，这里在真实 Chromium 里加载构建产物，走完整链路：
 *   Chrome → 静态 UI（agent/web/dist）→ 真内核（agent/server/dist）→ 本地假 OpenAI SSE 端点
 *
 * 覆盖：
 *   1. 首页加载、无未捕获异常/console error
 *   2. 侧栏视图切换（会话历史 / 任务 / 记忆·笔记 / 插件·技能·MCP / 定时任务 / 资料库 / 回到对话）
 *   3. 通过 Composer 发送一条消息，收到假模型回复（端到端流式渲染）
 *   4. 1440×900 与 390×844 无横向溢出
 *
 * 用法：
 *   node scripts/agent-browser-e2e.mjs            # 需要本机 Chrome/Chromium；自动按需 build
 *   CHROME_PATH=/path/to/chrome node scripts/agent-browser-e2e.mjs
 *
 * 退出码：0 通过；1 失败（附失败截图路径）；78 环境不可用（未找到浏览器）。
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const agentDir = path.join(repoRoot, "agent");
const webDist = path.join(agentDir, "web", "dist");
const serverEntry = path.join(agentDir, "server", "dist", "index.js");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function log(message) {
  process.stdout.write("[agent-e2e] " + message + "\n");
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = address && typeof address === "object" ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function findChrome() {
  const explicit = process.env.CHROME_PATH;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const candidates =
    process.platform === "win32"
      ? [
          "C:/Program Files/Google/Chrome/Application/chrome.exe",
          "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
          "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
          "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/google-chrome-stable",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
            "/snap/bin/chromium",
          ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function buildAgentIfNeeded() {
  const skip = process.env.AGENT_E2E_SKIP_BUILD === "1";
  if (skip) {
    if (fs.existsSync(serverEntry) && fs.existsSync(path.join(webDist, "index.html"))) {
      return;
    }
    throw new Error("AGENT_E2E_SKIP_BUILD=1 但 dist 不存在，请先 npm run build -w agent");
  }
  /* 始终重新构建：避免拿上一版 dist 做「真浏览器验收」造成假绿。 */
  log("构建 agent（server + web dist）…");
  const result = spawnSync("npm", ["run", "build"], {
    cwd: agentDir,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    throw new Error("agent build failed with exit code " + String(result.status));
  }
}

/** 本地假 OpenAI 兼容端点：只处理 /v1/chat/completions 的 SSE，返回固定回复。 */
function startMockModel() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => {
        raw += chunk;
      });
      request.on("end", () => {
        if (request.method !== "POST" || !String(request.url).includes("/chat/completions")) {
          response.writeHead(404, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: "not found" }));
          return;
        }
        let model = "e2e-model";
        try {
          const parsed = JSON.parse(raw);
          if (typeof parsed.model === "string") model = parsed.model;
        } catch {
          /* 请求体解析失败不影响固定回复 */
        }
        const created = Math.floor(Date.now() / 1000);
        const chunk = (delta, finishReason = null, usage = null) =>
          "data: " +
          JSON.stringify({
            id: "chatcmpl-e2e",
            object: "chat.completion.chunk",
            created,
            model,
            choices: [{ index: 0, delta, finish_reason: finishReason }],
            ...(usage ? { usage } : {}),
          }) +
          "\n\n";
        response.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        response.write(chunk({ role: "assistant", content: "E2E mock reply: " }));
        response.write(chunk({ content: "已收到你的消息" }));
        response.write(
          chunk({}, "stop", {
            prompt_tokens: 12,
            completion_tokens: 8,
            total_tokens: 20,
          }),
        );
        response.write("data: [DONE]\n\n");
        response.end();
      });
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      resolve({ server, port });
    });
  });
}

async function waitFor(fn, timeoutMs, label) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(120);
  }
  throw new Error(
    "timeout waiting for " + label + (lastError ? "（" + lastError.message + "）" : ""),
  );
}

class Cdp {
  constructor(wsUrl) {
    if (typeof WebSocket !== "function") {
      throw new Error("本脚本需要 Node >= 22（global WebSocket 不可用）");
    }
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ws.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) {
          pending.reject(new Error(message.error.message || "CDP error"));
        } else {
          pending.resolve(message.result || {});
        }
        return;
      }
      if (message.method) {
        for (const listener of this.listeners.get(message.method) || []) {
          try {
            listener(message.params || {});
          } catch {
            /* 监听器异常不影响 CDP 主链路 */
          }
        }
      }
    });
  }

  async open() {
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        this.ws.removeEventListener("error", onError);
        resolve();
      };
      const onError = (event) => {
        this.ws.removeEventListener("open", onOpen);
        reject(new Error("CDP WebSocket connect failed: " + String(event.message || "")));
      };
      this.ws.addEventListener("open", onOpen, { once: true });
      this.ws.addEventListener("error", onError, { once: true });
    });
  }

  on(method, listener) {
    const list = this.listeners.get(method) || [];
    list.push(listener);
    this.listeners.set(method, list);
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId;
      this.nextId += 1;
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error("CDP timeout: " + method));
        }
      }, 15_000);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      const description =
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        "evaluation exception";
      throw new Error(description);
    }
    return result.result ? result.result.value : undefined;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* 已关闭 */
    }
  }
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    });
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch {
    /* 已退出 */
  }
}

async function clickNav(cdp, label) {
  const clicked = await cdp.eval(`(() => {
    const target = ${JSON.stringify(label)};
    const buttons = Array.from(document.querySelectorAll(".pr-app button"));
    const button = buttons.find((item) => {
      const text = (item.textContent || "").replace(/\\s+/g, " ").trim();
      return text === target || text.startsWith(target + " ");
    });
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) throw new Error("找不到导航按钮：" + label);
}

async function clickEval(cdp, selector) {
  const clicked = await cdp.eval(`(() => {
    const button = document.querySelector(${JSON.stringify(selector)});
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) throw new Error("找不到界面控件：" + selector);
}

async function waitForHeading(cdp, text, timeoutMs = 8000) {
  await waitFor(
    () =>
      cdp.eval(`(() => {
        const headings = Array.from(document.querySelectorAll("h1, h2"));
        return headings.some((node) => (node.textContent || "").includes(${JSON.stringify(text)}));
      })()`),
    timeoutMs,
    "heading " + text,
  );
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) {
    log("SKIPPED: 未找到 Chrome/Chromium（可用 CHROME_PATH 指定）");
    process.exit(78);
  }
  log("Chrome: " + chromePath);
  buildAgentIfNeeded();

  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "prism-agent-e2e-"));
  const mock = await startMockModel();
  const kernelPort = await freePort();
  const debugPort = await freePort();
  const kernelLogs = [];
  let kernel = null;
  let chrome = null;
  let cdp = null;
  let failureShot = null;

  try {
    kernel = spawn(process.execPath, [serverEntry], {
      cwd: repoRoot,
      env: {
        ...process.env,
        AGENT_HOST: "127.0.0.1",
        AGENT_PORT: String(kernelPort),
        AGENT_DB: path.join(tmpRoot, "agent.db"),
        AGENT_WORKSPACE: path.join(tmpRoot, "workspace"),
        AGENT_WEB_DIR: webDist,
        AGENT_MODEL_PROVIDER: "openai",
        AGENT_MODEL_BASE_URL: "http://127.0.0.1:" + String(mock.port) + "/v1",
        AGENT_MODEL_API_KEY: "e2e-local-key",
        AGENT_MODEL_NAME: "e2e-model",
        AGENT_RATE_LIMIT_MAX: "0",
        AGENT_DEMO_MODEL: "",
        AGENT_AUTH_TOKEN: "e2e-token",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    kernel.stdout?.on("data", (chunk) => kernelLogs.push(String(chunk)));
    kernel.stderr?.on("data", (chunk) => kernelLogs.push(String(chunk)));
    await waitFor(
      async () => {
        const response = await fetch(
          "http://127.0.0.1:" + String(kernelPort) + "/api/health",
        );
        if (!response.ok) return false;
        const body = await response.json();
        if (body?.data?.model?.demo !== false) return false;
        return true;
      },
      20_000,
      "kernel health (non-demo mock model)",
    );
    log("kernel ready on http://127.0.0.1:" + String(kernelPort));

    const profileDir = path.join(tmpRoot, "chrome-profile");
    chrome = spawn(
      chromePath,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-background-networking",
        "--user-data-dir=" + profileDir,
        "--remote-debugging-port=" + String(debugPort),
        "--window-size=1440,900",
        "about:blank",
      ],
      { stdio: "ignore" },
    );

    const targets = await waitFor(
      async () => {
        const response = await fetch(
          "http://127.0.0.1:" + String(debugPort) + "/json/list",
        );
        if (!response.ok) return null;
        const list = await response.json();
        const page = Array.isArray(list)
          ? list.find((item) => item.type === "page" && item.webSocketDebuggerUrl)
          : null;
        return page || null;
      },
      20_000,
      "Chrome DevTools endpoint",
    );
    cdp = new Cdp(targets.webSocketDebuggerUrl);
    await cdp.open();

    const consoleErrors = [];
    cdp.on("Runtime.exceptionThrown", (params) => {
      const details = params.exceptionDetails || {};
      consoleErrors.push(
        "uncaught: " +
          (details.exception?.description || details.text || "unknown exception"),
      );
    });
    cdp.on("Runtime.consoleAPICalled", (params) => {
      if (params.type !== "error") return;
      const text = (params.args || [])
        .map((arg) => arg.value ?? arg.description ?? "")
        .join(" ");
      consoleErrors.push("console.error: " + text);
    });

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const appUrl = "http://127.0.0.1:" + String(kernelPort) + "/";
    await cdp.send("Page.navigate", { url: appUrl });
    await waitFor(
      () =>
        cdp.eval(
          `Boolean(document.querySelector(".pr-auth-pairing") && document.querySelector('input[aria-label="访问令牌"]'))`,
        ),
      15_000,
      "pairing screen",
    );
    await cdp.eval(`(() => {
      const input = document.querySelector('input[aria-label="访问令牌"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "e2e-token");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
    await waitFor(
      () =>
        cdp.eval(
          `Boolean(document.querySelector('.pr-auth-card button[type="submit"]') && !document.querySelector('.pr-auth-card button[type="submit"]').disabled)`,
        ),
      5_000,
      "pairing submit enabled",
    );
    await cdp.eval(
      `document.querySelector('.pr-auth-card button[type="submit"]').click()`,
    );
    log("配对令牌已输入");
    await waitFor(
      () =>
        cdp.eval(`Boolean(document.querySelector(".pr-app") && document.querySelector(".pr-home textarea"))`),
      15_000,
      "app boot",
    );
    log("页面加载完成：" + (await cdp.eval("document.title")));

    // 1) 首页布局无横向溢出
    const desktopOverflow = await cdp.eval(
      "document.documentElement.scrollWidth - window.innerWidth",
    );
    if (desktopOverflow > 1) {
      throw new Error("桌面端横向溢出：" + String(desktopOverflow) + "px");
    }
    log("桌面 1440×900 无横向溢出");

    // 2) 新信息架构：三个主入口 + 开发者工具 + 全部对话 + 设置
    for (const [buttonLabel, heading] of [
      ["任务", "任务"],
      ["资料", "资料"],
      ["自动化", "自动化"],
    ]) {
      await clickNav(cdp, buttonLabel);
      await waitForHeading(cdp, heading);
      if (buttonLabel === "资料") {
        await waitFor(
          () => cdp.eval(`Boolean(document.querySelector(".pr-knowledge-tabs"))`),
          8_000,
          "knowledge tabs",
        );
      }
      log("主入口可打开：" + buttonLabel);
    }
    await clickEval(cdp, ".pr-view-all");
    await waitForHeading(cdp, "全部对话");
    log("全部对话可打开");
    await clickEval(cdp, ".pr-more-btn");
    await waitFor(
      () => cdp.eval(`Boolean(document.querySelector(".pr-more-switch"))`),
      5_000,
      "developer switch",
    );
    await clickEval(cdp, ".pr-more-switch");
    await waitFor(
      () => cdp.eval(`Boolean(document.querySelector(".pr-side-nav-advanced"))`),
      5_000,
      "developer nav after switch",
    );
    for (const [buttonLabel, heading] of [
      ["项目与文件夹", "项目与文件夹"],
      ["扩展与工具", "扩展与工具"],
      ["远程连接", "远程连接"],
    ]) {
      await clickNav(cdp, buttonLabel);
      await waitForHeading(cdp, heading);
      log("开发者入口可打开：" + buttonLabel);
    }
    await clickEval(cdp, ".pr-header [aria-label='设置']");
    await waitFor(
      () => cdp.eval(`Boolean(document.querySelector(".settings-page"))`),
      10_000,
      "settings page",
    );
    log("设置页可打开");
    await clickEval(cdp, ".settings-back");
    await waitFor(
      () => cdp.eval(`Boolean(document.querySelector(".pr-app"))`),
      8_000,
      "back from settings",
    );
    await clickEval(cdp, ".pr-new-chat");
    await waitFor(
      () => cdp.eval(`Boolean(document.querySelector(".pr-home textarea"))`),
      8_000,
      "home composer after new chat",
    );

    // 3) 发送消息 → 假模型流式回复
    await cdp.eval(`(() => {
      const textarea = document.querySelector("textarea");
      if (!textarea) return false;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set;
      setter.call(textarea, "你好，做个端到端冒烟");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
    await waitFor(
      () =>
        cdp.eval(`(() => {
          const button = Array.from(document.querySelectorAll("button")).find(
            (item) => item.getAttribute("aria-label") === "发送",
          );
          return Boolean(button && !button.disabled);
        })()`),
      8_000,
      "send button enabled",
    );
    await cdp.eval(`(() => {
      const button = Array.from(document.querySelectorAll("button")).find(
        (item) => item.getAttribute("aria-label") === "发送",
      );
      button.click();
      return true;
    })()`);
    await waitFor(
      () =>
        cdp.eval(
          "document.body.innerText.includes('E2E mock reply') && document.body.innerText.includes('已收到你的消息')",
        ),
      20_000,
      "mock model reply rendered",
    );
    log("消息发送 → 流式回复渲染通过");

    // 4) 移动端 390×844 无横向溢出
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await sleep(300);
    const mobileOverflow = await cdp.eval(
      "document.documentElement.scrollWidth - window.innerWidth",
    );
    if (mobileOverflow > 1) {
      throw new Error("移动端横向溢出：" + String(mobileOverflow) + "px");
    }
    log("移动端 390×844 无横向溢出");

    if (consoleErrors.length > 0) {
      throw new Error("控制台错误：" + consoleErrors.join(" | "));
    }
    log("无未捕获异常 / console.error");
    log("PASS：真浏览器端到端冒烟全部通过");
  } catch (error) {
    if (cdp) {
      try {
        const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
        failureShot = path.join(os.tmpdir(), "prism-agent-e2e-failure-" + Date.now() + ".png");
        await fsp.writeFile(failureShot, Buffer.from(shot.data, "base64"));
      } catch {
        /* 截图失败不覆盖原始错误 */
      }
    }
    console.error("[agent-e2e] FAIL: " + (error instanceof Error ? error.message : String(error)));
    if (failureShot) console.error("[agent-e2e] 失败截图：" + failureShot);
    if (kernelLogs.length > 0) {
      console.error("[agent-e2e] kernel logs:\n" + kernelLogs.join("").slice(-3000));
    }
    process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    killTree(chrome);
    killTree(kernel);
    await new Promise((resolve) => mock.server.close(resolve));
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        await fsp.rm(tmpRoot, { recursive: true, force: true });
        break;
      } catch {
        await sleep(120);
      }
    }
  }
}

main().catch((error) => {
  console.error("[agent-e2e] FATAL: " + (error instanceof Error ? error.stack || error.message : String(error)));
  process.exit(1);
});
