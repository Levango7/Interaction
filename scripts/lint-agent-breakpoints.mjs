/**
 * lint-agent-breakpoints.mjs —— agent/web 断点纪律守卫。
 *
 * 背景：`agent/web` 的响应式断点此前未登记、CSS 与 JS 两套手动同步
 * （见 docs/prism/RESPONSIVE-AUDIT-2026-12-08.md G1/G2）。本脚本把
 * 断点变成**机器可核验**：只允许登记集里的视口断点值，新增未登记值即红。
 *
 * 与旧产品线 `scripts/lint-breakpoints.mjs`（管 src/）互补，不改它。
 *
 * 用法：node scripts/lint-agent-breakpoints.mjs
 * 退出码：0 = 全部登记；1 = 出现未登记断点值。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const webSrc = path.join(repoRoot, "agent", "web", "src");

/**
 * 已登记的 agent/web 视口断点（px）。
 * 来源：2026-12-08 实测 `agent/web/src` 全量 @media + innerWidth/matchMedia。
 * 900/901 与 1240/1241 是同一抽屉边界的 max/min 两侧，成对登记。
 */
export const REGISTERED_BREAKPOINTS = [
  "560",
  "640",
  "760",
  "900",
  "901",
  "1180",
  "1240",
  "1241",
];

const REGISTERED = new Set(REGISTERED_BREAKPOINTS);

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (/\.(css|ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** 从 CSS @media 行提取视口断点值。 */
function cssBreakpoints(text) {
  const values = [];
  for (const line of text.split("\n")) {
    if (!line.includes("@media")) continue;
    const matches = line.matchAll(/\((?:min|max)-width:\s*(\d+)px/g);
    for (const match of matches) values.push(match[1]);
  }
  return values;
}

/** 从 TS/TSX 提取命令式断点（innerWidth <= N / matchMedia）。 */
function jsBreakpoints(text) {
  const values = [];
  for (const match of text.matchAll(/innerWidth\s*<=\s*(\d+)/g)) {
    values.push(match[1]);
  }
  for (const match of text.matchAll(
    /matchMedia\(\s*["']\(?(?:min|max)-width:\s*(\d+)px/g,
  )) {
    values.push(match[1]);
  }
  return values;
}

function main() {
  const files = walk(webSrc, []);
  const unregistered = [];
  let found = 0;

  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const values = file.endsWith(".css")
      ? cssBreakpoints(text)
      : jsBreakpoints(text);
    for (const value of values) {
      found += 1;
      if (!REGISTERED.has(value)) {
        unregistered.push({ file: path.relative(repoRoot, file), value });
      }
    }
  }

  if (unregistered.length > 0) {
    process.stdout.write(
      "[lint-agent-breakpoints] ✗ 出现未登记的视口断点值：\n",
    );
    for (const item of unregistered) {
      process.stdout.write(
        "  " + item.file + "  " + item.value + "px\n",
      );
    }
    process.stdout.write(
      "  登记集：" + REGISTERED_BREAKPOINTS.join("/") + "\n",
    );
    process.stdout.write(
      "  新增断点值前先在 REGISTERED_BREAKPOINTS 登记并说明理由。\n",
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      "[lint-agent-breakpoints] ✓ " +
        files.length +
        " 个文件、" +
        found +
        " 处视口断点全部登记（" +
        REGISTERED_BREAKPOINTS.join("/") +
        "），无新增\n",
    );
  }
}

main();
