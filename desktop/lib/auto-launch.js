/**
 * 开机自启 —— 主进程侧唯一实现（IPC 不再自己拼 Electron 调用）。
 *
 * 语义：
 *   · 注册时固定带 `--hidden`：登录系统后在托盘启动，不弹主窗口；
 *   · 读取时如果发现旧版本/移动后的安装路径或旧参数，按当前 exe 自愈重注册；
 *   · 用户在系统「启动应用」里主动禁用（enabled=false）时不自动抢回，尊重系统设置。
 *
 * 纯 Node 依赖注入（只要求 app.getPath/getLoginItemSettings/setLoginItemSettings），
 * 便于用 node:test 覆盖，不需要 Electron 二进制。
 */
const AUTO_LAUNCH_ARGS = ["--hidden"];
const OWN_LAUNCH_NAMES = new Set([
  "com.prism.agent",
  "Prism Agent",
  "prism-agent-desktop",
]);

function normalizePath(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  return value.trim().replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

function samePath(a, b) {
  const left = normalizePath(a);
  const right = normalizePath(b);
  return Boolean(left && right && left === right);
}

function normalizeArg(value) {
  return String(value).replace(/^"|"$/g, "").trim();
}

/**
 * 登录项要注册的真实可执行文件：
 *   · 安装版/解包版 = 当前 exe；
 *   · portable = electron-builder 解压到临时目录运行，当前 exe 会随退出消失，
 *     必须注册用户双击的那个 portable exe（PORTABLE_EXECUTABLE_FILE）。
 */
function resolveLaunchPath(app, env = process.env) {
  const portable =
    env && typeof env.PORTABLE_EXECUTABLE_FILE === "string"
      ? env.PORTABLE_EXECUTABLE_FILE.trim()
      : "";
  return portable || app.getPath("exe");
}

function sameArgs(actual, expected = AUTO_LAUNCH_ARGS) {
  if (!Array.isArray(actual)) return expected.length === 0;
  if (actual.length !== expected.length) return false;
  for (let index = 0; index < expected.length; index += 1) {
    if (normalizeArg(actual[index]) !== normalizeArg(expected[index])) return false;
  }
  return true;
}

function ownEntries(settings, exe, app) {
  const names = new Set(OWN_LAUNCH_NAMES);
  try {
    const appName = typeof app.getName === "function" ? app.getName() : "";
    if (appName) names.add(appName);
  } catch {
    /* 取不到 app 名不影响按路径匹配 */
  }
  const items = Array.isArray(settings?.launchItems) ? settings.launchItems : [];
  return items.filter((item) => {
    if (!item || typeof item !== "object") return false;
    if (samePath(item.path, exe)) return true;
    if (typeof item.name === "string" && names.has(item.name)) return true;
    return false;
  });
}

/** 读取开机自启状态，并在路径/参数过期时按当前 exe 自愈。 */
function readAutoLaunch(app, env = process.env) {
  const exe = resolveLaunchPath(app, env);
  const settings =
    app.getLoginItemSettings({ path: exe, args: [...AUTO_LAUNCH_ARGS] }) || {};
  const entries = ownEntries(settings, exe, app);
  const active = entries.find((item) => item.enabled !== false);
  if (active) {
    const needsRepair =
      !samePath(active.path, exe) || !sameArgs(active.args, AUTO_LAUNCH_ARGS);
    if (needsRepair) {
      try {
        app.setLoginItemSettings({
          openAtLogin: true,
          path: exe,
          args: [...AUTO_LAUNCH_ARGS],
        });
        return { openAtLogin: true };
      } catch {
        return { openAtLogin: Boolean(settings.openAtLogin) };
      }
    }
    return { openAtLogin: Boolean(settings.openAtLogin) };
  }
  /* 有本应用条目但被用户在系统启动项里禁用：不自动重新启用。 */
  if (entries.some((item) => item.enabled === false)) {
    return { openAtLogin: false };
  }
  return { openAtLogin: Boolean(settings.openAtLogin) };
}

/** 写入开机自启状态；返回写入后的真实读取结果。 */
function writeAutoLaunch(app, on, env = process.env) {
  const enabled = Boolean(on);
  const exe = resolveLaunchPath(app, env);
  app.setLoginItemSettings({
    openAtLogin: enabled,
    path: exe,
    args: [...AUTO_LAUNCH_ARGS],
  });
  const actual = readAutoLaunch(app, env);
  return { openAtLogin: actual.openAtLogin };
}

module.exports = {
  AUTO_LAUNCH_ARGS,
  readAutoLaunch,
  writeAutoLaunch,
};
