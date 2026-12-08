#!/usr/bin/env node
/**
 * 把旧工坊页面（单文件 HTML + vendor 资源）拷进桌面端的打包目录。
 *
 * 必须在**注入态**下运行（拼回态才有完整内容）——所以由 desktop 的 prebuild
 * 通过 `scripts/with-injected.mjs` 调用：它保证无论成败都把工作树还原回源码态。
 *
 * 为什么不直接把仓库里的 agent-workbench.html 拷过去：源码态的那份只有块标记，
 * 是**跑不起来**的（README 明确写了「直接双击打开仓库里的 HTML 不会得到可用应用」）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, "..");
const repoRoot = path.resolve(desktopRoot, "..");

const source = path.join(repoRoot, "agent-workbench.html");
// 构建产物放 build/（已 gitignore）——**不能**放进 resources/：那里除 onboarding.html
// 外都是产物，而 resources/ 下的东西若被提交，会把 4MB 的拼回态 HTML 塞进仓库
// （本仓 v3.7.40 真实误提交过一次）。
const target = path.join(desktopRoot, "build", "workbench.html");

if (!fs.existsSync(source)) {
  throw new Error("找不到工坊页面：" + source);
}
const html = fs.readFileSync(source, "utf8");
// 守卫：源码态的 HTML 只有**空的**块标记，是跑不起来的（README 明确写了
// 「直接双击打开仓库里的 HTML 不会得到可用应用」）。必须拒绝，不能拷进产物。
//
// 判据不能用「有没有 SRC 标记」—— **注入态里标记同样存在**（内容插在标记之间），
// 两种状态都会命中。要用「只有注入态才有的东西」：ai-tools 块的函数体。
if (!html.includes("function execTool(name, args, force)")) {
  throw new Error(
    "工坊页面处于源码态（块内容已被抽走）—— 必须经 scripts/with-injected.mjs 在注入态下运行本脚本",
  );
}

fs.mkdirSync(path.dirname(target), { recursive: true });
fs.copyFileSync(source, target);
process.stdout.write(
  "[copy-workbench] workbench.html → build/workbench.html (" +
    Math.round(fs.statSync(target).size / 1024) +
    " KB)\n",
);

// vendor（Mermaid / pdf.js 等运行时资源）——工坊页面按相对路径引用
const vendorSource = path.join(repoRoot, "vendor");
const vendorTarget = path.join(desktopRoot, "build", "vendor");
if (fs.existsSync(vendorSource)) {
  fs.rmSync(vendorTarget, { recursive: true, force: true });
  fs.cpSync(vendorSource, vendorTarget, { recursive: true });
  process.stdout.write("[copy-workbench] vendor → build/vendor\n");
}
