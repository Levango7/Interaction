/**
 * Prism Agent 桌面端 —— 主进程。
 *
 * 这个应用是 **Agent 内核的一个宿主**（内核架构 A2「宿主可替换」）：
 * 主进程不跑 agent 循环，它只做四件事——
 *   ① 拉起内核子进程（`utilityProcess`，用 Electron 自带 Node，不用打包 node.exe）
 *   ② 给窗口一个指向内核的 URL（UI 与 API 同源 → 渲染进程不需要处理 CORS）
 *   ③ 管住凭据与系统能力（API Key 走 safeStorage；自启、托盘、外链都收在主进程）
 *   ④ 在内核需要换配置时重启它
 *
 * 可复用的旧产品资产（`electron/main.js`）：托盘图标算法、托盘常驻语义、
 * 开机自启、导航守卫 + 外链白名单、单实例锁、safeStorage 存凭据的纪律。
 * 不可复用的：旧壳把 agent 循环放在页面里、用 `agent-workbench.html` 当界面——
 * 这两点正是本次要换掉的。
 *
 * 安全基线（沿用旧壳）：`contextIsolation: true` / `nodeIntegration: false` /
 * `sandbox: true`；IPC 只接受本应用窗口的 sender；外链只允许 http/https 且交系统浏览器。
 */
const path = require("path");
const fs = require("fs");
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  shell,
} = require("electron");

const { makeTrayIcon } = require("./lib/tray-icon.js");
const { KernelHost, resolveKernelEntry, resolveWebDist } = require("./lib/kernel-host.js");
const { LocalShellExecutor } = require("./lib/shell-executor.js");
const {
  loadModelConfig,
  saveModelConfig,
  getModelProfile,
  saveModelProfile,
  setActiveModelProfile,
  deleteModelProfile,
} = require("./lib/model-config.js");
const { testModelConnection } = require("./lib/model-probe.js");
const { checkForUpdate, DEFAULT_RELEASES_URL } = require("./lib/update-check.js");
const {
  loadGitTokens,
  saveGitToken,
  clearGitToken,
} = require("./lib/git-config.js");
const { revealTarget } = require("./lib/reveal-path.js");

const APP_NAME = "Prism Agent";
/* 开机自启/托盘启动参数：窗口一开始就不 show（避免 show 后再 hide 的闪烁）。
   早期代码在模块底部才 `if (--hidden && win) win.hide()`，那时 win 恒为 null。 */
const START_HIDDEN = process.argv.includes("--hidden");

let win = null;
let tray = null;
let kernel = null;
let kernelInfo = null; // { port, token }
let shellExecutor = null;
let willQuit = false;
let lastError = null;
let kernelRestartPromise = null;
let crashRestartInFlight = false;

/* ---------- 单实例锁 ---------- */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
}

app.setAppUserModelId("com.prism.agent");

/* ---------- 路径 ---------- */
function userDataDir() {
  return app.getPath("userData");
}
function workspaceRoot() {
  return path.join(userDataDir(), "workspace");
}
function dbPath() {
  return path.join(userDataDir(), "data", "agent.db");
}

/* ---------- 窗口 ---------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 640,
    title: APP_NAME,
    backgroundColor: "#0f1319",
    show: !START_HIDDEN,
    icon: makeTrayIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // 关闭 → 隐藏到托盘（托盘常驻），与旧壳同一语义
  win.on("close", (event) => {
    if (!willQuit) {
      event.preventDefault();
      win.hide();
    }
  });

  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription) => {
    lastError = "界面加载失败：" + errorCode + " " + errorDescription;
    console.error("[prism-desktop] did-fail-load", errorCode, errorDescription);
  });

  if (kernelInfo) {
    win.loadURL(kernelInfo.base + "/");
  } else {
    win.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          "<meta charset='utf-8'><body style='font:14px system-ui;padding:24px;color:#222'>" +
            "<h3>内核尚未就绪</h3><p>正在启动 Agent 内核…</p></body>",
        ),
    );
  }
}

/* ---------- 托盘 ---------- */
function createTray() {
  tray = new Tray(makeTrayIcon());
  tray.setToolTip(APP_NAME);
  refreshTrayMenu();
  tray.on("click", () => {
    if (!win) return;
    if (win.isVisible()) win.hide();
    else {
      win.show();
      win.focus();
    }
  });
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: "显示 Prism Agent",
        click: () => {
          if (win) {
            win.show();
            win.focus();
          }
        },
      },
      {
        label: "模型接入…",
        click: () => {
          openModelSetupWindow();
        },
      },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          willQuit = true;
          app.quit();
        },
      },
    ]),
  );
}

