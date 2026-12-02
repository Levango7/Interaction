#!/usr/bin/env node
/**
 * 桌面端冒烟 —— 不需要装 Electron 就能验证「桌面端连内核」这一半的机制。
 *
 * 验证四件事（每条都是桌面端真正依赖的能力）：
 *   ① 内核能用 AGENT_PORT=0 自选端口，并**从 stdout 回报实际端口**
 *   ② 拿这个端口能取到界面（AGENT_WEB_DIR 指向的 dist）
 *   ③ /api/health 免鉴权（桌面端首屏要先探活）
 *   ④ 其余 /api 要带 Bearer 令牌（不带 ⇒ 401）
 *
 * 用法：
 *   node desktop/scripts/prebuild.mjs         # 先构建
 *   node desktop/scripts/smoke-kernel.mjs
 *
 * 退出码 0 = 全过；非 0 = 有失败项（逐条打印 PASS/FAIL）。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, "..");
const repoRoot = path.resolve(desktopRoot, "..");

const kernelEntry = path.join(desktopRoot, "resources", "kernel", "index.js");
const webDir = path.join(desktopRoot, "web", "dist");

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  process.stdout.write((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : "") + "\n");
}

if (!fs.existsSync(kernelEntry)) {
  process.stderr.write("内核产物缺失，先跑 `node desktop/scripts/prebuild.mjs`\n");
  process.exit(2);
}
if (!fs.existsSync(path.join(webDir, "index.html"))) {
  process.stderr.write("界面产物缺失，先跑 `node desktop/scripts/prebuild.mjs`\n");
  process.exit(2);
}

const token = "smoke-" + Math.random().toString(16).slice(2);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prism-smoke-"));

const child = spawn(process.execPath, [kernelEntry], {
  env: Object.assign({}, process.env, {
    AGENT_HOST: "127.0.0.1",
    AGENT_PORT: "0",
    AGENT_AUTH_TOKEN: token,
    AGENT_WORKSPACE: path.join(tmp, "workspace"),
    AGENT_DB: path.join(tmp, "agent.db"),
    AGENT_WEB_DIR: webDir,
    AGENT_MODEL_PROVIDER: "fake",
  }),
  stdio: ["ignore", "pipe", "pipe"],
});

let stdout = "";
let stderr = "";
child.stdout.on("data", (chunk) => {
  stdout += String(chunk);
});
child.stderr.on("data", (chunk) => {
  stderr += String(chunk);
});

const LISTEN_RE = /\[prism-agent\] listening on http:\/\/([^:/]+):(\d+)/;

function finish(code) {
  // Windows 上内核子进程还持有 SQLite 文件句柄 ⇒ 必须**等它真的退出**再删临时目录，
  // 否则 rmSync 报 EPERM（这次是实测踩到的，不是理论风险）。删不掉也不该让冒烟失败。
  const cleanup = () => {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* 临时目录残留不影响结论 */
    }
    const failed = results.filter((item) => !item.ok);
    process.stdout.write(
      "\n" +
        (results.length - failed.length) +
        "/" +
        results.length +
        " 项通过" +
        (failed.length ? "；失败：" + failed.map((item) => item.name).join("、") : "") +
        "\n",
    );
    process.exit(code);
  };

  if (child.exitCode === null && !child.killed) {
    child.once("exit", () => setTimeout(cleanup, 150));
    try {
      child.kill();
    } catch {
      cleanup();
    }
    setTimeout(cleanup, 3000);
    return;
  }
  cleanup();
}

const timer = setTimeout(() => {
  record("内核启动并在 15s 内回报端口", false, "超时。stdout=" + stdout.trim() + " stderr=" + stderr.trim());
  finish(1);
}, 15_000);

async function waitForPort() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const match = LISTEN_RE.exec(stdout);
    if (match) return Number(match[2]);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

const port = await waitForPort();
clearTimeout(timer);

if (port === null) {
  record("内核启动并在 15s 内回报端口", false, "没看到 listening 行。stdout=" + stdout.trim() + " stderr=" + stderr.trim());
  finish(1);
} else {
  record("内核启动并在 15s 内回报端口", true, "port=" + port);
  record("自选端口不是固定默认值", port !== 18787, "port=" + port);

  const base = "http://127.0.0.1:" + port;

  try {
    const health = await fetch(base + "/api/health");
    const body = await health.json();
    record("/api/health 免鉴权可达", health.ok && body.ok === true, "status=" + health.status);
  } catch (error) {
    record("/api/health 免鉴权可达", false, String(error));
  }

  try {
    const noAuth = await fetch(base + "/api/tools");
    record("缺令牌访问 /api/tools 被拒", noAuth.status === 401, "status=" + noAuth.status);
  } catch (error) {
    record("缺令牌访问 /api/tools 被拒", false, String(error));
  }

  try {
    const withAuth = await fetch(base + "/api/tools", {
      headers: { authorization: "Bearer " + token },
    });
    const body = await withAuth.json();
    record(
      "带令牌访问 /api/tools 成功",
      withAuth.ok && body.ok === true && Array.isArray(body.data?.tools),
      "tools=" + (body.data?.tools ? body.data.tools.length : "?"),
    );
  } catch (error) {
    record("带令牌访问 /api/tools 成功", false, String(error));
  }

  try {
    const page = await fetch(base + "/");
    const html = await page.text();
    record(
      "界面由内核同源托管（AGENT_WEB_DIR）",
      page.ok && html.includes("<div id=\"root\"") || page.ok && html.includes("root"),
      "status=" + page.status + " len=" + html.length,
    );
  } catch (error) {
    record("界面由内核同源托管（AGENT_WEB_DIR）", false, String(error));
  }
}

finish(results.every((item) => item.ok) ? 0 : 1);
