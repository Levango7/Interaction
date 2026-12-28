#!/usr/bin/env node
/**
 * 发布 tag 校验：tag 必须是 `prism-agent-v<version>` 且与 desktop/package.json 的 version 完全一致。
 *
 * 发布 workflow 在 tag 触发时先跑这个脚本，避免：
 *   · 旧工坊 v3.7.x 的 tag 误触发 Prism Agent 发布；
 *   · tag 版本与安装包版本不一致，导致「检查更新」与实际产物对不上。
 *
 * 用法：node desktop/scripts/check-release-tag.mjs prism-agent-v0.1.0
 *       （或通过 GITHUB_REF_NAME 传入）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const RELEASE_TAG_PREFIX = "prism-agent-v";
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;

export function parseTagVersion(tag) {
  if (typeof tag !== "string") return null;
  const value = tag.trim();
  if (!value.startsWith(RELEASE_TAG_PREFIX)) return null;
  const version = value.slice(RELEASE_TAG_PREFIX.length);
  return SEMVER_RE.test(version) ? version : null;
}

export function validateReleaseTag(tag, expectedVersion) {
  const version = parseTagVersion(tag);
  if (!version) {
    return {
      ok: false,
      error:
        "发布 tag 必须是 " +
        RELEASE_TAG_PREFIX +
        "<x.y.z> 形式（收到：" +
        String(tag) +
        "）",
    };
  }
  if (typeof expectedVersion !== "string" || !SEMVER_RE.test(expectedVersion.trim())) {
    return {
      ok: false,
      error: "desktop/package.json 的 version 不是合法 semver：" + String(expectedVersion),
    };
  }
  const expected = expectedVersion.trim();
  if (version !== expected) {
    return {
      ok: false,
      error:
        "tag 版本 " +
        version +
        " 与 desktop/package.json 的 version " +
        expected +
        " 不一致",
    };
  }
  return { ok: true, version, tag: tag.trim() };
}

function isMain() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  const tag = process.argv[2] || process.env.GITHUB_REF_NAME || "";
  const here = path.dirname(fileURLToPath(import.meta.url));
  const pkg = JSON.parse(fs.readFileSync(path.resolve(here, "..", "package.json"), "utf8"));
  const result = validateReleaseTag(tag, pkg.version);
  if (!result.ok) {
    console.error("[release-tag] ✗ " + result.error);
    process.exit(1);
  }
  console.log(
    "[release-tag] ✓ " + result.tag + " 与 desktop/package.json version " + result.version + " 一致",
  );
}