/* ---------- 内核 ---------- */
async function startKernel() {
  const entry = resolveKernelEntry(__dirname);
  if (!fs.existsSync(entry)) {
    throw new Error(
      "找不到内核入口：" + entry + "（先跑 `npm run prebuild` 构建内核与界面）",
    );
  }
  const model = loadModelConfig();
  /* 本地命令执行器：loopback + 随机 token；命令仍由内核逐次审批后才发过来。
     启动失败不阻塞内核（shell_run 会保持未注册），只把原因写日志。 */
  if (!shellExecutor) {
    try {
      const executor = new LocalShellExecutor({ root: workspaceRoot() });
      await executor.start();
      shellExecutor = executor;
      console.log("[prism-desktop] shell executor ready on " + executor.url);
    } catch (error) {
      console.error(
        "[prism-desktop] shell executor unavailable: " +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }
  kernel = new KernelHost({
    entry,
    workspaceRoot: workspaceRoot(),
    dbPath: dbPath(),
    model,
    webDir: resolveWebDist(__dirname),
    ...(shellExecutor
      ? { shellExecutor: { url: shellExecutor.url, token: shellExecutor.token } }
      : {}),
    onLog: (line) => console.log("[kernel] " + line),
    onExit: (code) => {
      void handleKernelCrash(code);
    },
  });
  const info = await kernel.start();
  kernelInfo = { port: info.port, token: info.token, base: kernel.apiBase };
  console.log("[prism-desktop] kernel ready on " + kernelInfo.base);
  await applyStoredGitTokens();
  return kernelInfo;
}

/** 把 safeStorage 里的代码托管 token 回填给新内核（token 不进渲染进程）。 */
async function applyStoredGitTokens() {
  if (!kernelInfo) return;
  const tokens = loadGitTokens();
  for (const [provider, token] of Object.entries(tokens)) {
    try {
      await fetch(kernelInfo.base + "/api/git/connect", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + kernelInfo.token,
        },
        body: JSON.stringify({ provider, token }),
      });
    } catch (error) {
      console.warn(
        "[prism-desktop] git token restore failed for " +
          provider +
          ": " +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }
}

async function restartKernel() {
  if (!kernel) return null;
  if (kernelRestartPromise) return kernelRestartPromise;
  kernelRestartPromise = (async () => {
    console.log("[prism-desktop] restarting kernel…");
    /* saveModelConfig 写的是磁盘；KernelHost.model 还是启动时的旧对象。
       不重新 load，改模型 Key/Base 后重启会继续用旧配置（直到整个 App 重启）。 */
    kernel.model = loadModelConfig();
    const info = await kernel.restart();
    kernelInfo = { port: info.port, token: info.token, base: kernel.apiBase };
    await applyStoredGitTokens();
    return kernelInfo;
  })();
  try {
    return await kernelRestartPromise;
  } finally {
    kernelRestartPromise = null;
  }
}

function loadErrorPage(message) {
  if (!win || win.isDestroyed()) return;
  win.loadURL(
    "data:text/html;charset=utf-8," +
      encodeURIComponent(
        "<meta charset='utf-8'><body style='font:14px system-ui;padding:24px;color:#222'>" +
          "<h3>Agent 内核暂时不可用</h3><p>" +
          String(message).replace(/[<>&]/g, "") +
          "</p><p>请稍候；若持续失败，请查看日志或重新启动 Prism Agent。</p></body>",
      ),
  );
}

/* 成功启动后的内核意外退出：主进程还活着，恢复内核并让渲染进程拿新端口/token。
   主动 stop/restart 的 exit 不会走 onExit（KernelHost 已按 child 身份过滤）。 */
async function handleKernelCrash(code) {
  if (willQuit || crashRestartInFlight) return;
  crashRestartInFlight = true;
  try {
    console.error("[prism-desktop] kernel crashed with code " + String(code));
    lastError = "内核意外退出（code " + String(code) + "），正在重启…";
    loadErrorPage(lastError);
    const info = await restartKernel();
    if (info && win && !win.isDestroyed()) {
      win.loadURL(info.base + "/");
      lastError = null;
    }
  } catch (error) {
    lastError =
      "内核重启失败：" + (error instanceof Error ? error.message : String(error));
    console.error("[prism-desktop] kernel restart after crash failed:", lastError);
    loadErrorPage(lastError);
  } finally {
    crashRestartInFlight = false;
  }
}

/* ---------- 外链与导航守卫 ---------- */
function isInternalUrl(url) {
  if (!kernelInfo) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === "127.0.0.1" &&
      parsed.port === String(kernelInfo.port)
    );
  } catch {
    return false;
  }
}

