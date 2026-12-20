#!/usr/bin/env node
/**
 * 桌面端预构建 —— 把 Agent 内核与界面做进 `desktop/` 的打包目录。
 *
 * 流程：
 *   ① 构建内核（agent/server → agent/server/dist）
 *   ② 构建界面（agent/web → agent/web/dist）
 *   ③ **打包**内核成单文件（esbuild，把 zod 等依赖内联）→ desktop/resources/kernel/index.js
 *   ④ 界面 dist → desktop/web/dist/
 *
 * 为什么内核要**打包**而不是拷贝 dist：
 * 拷贝 dist 会得到一堆 `import "zod"` 的相对引用，而产物里**没有 node_modules** ——
 * 跑起来直接 `ERR_MODULE_NOT_FOUND: Cannot find package 'zod'`。
 * （这是 smoke-kernel.mjs 实测抓到的真问题，不是理论风险。）
 * 用 esbuild 打成单文件后，内核只剩 Node 内置依赖（`node:sqlite` 等），
 * 产物自包含，也不用给 electron-builder 再配 `asarUnpack` 之类。
 *
 * 为什么界面要拷贝而不是打包：界面是静态资源，拷贝即可（React 已经由 vite 打成 bundle）。
 *
 * 为什么拷贝而不是直接引用 `../agent/...`：
 * electron-builder 的 `files` 白名单**不允许**引用包目录之外的路径，产物里必须自包含。
 * 旧产品的 `prebuild` 也是同一套路（拷 html + vendor）。
 *
 * 用法：node desktop/scripts/prebuild.mjs [--skip-build]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, "..");
const repoRoot = path.resolve(desktopRoot, "..");
const agentRoot = path.join(repoRoot, "agent");
const require = createRequire(import.meta.url);

const skipBuild = process.argv.includes("--skip-build");

function log(message) {
  process.stdout.write("[prebuild] " + message + "\n");
}

function run(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
}

function copyDir(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}

if (!skipBuild) {
  log("building kernel (agent/server) …");
  run("npm", ["run", "build", "-w", "server"], agentRoot);
  log("building web (agent/web) …");
  run("npm", ["run", "build", "-w", "web"], agentRoot);
} else {
  log("skipping build (--skip-build)");
}

const kernelDist = path.join(agentRoot, "server", "dist");
const webDist = path.join(agentRoot, "web", "dist");

if (!fs.existsSync(path.join(kernelDist, "index.js"))) {
  throw new Error("内核构建产物缺失：" + path.join(kernelDist, "index.js"));
}
if (!fs.existsSync(path.join(webDist, "index.html"))) {
  throw new Error("界面构建产物缺失：" + path.join(webDist, "index.html"));
}

/* ---------- ③ 内核打包成单文件 ---------- */
/* esbuild 是 agent 的 tsx 依赖（agent/node_modules/esbuild），不是根依赖；
   干净检出若只跑过 agent 的 npm ci，这里从 desktop 解析不到。先按正常解析，
   找不到再用 agent 的 node_modules 作为解析起点（不额外要求新的依赖声明）。 */
let esbuildPath;
try {
  esbuildPath = require.resolve("esbuild");
} catch {
  esbuildPath = require.resolve("esbuild", {
    paths: [path.join(agentRoot, "node_modules")],
  });
}
const { build } = await import(pathToFileUrl(esbuildPath));

/* 版本号必须在**清空目标目录之前**读好并校验：否则校验失败时
 * resources/kernel/ 只剩 index.js、没有旁车 package.json，桌面端启动
 * 会静默退回兜底常量，而构建在半成品状态结束。 */
const kernelVersion = JSON.parse(
  fs.readFileSync(path.join(agentRoot, "server", "package.json"), "utf8"),
).version;
if (typeof kernelVersion !== "string" || !kernelVersion.trim()) {
  throw new Error("agent/server/package.json 缺少合法的 version 字段");
}

const kernelTarget = path.join(desktopRoot, "resources", "kernel");
fs.rmSync(kernelTarget, { recursive: true, force: true });
fs.mkdirSync(kernelTarget, { recursive: true });

log("bundling kernel → resources/kernel/index.js …");
await build({
  entryPoints: [path.join(kernelDist, "index.js")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: path.join(kernelTarget, "index.js"),
  // node: 前缀的内置模块一律外置（node:sqlite 等）；其余依赖全部内联。
  external: ["node:sqlite", "node:fs", "node:path", "node:http", "node:crypto",
    "node:os", "node:url", "node:events", "node:util", "node:buffer"],
  banner: {
    js: "// Prism Agent kernel bundle — built by desktop/scripts/prebuild.mjs\n",
  },
  logLevel: "warning",
});
/* 桌面单文件包的旁车 package.json 必须带上同一个 version —— 内核运行时按
 * 「模块目录 → server 根 → workspace 根」的顺序找 version（见
 * agent/server/src/config.ts），这个旁车文件正好命中第一优先级，于是三种
 * 运行形态（tsx / 构建产物 / 桌面单文件包）对外报的版本号完全一致。
 * 先写临时文件再 rename：中途崩溃不会留下半截 JSON。 */
const manifestTmp = path.join(kernelTarget, "package.json.tmp");
fs.writeFileSync(
  manifestTmp,
  JSON.stringify(
    { type: "module", name: "prism-agent-kernel", version: kernelVersion, private: true },
    null,
    2,
  ) + "\n",
);
fs.renameSync(manifestTmp, path.join(kernelTarget, "package.json"));
log("kernel → resources/kernel/index.js (" + Math.round(fs.statSync(path.join(kernelTarget, "index.js")).size / 1024) + " KB)");

/* ---------- ④ 界面 ---------- */
const webTarget = path.join(desktopRoot, "web", "dist");
copyDir(webDist, webTarget);
log("web → web/dist (" + fs.readdirSync(webTarget).length + " entries)");

/* ---------- ⑤ 工坊页面（已有用户的工坊界面与数据） ---------- *
 * 必须经 with-injected.mjs：它在「注入态」下跑我们的拷贝脚本，并且**无论成败
 * 都把工作树还原回源码态**（否则 4MB 的拼回态 HTML 会留在工作区等着被误提交）。 */
log("copying workbench page (injected state, auto-restored) …");
run(
  "node",
  [
    path.join(repoRoot, "scripts", "with-injected.mjs"),
    "node",
    path.join(desktopRoot, "scripts", "copy-workbench.mjs"),
  ],
  repoRoot,
);
log("done.");

function pathToFileUrl(filePath) {
  const resolved = path.resolve(filePath);
  const asPath = resolved.replace(/\\/g, "/");
  return "file://" + (asPath.startsWith("/") ? "" : "/") + asPath;
}
