// 桌面更新检查单测（纯函数 + 假 fetch）：node --test desktop/scripts/test-update-check.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const {
  PRISM_RELEASE_PREFIX,
  compareVersions,
  parseVersion,
  parsePrismReleaseTag,
  evaluateUpdate,
  checkForUpdate,
} = require(path.join(desktopRoot, "lib", "update-check.js"));

test("版本比较：语义化版本 + 预发布排序", () => {
  assert.equal(compareVersions("0.1.0", "0.1.0"), 0);
  assert.equal(compareVersions("v0.1.0", "0.1.0"), 0);
  assert.equal(compareVersions("0.2.0", "0.1.9"), 1);
  assert.equal(compareVersions("0.10.0", "0.9.9"), 1, "数字段按数值比较而非字典序");
  assert.equal(compareVersions("1.0.0", "1.0.0-rc.1"), 1, "正式版 > 预发布");
  assert.equal(compareVersions("1.0.0-rc.2", "1.0.0-rc.1"), 1);
  assert.equal(compareVersions("1.0.0-alpha", "1.0.0-beta"), -1);
  assert.equal(compareVersions("1.0.0-rc.1", "1.0.0-alpha.9"), 1);
  assert.equal(compareVersions("1.0.0+build.1", "1.0.0+build.2"), 0);
  assert.equal(compareVersions("not-a-version", "1.0.0"), null);
  assert.equal(parseVersion("v1.2.3-rc.1")?.version, "1.2.3-rc.1");
});

test("只认 prism-agent-v* 发布 tag，旧工坊 v3.7.x 不会被当成 Prism 更新", () => {
  assert.equal(PRISM_RELEASE_PREFIX, "prism-agent-v");
  assert.equal(parsePrismReleaseTag("prism-agent-v0.2.0")?.version, "0.2.0");
  assert.equal(parsePrismReleaseTag("prism-agent-v0.2.0-rc.1")?.version, "0.2.0-rc.1");
  assert.equal(parsePrismReleaseTag("v3.7.156"), null);
  assert.equal(parsePrismReleaseTag("prism-agent-vnot-semver"), null);
  assert.equal(parsePrismReleaseTag(null), null);

  const noPrismRelease = evaluateUpdate("0.1.0", [
    {
      tag_name: "v3.7.156",
      draft: false,
      html_url: "https://github.com/Levango7/Interaction/releases/tag/v3.7.156",
    },
  ]);
  assert.equal(noPrismRelease.ok, true);
  assert.equal(noPrismRelease.updateAvailable, false);
  assert.equal(noPrismRelease.latestVersion, null);
  assert.match(noPrismRelease.message ?? "", /尚无 Prism Agent 桌面版发布记录/);
});

test("evaluateUpdate：发现新版本 / 已是最新 / 忽略 draft / 非 https 地址不返回", () => {
  const releases = [
    { tag_name: "v3.7.200", draft: false, html_url: "https://old.example/v3" },
    { tag_name: "prism-agent-v0.3.0", draft: true, html_url: "https://x.example/draft" },
    {
      tag_name: "prism-agent-v0.2.0",
      draft: false,
      html_url: "https://github.com/Levango7/Interaction/releases/tag/prism-agent-v0.2.0",
      published_at: "2026-12-26T00:00:00Z",
      body: "修复若干问题",
    },
    { tag_name: "prism-agent-v0.4.0", draft: false, html_url: "http://insecure.example/v0.4" },
  ];
  const available = evaluateUpdate("0.1.0", releases);
  assert.equal(available.ok, true);
  assert.equal(available.updateAvailable, true);
  assert.equal(available.currentVersion, "0.1.0");
  assert.equal(available.latestVersion, "0.2.0");
  assert.match(available.url ?? "", /prism-agent-v0\.2\.0/);
  assert.equal(available.notes, "修复若干问题");
  assert.match(available.message ?? "", /发现新版本 v0\.2\.0/);

  const upToDate = evaluateUpdate("0.2.0", releases);
  assert.equal(upToDate.updateAvailable, false);
  assert.match(upToDate.message ?? "", /当前已是最新版本（v0\.2\.0）/);

  const prerelease = evaluateUpdate("0.2.0-rc.1", [
    { tag_name: "prism-agent-v0.2.0", draft: false, html_url: "https://x.example/v" },
  ]);
  assert.equal(prerelease.updateAvailable, true);

  assert.equal(evaluateUpdate("bad-version", releases).ok, false);
});

test("checkForUpdate：HTTP 错误/网络错误都转成 ok:false 不抛错", async () => {
  const ok = await checkForUpdate({
    currentVersion: "0.1.0",
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => [
        { tag_name: "prism-agent-v0.5.0", draft: false, html_url: "https://x.example/v0.5.0" },
      ],
    }),
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.updateAvailable, true);
  assert.equal(ok.latestVersion, "0.5.0");

  const httpError = await checkForUpdate({
    currentVersion: "0.1.0",
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  assert.equal(httpError.ok, false);
  assert.match(httpError.error ?? "", /HTTP 503/);

  const badShape = await checkForUpdate({
    currentVersion: "0.1.0",
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  });
  assert.equal(badShape.ok, false);
  assert.match(badShape.error ?? "", /格式不正确/);

  const network = await checkForUpdate({
    currentVersion: "0.1.0",
    fetchImpl: async () => {
      throw new Error("ECONNRESET");
    },
  });
  assert.equal(network.ok, false);
  assert.match(network.error ?? "", /ECONNRESET/);
});