function openExternalSafe(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  void shell.openExternal(parsed.toString());
  return true;
}

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (isInternalUrl(url)) return;
    event.preventDefault();
    openExternalSafe(url);
  });
});

/* ---------- IPC ---------- */
function assertTrustedSender(event) {
  const sender = event.sender;
  if (!sender) throw new Error("invalid sender");
  const url = sender.getURL();
  if (isInternalUrl(url)) return;
  // 「模型接入」窗口是应用自带的本地页（file://），它也要能调 IPC 存配置。
  // 只放行**应用目录内**的那个文件，别的一律拒。
  if (url.startsWith("file://")) {
    let filePath = "";
    try {
      filePath = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
    } catch {
      filePath = "";
    }
    if (filePath && path.resolve(filePath) === path.resolve(onboardingPath())) {
      return;
    }
  }
  throw new Error("untrusted sender: " + url);
}

/**
 * 启动握手数据：渲染进程据此决定是否显示「去模型设置里填 Key」的引导条。
 * @returns {{ apiBase: string|null, token: string|null, hasKey: boolean,
 *   needsModelSetup: boolean, base: string, model: string, temperature: number,
 *   priceInput: number|null, priceOutput: number|null, currency: string,
 *   workspace: string, version: string, platform: string, isDesktop: true,
 *   lastError: string|null }}
 *   needsModelSetup 为 true = 当前未配 Key；首启不再自动弹独立接入窗口，
 *   改为由前端在设置页高亮「模型设置」并显示引导条，让用户就地填 Key。
 */
ipcMain.handle("prism:bootstrap", async (event) => {
  assertTrustedSender(event);
  const model = loadModelConfig();
  return {
    apiBase: kernelInfo ? kernelInfo.base : null,
    token: kernelInfo ? kernelInfo.token : null,
    hasKey: model.hasKey,
    needsModelSetup: !model.hasKey,
    base: model.base,
    model: model.model,
    temperature: model.temperature,
    priceInput: model.priceInput ?? null,
    priceOutput: model.priceOutput ?? null,
    currency: model.currency ?? "¥",
    workspace: workspaceRoot(),
    version: app.getVersion(),
    platform: process.platform,
    isDesktop: true,
    lastError,
  };
});

function presentModelConfig(model) {
  return {
    profileId: model.profileId,
    profileName: model.profileName,
    base: model.base,
    model: model.model,
    temperature: model.temperature,
    hasKey: model.hasKey,
    priceInput: model.priceInput ?? null,
    priceOutput: model.priceOutput ?? null,
    currency: model.currency ?? "¥",
    activeId: model.activeId,
    profiles: model.profiles,
  };
}

async function restartKernelAndReload() {
  await restartKernel();
  // 内核换端口了 ⇒ 主窗口要重新加载到新地址，渲染进程才能拿到新的 token。
  if (win && kernelInfo) {
    win.loadURL(kernelInfo.base + "/");
  }
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.close();
    setupWindow = null;
  }
}

