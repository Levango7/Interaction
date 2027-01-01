#!/usr/bin/env node
/**
 * 便携版 %TEMP% 残留清理脚本的单测：分类函数（纯）+ 真实 fs 快照层。
 * 不需要 Electron，也不碰真实 %TEMP%（fs 部分全部落在测试自己的临时目录里）。
 *
 * 用法：node --test desktop/scripts/test-portable-temp-cleanup.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  classifyTempDirs,
  snapshotTempDir,
  PRISM_EXE,
  UNINSTALL_EXE,
  EXTRACT_MARKER,
  PAYLOAD_MARKERS,
} from "./clean-portable-temp.mjs";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

/** 造一个快照条目（文件名集合 + mtime）。 */
function entry(files, mtimeMs = NOW - 2 * HOUR) {
  return { files: new Set(files), mtimeMs };
}

function prismExtractFiles() {
  return [PRISM_EXE, EXTRACT_MARKER, "chrome_100_percent.pak", "resources"];
}

function payloadFiles() {
  return [...PAYLOAD_MARKERS, "System.dll", "7z-out"];
}

function namesOf(list) {
  return list.map((item) => item.name).sort();
}

test("便携解压目录 + 配对载荷（nsz / nss 前缀实测均出现）→ 都进 deletable", () => {
  const snapshot = new Map([
    ["3OIYy65I0fTqd9ifxm3V4VKrBtw", entry(prismExtractFiles(), NOW - 2 * HOUR)],
    ["nszB308.tmp", entry(payloadFiles(), NOW - 2 * HOUR + 400)],
    ["nssAB12.tmp", entry(payloadFiles(), NOW - 2 * HOUR + 400)],
  ]);
  const { deletable, keep } = classifyTempDirs(snapshot, { now: NOW });
  assert.deepEqual(namesOf(deletable), [
    "3OIYy65I0fTqd9ifxm3V4VKrBtw",
    "nssAB12.tmp",
    "nszB308.tmp",
  ]);
  assert.deepEqual(keep, []);
  assert.ok(deletable.some((item) => item.kind === "portable-extract"));
  assert.ok(deletable.some((item) => item.kind === "nsis-payload"));
});

test("载荷前缀边界（ns 后非字母 / 非 ns 开头）→ 不匹配、完全忽略", () => {
  const snapshot = new Map([
    ["3OIYy65I0fTqd9ifxm3V4VKrBtw", entry(prismExtractFiles(), NOW - 2 * HOUR)],
    ["ns9AB12.tmp", entry(payloadFiles(), NOW - 2 * HOUR + 400)], // ns 后是数字
    ["nsAB12.tmp.bak", entry(payloadFiles(), NOW - 2 * HOUR + 400)], // 非 .tmp 结尾
    ["xyzAB12.tmp", entry(payloadFiles(), NOW - 2 * HOUR + 400)], // 非 ns 开头
  ]);
  const { deletable, keep } = classifyTempDirs(snapshot, { now: NOW });
  assert.deepEqual(namesOf(deletable), ["3OIYy65I0fTqd9ifxm3V4VKrBtw"]);
  assert.deepEqual(keep, []);
});

test("安装目录特征（带卸载器）不匹配 —— 不会被当成便携残留", () => {
  const snapshot = new Map([
    ["installed", entry([PRISM_EXE, UNINSTALL_EXE, EXTRACT_MARKER], NOW - 2 * HOUR)],
  ]);
  const { deletable, keep } = classifyTempDirs(snapshot, { now: NOW });
  assert.deepEqual(deletable, []);
  assert.deepEqual(keep, []);
});

test("别人的目录（无 Prism exe）/ 裸载荷（无配对）→ 只保留不动", () => {
  const snapshot = new Map([
    ["other-app", entry(["Other.exe"], NOW - 2 * HOUR)],
    ["nszC001.tmp", entry(payloadFiles(), NOW - 5 * HOUR)],
  ]);
  const { deletable, keep } = classifyTempDirs(snapshot, { now: NOW });
  assert.deepEqual(deletable, []);
  assert.deepEqual(namesOf(keep), ["nszC001.tmp"]);
  assert.match(keep[0].reason, /未与 Prism 解压目录配对/);
});

test("太新的解压目录（< minAge）→ keep（可能正在使用）", () => {
  const snapshot = new Map([
    ["fresh-extract", entry(prismExtractFiles(), NOW - 60_000)],
  ]);
  const { deletable, keep } = classifyTempDirs(snapshot, { now: NOW });
  assert.deepEqual(deletable, []);
  assert.deepEqual(namesOf(keep), ["fresh-extract"]);
  assert.match(keep[0].reason, /太新/);
});

test("Prism 进程在跑 → 一律 keep，绝不下手", () => {
  const snapshot = new Map([
    ["old-extract", entry(prismExtractFiles(), NOW - 2 * HOUR)],
    ["nszOld.tmp", entry(payloadFiles(), NOW - 2 * HOUR + 500)],
  ]);
  const { deletable, keep } = classifyTempDirs(snapshot, { now: NOW, prismRunning: true });
  assert.deepEqual(deletable, []);
  assert.equal(keep.length, 2);
  assert.ok(keep.every((item) => /正在运行/.test(item.reason)));
});

test("载荷缺特征文件（app-64.7z / nsis7z.dll）→ 完全忽略", () => {
  const snapshot = new Map([
    ["nszBare.tmp", entry(["System.dll"], NOW - 2 * HOUR)],
  ]);
  const { deletable, keep } = classifyTempDirs(snapshot, { now: NOW });
  assert.deepEqual(deletable, []);
  assert.deepEqual(keep, []);
});

test("snapshotTempDir 只取第一层目录、跳过符号链接与隐藏项", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prism-cleanup-test-"));
  try {
    fs.mkdirSync(path.join(tmp, "3OIYy65I0fTqd9ifxm3V4VKrBtw"));
    fs.writeFileSync(path.join(tmp, "3OIYy65I0fTqd9ifxm3V4VKrBtw", PRISM_EXE), "x");
    fs.writeFileSync(path.join(tmp, "3OIYy65I0fTqd9ifxm3V4VKrBtw", EXTRACT_MARKER), "x");
    fs.mkdirSync(path.join(tmp, ".hidden-dir"));
    fs.writeFileSync(path.join(tmp, "plain-file.txt"), "x");
    if (process.platform === "win32") {
      // Windows 上创建目录符号链接需要特权，CI 不一定有：没有就跳过这一项
      try {
        fs.symlinkSync(path.join(tmp, "3OIYy65I0fTqd9ifxm3V4VKrBtw"), path.join(tmp, "lnk-dir"), "dir");
      } catch {
        /* ignore */
      }
    } else {
      fs.symlinkSync(path.join(tmp, "3OIYy65I0fTqd9ifxm3V4VKrBtw"), path.join(tmp, "lnk-dir"), "dir");
    }
    const snapshot = snapshotTempDir(tmp);
    assert.ok(snapshot.has("3OIYy65I0fTqd9ifxm3V4VKrBtw"));
    assert.ok(!snapshot.has(".hidden-dir"));
    assert.ok(!snapshot.has("plain-file.txt"));
    assert.ok(!snapshot.has("lnk-dir"), "符号链接目录不应进入快照");
    const { deletable } = classifyTempDirs(snapshot, { now: Date.now() + HOUR, minAgeMs: 0 });
    assert.deepEqual(namesOf(deletable), ["3OIYy65I0fTqd9ifxm3V4VKrBtw"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
