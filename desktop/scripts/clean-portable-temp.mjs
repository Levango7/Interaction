#!/usr/bin/env node
/**
 * 清理 Prism 便携版（electron-builder portable）在 %TEMP% 的残留解压目录。
 *
 * 背景（2027-01-02 D3 补测实测，docs/prism/D3-ACCEPTANCE-20270102.md §4.4）：
 * 便携版每次启动会在 %TEMP% 留下两份解压物——
 *   1. NSIS 载荷目录：`nsXXXXX.tmp`（前缀 = "ns" + 1 个随机字母，实测 nsa…nsz 全域出现，
 *      非只有 nsz/nsq；内含 `app-64.7z`、`nsis7z.dll`、`7z-out/`）；
 *   2. 应用解压目录：`%TEMP%\<固定名>\`（内含 `Prism Agent.exe`，**没有** `Uninstall Prism Agent.exe`）。
 * 正常退出（托盘「退出」）与强杀（taskkill / 崩溃 / 断电）都不会触发清理——2026-12-28 三次人工托盘退出实测各留一份
 * （stub 进程自身会退出但不执行清理）；两份解压物都留在盘上，由本脚本兜底清掉。
 *
 * 用法：
 *   node desktop/scripts/clean-portable-temp.mjs                  # dry-run（默认），只列出将删 / 保留
 *   node desktop/scripts/clean-portable-temp.mjs --delete         # 真删（先看 dry-run 输出再上）
 *   node desktop/scripts/clean-portable-temp.mjs --min-age-minutes=30 --delete
 *
 * 安全边界：
 *   - 只扫 `os.tmpdir()` 第一层目录，不递归别的盘、不碰用户目录；
 *   - 只删两类「特征命中」的目录（见 classifyTempDirs），其它一概不动；
 *   - 检测到 `Prism Agent.exe` 进程在跑 ⇒ 本轮什么都不删（正在用的解压物不能动）；
 *   - NSIS 载荷目录特征（app-64.7z + nsis7z.dll）对**其它** electron-builder 便携应用同样成立，
 *     所以它必须能与某个 Prism 解压目录按 mtime 配上对（默认 ±120s，实测两者差 0.4s）才允许删；
 *     配不上对的只报告、不动。
 *   - 删除前逐目录确认仍然匹配（防 TOCTOU），失败逐条报告、不中断其余。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export const PRISM_EXE = "Prism Agent.exe";
export const UNINSTALL_EXE = "Uninstall Prism Agent.exe";
export const PAYLOAD_PATTERN = /^ns[a-z].+\.tmp$/i;
export const PAYLOAD_MARKERS = ["app-64.7z", "nsis7z.dll"];
export const EXTRACT_MARKER = "LICENSES.chromium.html";

export const DEFAULT_MIN_AGE_MS = 10 * 60_000;
export const DEFAULT_PAYLOAD_PAIR_MS = 120_000;

/**
 * 读 %TEMP% 第一层目录快照：name -> { files: Set<string>, mtimeMs }（只列文件名，不递归）。
 * 目录名以 `.` 开头的跳过；符号链接跳过（不 follow）。
 */
export function snapshotTempDir(tmp = os.tmpdir()) {
  const snapshot = new Map();
  let names = [];
  try {
    names = fs.readdirSync(tmp);
  } catch {
    return snapshot;
  }
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const full = path.join(tmp, name);
    let stat;
    try {
      stat = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    let files = [];
    try {
      files = fs.readdirSync(full);
    } catch {
      continue;
    }
    snapshot.set(name, { files: new Set(files), mtimeMs: stat.mtimeMs });
  }
  return snapshot;
}

/**
 * 纯分类。snapshot: Map<dirName, { files: Set<string>, mtimeMs }>。
 * 返回 { deletable: [{name, kind, reason}], keep: [{name, kind, reason}] }。
 *
 * - kind "portable-extract"：含 `Prism Agent.exe`、不含 `Uninstall Prism Agent.exe`
 *   （安装目录才带卸载器），且含 `LICENSES.chromium.html`；
 *   年龄 >= minAgeMs → deletable，太新 → keep（可能是正在运行的那一份）。
 * - kind "nsis-payload"：名字匹配 /^ns[a-z].+\.tmp$/i（前缀 "ns"+1 个随机字母，如 nszB308.tmp / nssAB12.tmp），
 *   且含 app-64.7z + nsis7z.dll；
 *   与任一 portable-extract 的 mtime 差 <= payloadPairMs → deletable，否则 keep（可能属于别的应用）。
 * - prismRunning=true → 全部进 keep（绝不下手）。
 */