function modelError(error, fallbackCode) {
  return {
    ok: false,
    message: error instanceof Error ? error.message : String(error),
    code: error && error.code ? error.code : fallbackCode,
  };
}

ipcMain.handle("prism:get-model-config", async (event) => {
  assertTrustedSender(event);
  return presentModelConfig(loadModelConfig());
});

ipcMain.handle("prism:list-model-profiles", async (event) => {
  assertTrustedSender(event);
  const model = loadModelConfig();
  return { activeId: model.activeId, profiles: model.profiles };
});

ipcMain.handle("prism:set-model-profile", async (event, payload) => {
  assertTrustedSender(event);
  const input = payload && typeof payload === "object" ? payload : {};
  try {
    const before = loadModelConfig();
    const targetId =
      typeof input.id === "string" && input.id ? input.id : null;
    const touchesActive = targetId !== null && targetId === before.activeId;
    const saved = saveModelProfile(input);
    if (touchesActive) await restartKernelAndReload();
    return {
      ok: true,
      restarted: touchesActive,
      profile: saved,
    };
  } catch (error) {
    return modelError(error, "save_failed");
  }
});

ipcMain.handle("prism:set-active-model-profile", async (event, id) => {
  assertTrustedSender(event);
  try {
    const saved = setActiveModelProfile(String(id || ""));
    await restartKernelAndReload();
    return { ok: true, profile: saved };
  } catch (error) {
    return modelError(error, "switch_failed");
  }
});

ipcMain.handle("prism:delete-model-profile", async (event, id) => {
  assertTrustedSender(event);
  try {
    const before = loadModelConfig();
    const targetId = String(id || "");
    const saved = deleteModelProfile(targetId);
    if (before.activeId === targetId) await restartKernelAndReload();
    return { ok: true, profile: saved };
  } catch (error) {
    return modelError(error, "delete_failed");
  }
});

ipcMain.handle("prism:set-model-config", async (event, payload) => {
  assertTrustedSender(event);
  const input = payload && typeof payload === "object" ? payload : {};
  try {
    const saved = saveModelConfig(input);
    await restartKernelAndReload();
    return { ok: true, hasKey: saved.hasKey };
  } catch (error) {
    return modelError(error, "save_failed");
  }
});

ipcMain.handle("prism:test-model-connection", async (event, payload) => {
  assertTrustedSender(event);
  const input = payload && typeof payload === "object" ? payload : {};
  const saved =
    (typeof input.profileId === "string" && input.profileId
      ? getModelProfile(input.profileId)
      : null) ?? loadModelConfig();
  const base =
    typeof input.base === "string" && input.base.trim()
      ? input.base.trim()
      : saved.base;
  // 表单留空 Key 时，只有 Base 未变才回退到已保存 Key；否则会把已保存 Key
  // 发给用户刚输入的新主机（任意 http Base 都能拿到 Bearer）。
  const baseUnchanged = base === saved.base;
  const key =
    typeof input.key === "string" && input.key.trim()
      ? input.key
      : baseUnchanged
        ? saved.key
        : "";
  return await testModelConnection({
    base,
    model:
      typeof input.model === "string" && input.model.trim()
        ? input.model
        : saved.model,
    key,
  });
});

ipcMain.handle("prism:check-for-updates", async (event) => {
  assertTrustedSender(event);
  const override =
    typeof process.env.PRISM_UPDATE_FEED_URL === "string" &&
    process.env.PRISM_UPDATE_FEED_URL.trim()
      ? process.env.PRISM_UPDATE_FEED_URL.trim()
      : null;
  const releasesUrl = override ?? DEFAULT_RELEASES_URL;
  /* GITHUB_TOKEN 只发给默认 GitHub feed；覆盖成镜像/内网地址时不带 token，避免外泄。 */
  const token =
    !override && typeof process.env.GITHUB_TOKEN === "string"
      ? process.env.GITHUB_TOKEN
      : undefined;
  return await checkForUpdate({
    currentVersion: app.getVersion(),
    releasesUrl,
    ...(token ? { token } : {}),
  });
});

