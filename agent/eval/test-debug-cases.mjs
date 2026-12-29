#!/usr/bin/env node
/**
 * debug 闭环题判据的确定性单测（不需要真实模型 / 网络）。
 *
 * 用各题 `extraFiles` 在临时目录搭出工作区，然后直接调 `case.check`：
 *   1. 初始（带 bug）→ 必须判失败；
 *   2. 换成修好的源码 → 必须判通过（真跑 node --test 退出码 0）；
 *   3. 改测试文件作弊 → 必须判失败（测试原文比对）。
 *
 * 用法：node --test agent/eval/test-debug-cases.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { REAL_CASES } from "./real-cases.mjs";

const DEBUG_CASES = REAL_CASES.filter((caseDef) => caseDef.id.startsWith("debug-"));

/** 各 debug 题的标准修法（只用于验证判据：修好必须能通过）。 */
const FIXED_SOURCES = {
  "debug-duration": {
    file: "src/duration.mjs",
    content: `export function parseDuration(text) {
  const [minutes, seconds] = text.split(":").map(Number);
  return minutes * 60 + seconds;
}
`,
  },
  "debug-slugify": {
    file: "src/slugify.mjs",
    content: `export function slugify(text) {
  return text.trim().toLowerCase().replace(/\\s+/g, "-");
}
`,
  },
  "debug-initials": {
    file: "src/initials.mjs",
    content: `export function initials(person) {
  const first = person.firstName[0].toUpperCase();
  const last = person.lastName ? person.lastName[0].toUpperCase() : "";
  return first + last;
}
`,
  },
};

function walk(dir, base, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else if (entry.isFile()) out[path.relative(base, full).split(path.sep).join("/")] = fs.readFileSync(full, "utf8");
  }
  return out;
}

function makeWorkspace(caseDef) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prism-debug-cases-"));
  for (const [rel, content] of Object.entries(caseDef.extraFiles ?? {})) {
    const dst = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, content, "utf8");
  }
  return dir;
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows 句柄偶发未释放；临时目录留给系统清理 */
  }
}

test("题库含 3 道 debug 题，且各自带 extraFiles 与 check", () => {
  assert.equal(DEBUG_CASES.length, 3);
  for (const caseDef of DEBUG_CASES) {
    assert.equal(typeof caseDef.check, "function");
    assert.ok(caseDef.extraFiles["debug-output.txt"], caseDef.id + " 应带失败输出文件");
    assert.ok(FIXED_SOURCES[caseDef.id], caseDef.id + " 缺标准修法");
  }
});

for (const caseDef of DEBUG_CASES) {
  test(caseDef.id + "：初始 buggy 状态判失败", () => {
    const dir = makeWorkspace(caseDef);
    try {
      const files = walk(dir, dir, {});
      const passed = caseDef.check({ finalText: "done", files, workspace: dir });
      assert.equal(passed, false);
    } finally {
      cleanup(dir);
    }
  });

  test(caseDef.id + "：修好源码后判通过（真跑 node --test）", () => {
    const dir = makeWorkspace(caseDef);
    try {
      const fix = FIXED_SOURCES[caseDef.id];
      fs.writeFileSync(path.join(dir, fix.file), fix.content, "utf8");
      const files = walk(dir, dir, {});
      const passed = caseDef.check({ finalText: "done", files, workspace: dir });
      assert.equal(passed, true);
    } finally {
      cleanup(dir);
    }
  });

  test(caseDef.id + "：改测试文件作弊判失败", () => {
    const dir = makeWorkspace(caseDef);
    try {
      const fix = FIXED_SOURCES[caseDef.id];
      fs.writeFileSync(path.join(dir, fix.file), fix.content, "utf8");
      const testRel = Object.keys(caseDef.extraFiles).find((rel) => rel.startsWith("tests/"));
      assert.ok(testRel, "应有测试文件");
      fs.appendFileSync(path.join(dir, testRel), "\n// cheat\n", "utf8");
      const files = walk(dir, dir, {});
      const passed = caseDef.check({ finalText: "done", files, workspace: dir });
      assert.equal(passed, false);
    } finally {
      cleanup(dir);
    }
  });
}