export function classifyTempDirs(
  snapshot,
  {
    now = Date.now(),
    minAgeMs = DEFAULT_MIN_AGE_MS,
    payloadPairMs = DEFAULT_PAYLOAD_PAIR_MS,
    prismRunning = false,
  } = {},
) {
  const extracts = [];
  const payloads = [];
  const deletable = [];
  const keep = [];

  for (const [name, info] of snapshot) {
    const { files, mtimeMs } = info;
    if (files.has(PRISM_EXE) && !files.has(UNINSTALL_EXE) && files.has(EXTRACT_MARKER)) {
      extracts.push({ name, mtimeMs });
    } else if (PAYLOAD_PATTERN.test(name) && PAYLOAD_MARKERS.every((m) => files.has(m))) {
      payloads.push({ name, mtimeMs });
    }
  }

  for (const e of extracts) {
    if (prismRunning) {
      keep.push({ name: e.name, kind: "portable-extract", reason: "Prism Agent.exe 进程正在运行，本轮不删" });
      continue;
    }
    if (now - e.mtimeMs < minAgeMs) {
      keep.push({ name: e.name, kind: "portable-extract", reason: "目录太新（可能正在使用）" });
      continue;
    }
    deletable.push({ name: e.name, kind: "portable-extract", reason: "Prism 便携版解压目录残留（无卸载器、带 Chromium 授权文件）" });
  }

  for (const p of payloads) {
    if (prismRunning) {
      keep.push({ name: p.name, kind: "nsis-payload", reason: "Prism Agent.exe 进程正在运行，本轮不删" });
      continue;
    }
    const paired = extracts.some((e) => Math.abs(e.mtimeMs - p.mtimeMs) <= payloadPairMs);
    if (!paired) {
      keep.push({ name: p.name, kind: "nsis-payload", reason: "NSIS 载荷目录未与 Prism 解压目录配对（可能属于其它应用），不动" });
      continue;
    }
    if (now - p.mtimeMs < minAgeMs) {
      keep.push({ name: p.name, kind: "nsis-payload", reason: "目录太新（可能正在使用）" });
      continue;
    }
    deletable.push({ name: p.name, kind: "nsis-payload", reason: "与 Prism 便携解压目录按 mtime 配对的 NSIS 载荷残留" });
  }

  return { deletable, keep };
}

/** 检测 Prism Agent.exe 是否正在运行（win32 用 tasklist，其它平台 pgrep）。 */
export function detectPrismRunning() {
  try {
    if (process.platform === "win32") {
      const r = spawnSync("tasklist", ["/FI", "IMAGENAME eq Prism Agent.exe", "/FO", "CSV", "/NH"], {
        encoding: "utf8",
        timeout: 15_000,
      });
      return /prism agent\.exe/i.test(String(r.stdout || ""));
    }
    const r = spawnSync("pgrep", ["-f", "Prism Agent"], { encoding: "utf8", timeout: 15_000 });
    return r.status === 0 && String(r.stdout || "").trim().length > 0;
  } catch {
    // 探测失败按「可能在跑」处理（宁可不动手）
    return true;
  }
}

function removeOne(tmp, name) {
  const full = path.join(tmp, name);
  // 删除前复核：目录还必须是刚才那个特征（防 TOCTOU / 名字被挪用）
  let files;
  try {
    files = new Set(fs.readdirSync(full));
  } catch {
    return { ok: false, error: "目录已不存在或不可读" };
  }
  if (!files.has(PRISM_EXE) && !PAYLOAD_PATTERN.test(name)) {
    return { ok: false, error: "目录内容与分类时不一致，放弃删除" };
  }
  try {
    fs.rmSync(full, { recursive: true, force: true });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error && error.message ? error.message : error) };
  }
}

function main() {
  const args = process.argv.slice(2);
  const doDelete = args.includes("--delete");
  const minAgeArg = args.find((a) => a.startsWith("--min-age-minutes="));
  const minAgeMs = minAgeArg ? Math.max(0, Number(minAgeArg.split("=")[1]) || 0) * 60_000 : DEFAULT_MIN_AGE_MS;
  const tmp = os.tmpdir();

  const prismRunning = detectPrismRunning();
  const snapshot = snapshotTempDir(tmp);
  const { deletable, keep } = classifyTempDirs(snapshot, { now: Date.now(), minAgeMs, prismRunning });

  const bytesOf = (name) => {
    try {
      const st = fs.statSync(path.join(tmp, name));
      return st.isDirectory() ? "-" : String(st.size);
    } catch {
      return "-";
    }
  };

  if (deletable.length === 0 && keep.length === 0) {
    process.stdout.write("[portable-cleanup] %TEMP% 里没有 Prism 便携版相关目录。\n");
    return;
  }
  if (prismRunning) process.stdout.write("[portable-cleanup] 检测到 Prism Agent.exe 正在运行 —— 本轮只报告，不删。\n");
  for (const item of deletable) {
    process.stdout.write(`[portable-cleanup] 将删 [${item.kind}] ${item.name} — ${item.reason}\n`);
  }
  for (const item of keep) {
    process.stdout.write(`[portable-cleanup] 保留 [${item.kind}] ${item.name} — ${item.reason}\n`);
  }
  if (!doDelete) {
    process.stdout.write(`[portable-cleanup] dry-run：命中 ${deletable.length} 个、保留 ${keep.length} 个。加 --delete 才会删除（逐目录复核特征后再删）。\n`);
    return;
  }
  let okCount = 0;
  for (const item of deletable) {
    const r = removeOne(tmp, item.name);
    if (r.ok) {
      okCount += 1;
      process.stdout.write(`[portable-cleanup] 已删 [${item.kind}] ${item.name}（${bytesOf(item.name)}）\n`);
    } else {
      process.stdout.write(`[portable-cleanup] 删除失败 [${item.kind}] ${item.name} — ${r.error}\n`);
    }
  }
  process.stdout.write(`[portable-cleanup] 完成：删除 ${okCount}/${deletable.length}。\n`);
}

const invokedDirectly = Boolean(process.argv[1]) && path.basename(process.argv[1]) === "clean-portable-temp.mjs";
if (invokedDirectly) main();