ipcMain.handle("prism:save-git-token", async (event, provider, token) => {
  assertTrustedSender(event);
  try {
    saveGitToken(String(provider || ""), String(token || ""));
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      code: error && error.code ? error.code : "save_failed",
    };
  }
});

ipcMain.handle("prism:clear-git-token", async (event, provider) => {
  assertTrustedSender(event);
  try {
    clearGitToken(String(provider || ""));
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      code: error && error.code ? error.code : "clear_failed",
    };
  }
});

ipcMain.handle("prism:open-external", async (event, url) => {
  assertTrustedSender(event);
  return { ok: openExternalSafe(String(url || "")) };
});

ipcMain.handle("prism:reveal-file", async (event, workspaceRoot, relativePath) => {
  assertTrustedSender(event);
  return revealTarget(String(workspaceRoot || ""), String(relativePath || ""), shell);
});

/* ---------- 模型接入窗口（模型配置的**唯一**入口） ---------- */
function onboardingPath() {
  const candidates = [
    path.join(__dirname, "resources", "onboarding.html"),
    path.resolve(__dirname, "..", "desktop", "resources", "onboarding.html"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* 忽略 */
    }
  }
  return candidates[0];
}

let setupWindow = null;

function openModelSetupWindow() {
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.show();
    setupWindow.focus();
    return setupWindow;
  }
  setupWindow = new BrowserWindow({
    width: 560,
    height: 620,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: "模型接入 · Prism Agent",
    backgroundColor: "#12161d",
    parent: win && !win.isDestroyed() ? win : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  setupWindow.loadFile(onboardingPath());
  setupWindow.on("closed", () => {
    setupWindow = null;
  });
  return setupWindow;
}

ipcMain.handle("prism:open-model-setup", async (event) => {
  assertTrustedSender(event);
  openModelSetupWindow();
  return { ok: true };
});

ipcMain.handle("prism:get-autolaunch", async (event) => {
  assertTrustedSender(event);
  const settings = app.getLoginItemSettings();
  return { openAtLogin: Boolean(settings.openAtLogin) };
});

ipcMain.handle("prism:set-autolaunch", async (event, on) => {
  assertTrustedSender(event);
  app.setLoginItemSettings({ openAtLogin: Boolean(on), args: ["--hidden"] });
  return { openAtLogin: Boolean(on) };
});

/* ---------- 生命周期 ---------- */
app.whenReady().then(async () => {
  try {
    fs.mkdirSync(workspaceRoot(), { recursive: true });
    fs.mkdirSync(path.dirname(dbPath()), { recursive: true });
  } catch {
    /* 目录建不出来时内核会自己报错，这里不阻断启动 */
  }

  createWindow();
  createTray();

  try {
    await startKernel();
    if (win) win.loadURL(kernelInfo.base + "/");
    // 首启不再自动弹「模型接入」独立窗口：无 Key 也先进主界面（demo 内核照常可用）。
    // 是否需要引导填 Key 由 prism:bootstrap 的 needsModelSetup 告知前端，
    // 前端在设置页高亮「模型设置」并显示引导条，用户按需就地填写。
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    console.error("[prism-desktop] kernel start failed:", lastError);
    if (win) {
      win.loadURL(
        "data:text/html;charset=utf-8," +
          encodeURIComponent(
            "<meta charset='utf-8'><body style='font:14px system-ui;padding:24px;color:#222'>" +
              "<h3>Agent 内核启动失败</h3><p>" +
              String(lastError).replace(/[<>&]/g, "") +
              "</p></body>",
          ),
      );
    }
  }
});

app.on("window-all-closed", () => {
  /* 托盘常驻，不退出 */
});

app.on("activate", () => {
  if (win) {
    win.show();
    win.focus();
  }
});

app.on("before-quit", () => {
  willQuit = true;
  if (kernel) kernel.stop();
  if (shellExecutor) void shellExecutor.stop();
});

// 隐藏启动已通过 createWindow 的 `show: !START_HIDDEN` 处理；模块底部已无 win。
