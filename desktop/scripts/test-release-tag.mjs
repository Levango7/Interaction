#!/usr/bin/env node
/**
 * 发布 tag 校验单测（不需要 Electron / 网络）。
 * 用法：node --test desktop/scripts/test-release-tag.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RELEASE_TAG_PREFIX,
  parseTagVersion,
  validateReleaseTag,
} from "./check-release-tag.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

test("合法 tag：prism-agent-v<version> 且与 package version 一致", () => {
  assert.equal(RELEASE_TAG_PREFIX, "prism-agent-v");
  assert.equal(parseTagVersion("prism-agent-v0.1.0"), "0.1.0");
  assert.deepEqual(validateReleaseTag("prism-agent-v0.1.0", "0.1.0"), {
    ok: true,
    version: "0.1.0",
    tag: "prism-agent-v0.1.0",
  });
});

test("预发布版本同样支持", () => {
  assert.equal(parseTagVersion("prism-agent-v0.2.0-rc.1"), "0.2.0-rc.1");
  assert.equal(validateReleaseTag("prism-agent-v0.2.0-rc.1", "0.2.0-rc.1").ok, true);
});

test("tag 与 package version 不一致时拒绝", () => {
  const result = validateReleaseTag("prism-agent-v0.1.1", "0.1.0");
  assert.equal(result.ok, false);
  assert.match(result.error, /不一致/);
});

test("旧工坊 v3.7.x / 缺前缀 / vv 前缀都拒绝", () => {
  for (const tag of ["v3.7.156", "3.7.156", "prism-agent-0.1.0", "prism-agent-vv0.1.0", ""]) {
    const result = validateReleaseTag(tag, "0.1.0");
    assert.equal(result.ok, false, "应拒绝 " + tag);
  }
});

test("非法 semver 或非法 package version 拒绝", () => {
  assert.equal(validateReleaseTag("prism-agent-v0.1", "0.1").ok, false);
  assert.equal(validateReleaseTag("prism-agent-v0.1.0", "not-a-version").ok, false);
});

test("CLI：匹配时 exit 0，不匹配时 exit 1", () => {
  const ok = spawnSync(
    process.execPath,
    [path.join(here, "check-release-tag.mjs"), "prism-agent-v0.1.0"],
    { encoding: "utf8" },
  );
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /一致/);
  const bad = spawnSync(
    process.execPath,
    [path.join(here, "check-release-tag.mjs"), "prism-agent-v9.9.9"],
    { encoding: "utf8" },
  );
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /不一致/);
});
