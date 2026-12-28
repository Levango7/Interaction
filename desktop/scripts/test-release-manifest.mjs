#!/usr/bin/env node
/**
 * 发布产物清单单测（不需要 Electron / 网络）。
 * 用法：node --test desktop/scripts/test-release-manifest.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  artifactNames,
  buildReleaseManifest,
  sha256File,
} from "./release-manifest.mjs";

function tempDist() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "prism-release-manifest-"));
}

function writeArtifacts(dir, version, minBytes) {
  const names = artifactNames(version);
  const setup = Buffer.alloc(minBytes + 17, 0x41);
  const portable = Buffer.alloc(minBytes + 31, 0x42);
  fs.writeFileSync(path.join(dir, names.setup), setup);
  fs.writeFileSync(path.join(dir, names.portable), portable);
  return {
    names,
    setupSha: crypto.createHash("sha256").update(setup).digest("hex"),
    portableSha: crypto.createHash("sha256").update(portable).digest("hex"),
  };
}

test("生成 SHA256SUMS.txt 与 RELEASE_NOTES.md（未签名口径）", () => {
  const dir = tempDist();
  try {
    const { names, setupSha, portableSha } = writeArtifacts(dir, "0.1.0", 1000);
    const result = buildReleaseManifest({
      distDir: dir,
      version: "0.1.0",
      tag: "prism-agent-v0.1.0",
      commit: "abc1234",
      date: "2026-12-28T00:00:00.000Z",
      signed: false,
      minBytes: 1000,
    });
    assert.equal(result.ok, true);
    assert.equal(result.artifacts.length, 2);
    assert.equal(result.artifacts[0].sha256, setupSha);
    assert.equal(result.artifacts[1].sha256, portableSha);
    assert.equal(result.artifacts[0].bytes, 1017);
    assert.equal(result.artifacts[1].bytes, 1031);

    const checksums = fs.readFileSync(result.checksumsPath, "utf8");
    assert.equal(
      checksums,
      setupSha + "  " + names.setup + "\n" + portableSha + "  " + names.portable + "\n",
    );

    const notes = fs.readFileSync(result.notesPath, "utf8");
    assert.match(notes, /# Prism Agent v0\.1\.0/);
    assert.match(notes, /prism-agent-v0\.1\.0/);
    assert.match(notes, /abc1234/);
    assert.match(notes, /2026-12-28T00:00:00\.000Z/);
    assert.match(notes, /未签名构建/);
    assert.match(notes, /SmartScreen/);
    assert.ok(notes.includes(setupSha), "notes 应包含 setup sha256");
    assert.ok(notes.includes(portableSha), "notes 应包含 portable sha256");
    assert.ok(notes.includes("1,017 B"), "notes 应包含可读文件大小");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("已签名构建的说明不出现未签名警告", () => {
  const dir = tempDist();
  try {
    writeArtifacts(dir, "0.1.0", 1000);
    const result = buildReleaseManifest({
      distDir: dir,
      version: "0.1.0",
      tag: "prism-agent-v0.1.0",
      commit: "abc1234",
      date: "2026-12-28T00:00:00.000Z",
      signed: true,
      minBytes: 1000,
    });
    const notes = fs.readFileSync(result.notesPath, "utf8");
    assert.match(notes, /已签名构建/);
    assert.doesNotMatch(notes, /未签名构建/);
    assert.doesNotMatch(notes, /SmartScreen/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("缺产物 / 体积异常 / tag 不匹配直接失败（不产出半套清单）", () => {
  const dir = tempDist();
  try {
    const names = artifactNames("0.1.0");
    fs.writeFileSync(path.join(dir, names.setup), Buffer.alloc(2000, 0x41));
    assert.throws(
      () =>
        buildReleaseManifest({
          distDir: dir,
          version: "0.1.0",
          tag: "prism-agent-v0.1.0",
          minBytes: 1000,
        }),
      /发布产物缺失/,
    );
    fs.writeFileSync(path.join(dir, names.portable), Buffer.alloc(100, 0x42));
    assert.throws(
      () =>
        buildReleaseManifest({
          distDir: dir,
          version: "0.1.0",
          tag: "prism-agent-v0.1.0",
          minBytes: 1000,
        }),
      /体积异常/,
    );
    fs.writeFileSync(path.join(dir, names.portable), Buffer.alloc(2000, 0x42));
    assert.throws(
      () =>
        buildReleaseManifest({
          distDir: dir,
          version: "0.1.0",
          tag: "prism-agent-v9.9.9",
          minBytes: 1000,
        }),
      /不一致/,
    );
    assert.equal(fs.existsSync(path.join(dir, "SHA256SUMS.txt")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sha256File 与 Node crypto 结果一致", () => {
  const dir = tempDist();
  try {
    const file = path.join(dir, "sample.bin");
    const data = Buffer.from("prism-release-test\n");
    fs.writeFileSync(file, data);
    const expected = crypto.createHash("sha256").update(data).digest("hex");
    assert.equal(sha256File(file), expected);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
