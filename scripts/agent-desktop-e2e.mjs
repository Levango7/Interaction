#!/usr/bin/env node
/**
 * 打包后的 Windows 桌面端真窗口验收（可选、手动运行，不入 CI）。
 *
 * 前置：先构建（本机 junction node_modules 下直接调用 CLI，不依赖 .bin PATH）
 *   cd desktop && node scripts/prebuild.mjs && node node_modules/electron-builder/cli.js --win --x64 --publish=never
 * 运行：
 *   node scripts/agent-desktop-e2e.mjs            （默认跑 desktop/dist/win-unpacked）
 * 可用 PRISM_DESKTOP_EXE 指定其它 exe。
 * 可用 PRISM_DESKTOP_OUT 指定截图与日志目录。
 *
 * 流程：用隔离的 --user-data-dir 启动真实 Prism Agent.exe（不碰用户数据），
 * 在设置界面填写本机真实模型（可覆盖 PRISM_E2E_MODEL_BASE / MODEL_NAME /
 * MODEL_KEY；默认指向本地已配置的 OpenAI 兼容网关），让真实模型读 notes/brief.md、
 * 请求写入 notes/summary.md；审批 → 本次产出 → 只读预览 → 桌面「在文件夹中显示」，
 * 并用 Shell.Application 窗口数确认 Explorer 真被唤起。
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultExe = path.join(repoRoot, "desktop", "dist", "win-unpacked", "Prism Agent.exe");
const outDir = process.env.PRISM_DESKTOP_OUT || path.join(os.tmpdir(), "prism-desktop-e2e-out");
const modelBase = process.env.PRISM_E2E_MODEL_BASE || "http://127.0.0.1:3425/v1";
const modelName = process.env.PRISM_E2E_MODEL_NAME || "auto/flint-v1.1:free";
const modelKey = process.env.PRISM_E2E_MODEL_KEY || "local-gateway";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => process.stdout.write("[desktop-e2e] " + message + "\n");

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

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch {
    /* ignore */
  }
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
    await sleep(150);
  }
  throw new Error("timeout waiting for " + label + (lastError ? " (" + lastError.message + ")" : ""));
}

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.onOpen = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", () => reject(new Error("CDP websocket error")));
    });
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
        if (message.error) pending.reject(new Error(message.error.message || "CDP error"));
        else pending.resolve(message.result || {});
      }
    });
  }
  send(method, params = {}, timeoutMs = 30_000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error("CDP timeout: " + method));
      }, timeoutMs).unref?.();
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
      throw new Error(
        result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluation failed",
      );
    }
    return result.result ? result.result.value : undefined;
  }
  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

function popupCountAndTitles() {
  const script = [
    "$sh = New-Object -ComObject Shell.Application;",
    "$w = @($sh.Windows());",
    "Write-Output ('COUNT=' + $w.Count);",
    "$w | ForEach-Object { try { $p = $_.Document.Folder.Self.Path; if ($p) { Write-Output ('PATH=' + $p) } } catch {} }",
  ].join(" ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], {
    encoding: "utf8",
    timeout: 15_000,
  });
  const text = String(result.stdout || "");
  const count = Number((text.match(/COUNT=(\d+)/) || [])[1] || "0");
  const paths = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("PATH="))
    .map((line) => line.slice(5).trim());
  return { count, paths };
}

