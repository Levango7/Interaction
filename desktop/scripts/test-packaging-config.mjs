#!/usr/bin/env node
/**
 * Windows 产物命名回归（不需要 Electron/Wine）。
 * 防止 nsis 安装包与 portable 便携版共用同一个 artifactName 而互相覆盖：
 * electron-builder 会按 win.target 顺序构建，后构建的 portable 会把安装包覆盖掉。
 *
 * 用法：node --test desktop/scripts/test-packaging-config.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(scriptDir, "..");
const pkg = JSON.parse(readFileSync(path.join(desktopDir, "package.json"), "utf8"));
const build = pkg.build ?? {};

function renderArtifactName(template, version = pkg.version ?? "0.0.0") {
  assert.equal(typeof template, "string", "artifactName 必须是字符串");
  return template
    .replaceAll("${version}", version)
    .replaceAll("${arch}", "x64")
    .replaceAll("${ext}", "exe");
}

test("windows target 同时包含 nsis 与 portable", () => {
  const targets = build.win?.target ?? [];
  assert.ok(targets.includes("nsis"), "win.target 缺少 nsis");
  assert.ok(targets.includes("portable"), "win.target 缺少 portable");
});

test("nsis 与 portable 的 artifactName 必须各自明确且互不碰撞", () => {
  const nsis = build.nsis?.artifactName;
  const portable = build.portable?.artifactName;
  assert.ok(nsis, "build.nsis.artifactName 缺失：会回退到顶层 artifactName");
  assert.ok(portable, "build.portable.artifactName 缺失：会回退到顶层 artifactName");

  const nsisFile = renderArtifactName(nsis);
  const portableFile = renderArtifactName(portable);
  assert.notEqual(nsisFile, portableFile, "nsis 与 portable 会写到同一个 exe");
  assert.match(nsisFile, /-setup\.exe$/);
  assert.match(portableFile, /-portable\.exe$/);
  assert.notEqual(nsisFile, renderArtifactName(build.artifactName ?? ""));
  assert.notEqual(portableFile, renderArtifactName(build.artifactName ?? ""));
});

test("nsis 包含的安装脚本实际存在", () => {
  const include = build.nsis?.include;
  assert.ok(include, "build.nsis.include 缺失");
  assert.ok(existsSync(path.resolve(desktopDir, include)), `安装脚本不存在：${include}`);
});

test("打包脚本直接走本地 electron-builder CLI，不依赖 junction worktree 的 PATH", () => {
  for (const name of ["dist", "dist:dir"]) {
    const script = pkg.scripts?.[name];
    assert.equal(typeof script, "string", `desktop/package.json 缺少 ${name} 脚本`);
    assert.match(
      script,
      /(?:^|&&\s*)node\s+node_modules\/electron-builder\/cli\.js\s/,
      `${name} 未通过 node 直接调用本地 electron-builder CLI`,
    );
    assert.doesNotMatch(script, /&&\s*electron-builder\s/, `${name} 仍依赖 PATH 上的 electron-builder`);
  }
});
