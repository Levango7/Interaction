#!/usr/bin/env node
/**
 * 一次性操作：把 `src/prism-scene-bridge.js` 变成旧产品里的一个正式分块。
 *
 * 旧产品的 `src/*.js` 是从单文件 HTML 的内联脚本里**抽**出来的，所以新增一个块
 * 必须走一遍「注入 → 插入内容 → 抽回」。但这三步各有前置条件，顺序不能错：
 *
 *   ① **注入**要求：BLOCKS 里每个块在 HTML 里都有对应的 SRC 标记（形如
 *      「SRC:x:BEGIN」到「SRC:x:END」的一对），且 `src/` 下每个 .js 都登记在 order.json。
 *      ⇒ 新块此刻**既没有标记、文件也未登记** ⇒ 必须先把文件移出 src/、把 BLOCKS 条目摘掉。
 *   ② **插入**内容：把块内容（连同层注释）插到 Draw 层之前。
 *   ③ **抽回**要求：BLOCKS 里有该块（否则不知道它的名字/层/标题）⇒ 这一步前把条目加回去。
 *      抽回会自动产出 `src/prism-scene-bridge.js`、HTML 里的标记、`src/order.json` 条目
 *      （含权威 tailBlanks）。
 *   ④ 自检：src:check / src:verify / lint:layers / check:modules。
 *
 * **任何一步失败都要把工作树还原回源码态** —— 否则下一次 `git add` 会把 4MB 的
 * 拼回态 HTML 提交进去（本仓 v3.7.40 真实误提交过一次）。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const htmlPath = path.join(repoRoot, "agent-workbench.html");
const blockPath = path.join(repoRoot, "src", "prism-scene-bridge.js");
const orderPath = path.join(repoRoot, "src", "order.json");
const splitPath = path.join(repoRoot, "scripts", "src-split.mjs");
const petPath = path.join(repoRoot, "scripts", "pet-art.mjs");

const ANCHOR = "// ===== Draw Layer (画布层·Design 模式画布编辑器) =====";
const BLOCK_NAME = "prism-scene-bridge";
const BLOCK_LINE =
  "  { name: 'prism-scene-bridge', layer: 'Prism', title: 'Prism 层·场景桥' },\n";

function run(args) {
  execFileSync(process.execPath, args, { cwd: repoRoot, stdio: "inherit" });
}

function log(message) {
  process.stdout.write("[add-block] " + message + "\n");
}

/* ---------- BLOCKS 条目增删 ---------- */
function readSplit() {
  return fs.readFileSync(splitPath, "utf8");
}
function hasBlockEntry() {
  return readSplit().includes("name: '" + BLOCK_NAME + "'");
}
function removeBlockEntry() {
  const text = readSplit();
  const pattern = /[ \t]*\{ name: 'prism-scene-bridge'[^}]*\},?\n/;
  const next = text.replace(pattern, "");
  if (next === text) return;
  fs.writeFileSync(splitPath, next, "utf8");
  log("已从 src-split.mjs 摘除该块条目（注入阶段不需要）");
}
function addBlockEntry() {
  if (hasBlockEntry()) {
    log("src-split.mjs 已有该块条目");
    return;
  }
  const text = readSplit();
  const anchor = "  { name: 'ai-subagent', layer: 'AI', title: 'AI 层·子代理运行时' },\n";
  if (!text.includes(anchor)) throw new Error("src-split.mjs 里找不到 ai-subagent 条目锚点");
  fs.writeFileSync(
    splitPath,
    text.replace(anchor, anchor + BLOCK_LINE),
    "utf8",
  );
  log("已把该块条目加回 src-split.mjs（抽回阶段需要）");
}

/* ---------- order.json 条目增删 ---------- */
function readOrder() {
  return JSON.parse(fs.readFileSync(orderPath, "utf8"));
}
function removeOrderEntry() {
  const order = readOrder().filter((entry) => entry.name !== BLOCK_NAME);
  fs.writeFileSync(orderPath, JSON.stringify(order, null, 2) + "\n", "utf8");
}
function addOrderEntry() {
  const order = readOrder();
  if (order.some((entry) => entry.name === BLOCK_NAME)) return;
  const index = order.findIndex((entry) => entry.name === "ai-subagent");
  order.splice(index >= 0 ? index + 1 : order.length, 0, {
    name: BLOCK_NAME,
    layer: "Prism",
    title: "Prism 层·场景桥",
    tailBlanks: 0,
  });
  fs.writeFileSync(orderPath, JSON.stringify(order, null, 2) + "\n", "utf8");
}

/* ---------- 源码态判定与还原 ---------- */
function isSourceState() {
  try {
    return /\/\*SRC:[\w-]+:BEGIN\*\//.test(fs.readFileSync(htmlPath, "utf8"));
  } catch {
    return true;
  }
}

function extract() {
  run([petPath, "--extract"]);
  run([splitPath, "--extract", "--no-backup"]);
}

/* ---------- 主流程 ---------- */
const stash = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), "prism-block-")),
  BLOCK_NAME + ".js",
);
const blockContent = fs.readFileSync(blockPath, "utf8");

let injected = false;
try {
  log("⓪ 把块文件移出 src/（注入阶段 src/ 里不能有未登记文件）…");
  fs.copyFileSync(blockPath, stash);
  fs.rmSync(blockPath);
  removeOrderEntry();
  removeBlockEntry();

  log("① 注入（src-split + pet-art）…");
  run([splitPath]);
  run([petPath]);
  injected = true;

  log("② 插入块内容到 Draw 层之前…");
  const html = fs.readFileSync(htmlPath, "utf8");
  if (!html.includes(ANCHOR)) throw new Error("找不到锚点：" + ANCHOR);
  if (html.includes("Prism 层·场景桥")) {
    throw new Error("HTML 里已经有 Prism 层块了（可能已插入过）");
  }
  const block = blockContent.replace(/\s+$/, "");
  fs.writeFileSync(
    htmlPath,
    html.replace(ANCHOR, block + "\n\n" + ANCHOR),
    "utf8",
  );
  log("   已插入 " + block.split("\n").length + " 行");

  log("③ 把块条目加回（抽回需要）…");
  addBlockEntry();
  addOrderEntry();

  log("④ 抽回（pet-art --extract + src-split --extract）…");
  extract();
  injected = false;

  log("⑤ 自检…");
  run([splitPath, "--check"]);
  run([splitPath, "--verify"]);
  run([path.join(repoRoot, "scripts", "lint-layers.mjs")]);
  run([path.join(repoRoot, "scripts", "module-graph.mjs"), "--check"]);
  log("全部通过。");
} catch (error) {
  process.stderr.write(
    "[add-block] 失败：" + (error instanceof Error ? error.message : String(error)) + "\n",
  );
  process.exitCode = 1;
} finally {
  if (!isSourceState()) {
    log("收尾：把工作树还原回源码态…");
    try {
      extract();
    } catch (error) {
      process.stderr.write(
        "[add-block] 还原失败，请手工跑 `npm run src:extract`：" +
          (error instanceof Error ? error.message : String(error)) +
          "\n",
      );
    }
  }
  // 无论成败，都保证 src/ 里有这个文件、条目在位（下次可重跑）
  try {
    if (!fs.existsSync(blockPath) && fs.existsSync(stash)) {
      fs.copyFileSync(stash, blockPath);
    }
  } catch {
    /* 忽略 */
  }
}