async function main() {
  const exe = process.env.PRISM_DESKTOP_EXE || defaultExe;
  if (!fs.existsSync(exe)) {
    throw new Error("找不到打包后的可执行文件：" + exe + "（先 cd desktop && npm run dist:dir）");
  }
  await fsp.mkdir(outDir, { recursive: true });
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "prism-desktop-e2e-"));
  const appData = path.join(tmpRoot, "AppData", "Roaming");
  const localAppData = path.join(tmpRoot, "AppData", "Local");
  await fsp.mkdir(appData, { recursive: true });
  await fsp.mkdir(localAppData, { recursive: true });
  const debugPort = await freePort();
  const logs = [];
  const beforePopups = popupCountAndTitles();
  let app = null;
  let cdp = null;
  let failure = null;
  log("exe: " + exe);
  log("isolated user-data dir: " + path.join(tmpRoot, "user-data"));
  log("isolated APPDATA env: " + appData);
  log("explorer windows before: " + beforePopups.count);

  try {
    app = spawn(
      exe,
      [
        "--remote-debugging-port=" + String(debugPort),
        "--user-data-dir=" + path.join(tmpRoot, "user-data"),
        "--disable-gpu",
        "--no-first-run",
      ],
      {
        cwd: path.dirname(exe),
        env: {
          ...process.env,
          APPDATA: appData,
          LOCALAPPDATA: localAppData,
          ELECTRON_RUN_AS_NODE: undefined,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    app.stdout?.on("data", (chunk) => logs.push(String(chunk)));
    app.stderr?.on("data", (chunk) => logs.push(String(chunk)));

    const target = await waitFor(
      async () => {
        try {
          const response = await fetch(
            "http://127.0.0.1:" + String(debugPort) + "/json/list",
          );
          if (!response.ok) return null;
          const list = await response.json();
          return (
            (Array.isArray(list) ? list : []).find(
              (item) =>
                item.type === "page" &&
                item.webSocketDebuggerUrl &&
                /^http:\/\/127\.0\.0\.1:/.test(String(item.url || "")),
            ) || null
          );
        } catch {
          return null;
        }
      },
      60_000,
      "packaged desktop page target",
    );
    log("target url: " + String(target.url).replace(/token=[^&]+/, "token=<redacted>"));
    cdp = new Cdp(target.webSocketDebuggerUrl);
    await cdp.onOpen;
    const consoleErrors = [];
    cdp.ws.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.method === "Runtime.exceptionThrown") {
        const details = message.params?.exceptionDetails || {};
        consoleErrors.push(details.exception?.description || details.text || "unknown exception");
      }
      if (message.method === "Runtime.consoleAPICalled" && message.params?.type === "error") {
        consoleErrors.push(
          (message.params.args || []).map((arg) => arg.value ?? arg.description ?? "").join(" "),
        );
      }
    });
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await waitFor(
      () =>
        cdp.eval(
          `Boolean(document.querySelector(".pr-app") && document.querySelector(".pr-home textarea"))`,
        ),
      60_000,
      "desktop app home",
    );
    const boot = await cdp.eval(`window.prismDesktop.bootstrap()`);
    if (!boot || typeof boot.workspace !== "string") {
      throw new Error("window.prismDesktop.bootstrap() did not return workspace");
    }
    log("bootstrap: isDesktop=" + String(boot.isDesktop) + ", workspace=" + boot.workspace);
    if (!path.resolve(boot.workspace).toLowerCase().startsWith(path.resolve(tmpRoot).toLowerCase())) {
      throw new Error("app did not honor --user-data-dir (workspace outside test dir): " + boot.workspace);
    }
    const workspace = boot.workspace;
    await fsp.mkdir(path.join(workspace, "notes"), { recursive: true });
    await fsp.writeFile(
      path.join(workspace, "notes", "brief.md"),
      "# 桌面端真实任务验收\n\n发布日期：2026-12-30\n负责人：林舟\n风险：支付回归尚未完成\n",
      "utf8",
    );
    if (boot.needsModelSetup) {
      log("configuring model via Settings UI → " + modelName);
      const openedSetup = await cdp.eval(`(() => {
        const button = Array.from(document.querySelectorAll("button")).find(
          (item) => (item.textContent || "").trim() === "去配置模型",
        );
        if (!button || button.disabled) return false;
        button.click();
        return true;
      })()`);
      if (!openedSetup) throw new Error("first-run 去配置模型 button not found");
      await waitFor(
        () =>
          cdp.eval(
            `Boolean(document.querySelector(".settings-page") && document.querySelector('input[aria-label="配置名称"]') && document.querySelector('input[aria-label="Base URL"]') && document.querySelector('input[aria-label="模型"]') && document.querySelector('input[aria-label="API Key"]'))`,
          ),
        20_000,
        "model setup form in Settings",
      );
      await sleep(400);
      const filledSetup = await cdp.eval(`(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        const fill = (label, value) => {
          const input = document.querySelector("input[aria-label=" + JSON.stringify(label) + "]");
          if (!input) return false;
          setter.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          return true;
        };
        return fill("配置名称", "本地网关验收")
          && fill("Base URL", ${JSON.stringify(modelBase)})
          && fill("模型", ${JSON.stringify(modelName)})
          && fill("API Key", ${JSON.stringify(modelKey)});
      })()`);
      if (!filledSetup) throw new Error("model setup inputs could not be filled");
      await sleep(250);
      const shotSetup = await cdp.send("Page.captureScreenshot", { format: "png" });
      await fsp.writeFile(
        path.join(outDir, "desktop-model-setup.png"),
        Buffer.from(shotSetup.data, "base64"),
      );
      const savedSetup = await cdp.eval(`(() => {
        const button = document.querySelector(".model-setup-actions .button.primary");
        if (!button || button.disabled) return false;
        button.click();
        return true;
      })()`);
      if (!savedSetup) throw new Error("model setup save button unavailable");
      await waitFor(
        () =>
          cdp.eval(
            `Boolean(document.querySelector(".pr-app") && document.querySelector(".pr-home textarea") && !document.body.innerText.includes("prism-demo"))`,
          ),
        60_000,
        "model saved via UI and app reloaded",
      );
      const bootAfter = await cdp.eval(`window.prismDesktop.bootstrap()`);
      log(
        "model configured: needsModelSetup=" +
          String(bootAfter.needsModelSetup) +
          ", model=" +
          String(bootAfter.model || "").slice(0, 60),
      );
      if (bootAfter.needsModelSetup) {
        throw new Error("model setup did not persist in isolated desktop profile");
      }
    }
    const shotHome = await cdp.send("Page.captureScreenshot", { format: "png" });
    await fsp.writeFile(path.join(outDir, "desktop-home.png"), Buffer.from(shotHome.data, "base64"));

    const prompt =
      "请先读取 notes/brief.md，然后把它整理成一份不超过 120 字的发布摘要，写入 notes/summary.md。完成后告诉我写好的文件路径。";
    await cdp.eval(`(() => {
      const textarea = document.querySelector(".pr-home textarea");
      if (!textarea) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(textarea, ${JSON.stringify(prompt)});
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
    await waitFor(
      () =>
        cdp.eval(`(() => {
          const b = Array.from(document.querySelectorAll("button")).find((item) => item.getAttribute("aria-label") === "发送");
          return Boolean(b && !b.disabled);
        })()`),
      10_000,
      "send enabled",
    );
    await cdp.eval(`(() => {
      const b = Array.from(document.querySelectorAll("button")).find((item) => item.getAttribute("aria-label") === "发送");
      b.click();
      return true;
    })()`);
    await waitFor(
      () => cdp.eval(`Boolean(document.querySelector(".pr-permission"))`),
      120_000,
      "write approval card",
    );
    const approvalText = await cdp.eval(
      `(document.querySelector(".pr-permission")?.innerText || "").slice(0, 600)`,
    );
    log("approval: " + approvalText.replace(/\s+/g, " ").slice(0, 220));
    const shotApproval = await cdp.send("Page.captureScreenshot", { format: "png" });
    await fsp.writeFile(path.join(outDir, "desktop-approval.png"), Buffer.from(shotApproval.data, "base64"));
    const allowed = await cdp.eval(`(() => {
      const b = Array.from(document.querySelectorAll(".pr-permission button")).find((item) => (item.textContent || "").includes("允许执行"));
      if (!b || b.disabled) return false;
      b.click();
      return true;
    })()`);
    if (!allowed) throw new Error("allow button unavailable");

    const targetFile = path.join(workspace, "notes", "summary.md");
    await waitFor(
      () => fsp.stat(targetFile).then(() => true, () => false),
      120_000,
      "real model summary file written",
    );
    const written = await fsp.readFile(targetFile, "utf8");
    log("written file: " + targetFile + " (" + Buffer.byteLength(written) + " bytes)");
    await waitFor(
      () =>
        cdp.eval(
          `Boolean(document.querySelector('button[aria-label="打开产出文件 notes/summary.md"]'))`,
        ),
      60_000,
      "deliverable card",
    );
    const deliverableHeading = await cdp.eval(
      `document.querySelector(".pr-deliverables h3")?.innerText || ""`,
    );
    if (deliverableHeading !== "文件已写好，可以直接打开") {
      throw new Error("unexpected deliverable heading while run finishing: " + String(deliverableHeading));
    }
    const shotDone = await cdp.send("Page.captureScreenshot", { format: "png" });
    await fsp.writeFile(path.join(outDir, "desktop-result.png"), Buffer.from(shotDone.data, "base64"));
    await cdp.eval(`document.querySelector('button[aria-label="打开产出文件 notes/summary.md"]').click()`);
    await waitFor(
      () =>
        cdp.eval(
          `Boolean(document.querySelector(".pr-preview") && (document.querySelector(".pr-preview-code")?.innerText || "").includes("2026-12-30"))`,
        ),
      20_000,
      "preview dialog with file content",
    );
    const revealLabel = await cdp.eval(`(() => {
      const b = Array.from(document.querySelectorAll(".pr-preview button")).find((item) => (item.textContent || "").includes("在文件夹中显示"));
      return b ? (b.textContent || "").trim() : null;
    })()`);
    if (!revealLabel) throw new Error("desktop reveal button not present in preview dialog");
    const shotPreview = await cdp.send("Page.captureScreenshot", { format: "png" });
    await fsp.writeFile(path.join(outDir, "desktop-preview.png"), Buffer.from(shotPreview.data, "base64"));
    log("preview opened; reveal button: " + revealLabel);

    const clickedReveal = await cdp.eval(`(() => {
      const b = Array.from(document.querySelectorAll(".pr-preview button")).find((item) => (item.textContent || "").includes("在文件夹中显示"));
      if (!b || b.disabled) return false;
      b.click();
      return true;
    })()`);
    if (!clickedReveal) throw new Error("reveal button not clickable");
    await waitFor(
      () =>
        cdp.eval(
          `(() => {
            const text = document.querySelector(".pr-preview")?.innerText || "";
            if (text.includes("已在文件夹中显示")) return true;
            const err = document.querySelector(".pr-preview-reveal-error");
            if (err) throw new Error("reveal failed in UI: " + err.textContent);
            return false;
          })()`,
        ),
      15_000,
      "reveal result in UI",
    );
    await sleep(1200);
    const afterPopups = popupCountAndTitles();
    const opened = afterPopups.paths.find((entry) =>
      entry.toLowerCase().includes(path.basename(workspace).toLowerCase()),
    );
    log(
      "explorer windows after: " +
        afterPopups.count +
        " (before " +
        beforePopups.count +
        "); workspace path present=" +
        String(Boolean(opened)),
    );
    if (afterPopups.count <= beforePopups.count) {
      throw new Error("Explorer window count did not increase after showItemInFolder");
    }
    const shotRevealed = await cdp.send("Page.captureScreenshot", { format: "png" });
    await fsp.writeFile(path.join(outDir, "desktop-revealed.png"), Buffer.from(shotRevealed.data, "base64"));
    const finalText = await cdp.eval(
      `(document.querySelector(".pr-preview")?.innerText || "").slice(0, 800)`,
    );
    log("preview footer/state: " + finalText.replace(/\s+/g, " ").slice(0, 500));
    if (consoleErrors.length > 0) {
      throw new Error("console errors in desktop window: " + consoleErrors.join(" | "));
    }
    log("PASS packaged desktop: real model read -> approval -> write -> preview -> show in folder");
  } catch (error) {
    failure = error;
    if (cdp) {
      try {
        const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
        await fsp.writeFile(path.join(outDir, "desktop-failure.png"), Buffer.from(shot.data, "base64"));
        const dom = await cdp.eval("document.body.innerText.slice(0, 5000)");
        await fsp.writeFile(path.join(outDir, "desktop-failure.txt"), String(dom), "utf8");
      } catch {
        /* ignore */
      }
    }
    console.error("[desktop-e2e] FAIL: " + (error instanceof Error ? error.message : String(error)));
    if (logs.length > 0) console.error("[desktop-e2e] app logs:\n" + logs.join("").slice(-3500));
    process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    killTree(app);
    await sleep(500);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await fsp.rm(tmpRoot, { recursive: true, force: true });
        break;
      } catch {
        await sleep(150);
      }
    }
    if (failure) throw failure;
  }
}

main().catch((error) => {
  console.error("[desktop-e2e] FATAL: " + (error instanceof Error ? error.stack || error.message : String(error)));
  process.exit(1);
});
