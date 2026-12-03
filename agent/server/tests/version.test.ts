import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  FALLBACK_VERSION,
  loadConfig,
  parsePackageVersion,
  resolveVersion,
  resolveVersionFrom,
  versionCandidates,
} from "../src/config.js";

/** 内核自己的 package.json（tests/ 的上一级），用于核对版本单一来源。 */
const packageJsonFile = fileURLToPath(new URL("../package.json", import.meta.url));

function packageVersion(): string {
  const pkg = JSON.parse(fs.readFileSync(packageJsonFile, "utf8")) as {
    version?: unknown;
  };
  assert.equal(typeof pkg.version, "string");
  return pkg.version as string;
}

describe("版本单一来源", () => {
  it("内核版本等于 agent/server/package.json 的 version", () => {
    assert.equal(resolveVersion(), packageVersion());
    assert.equal(loadConfig().version, packageVersion());
  });

  it("兜底常量与 package.json 保持一致（改版本时两处一起改）", () => {
    assert.equal(FALLBACK_VERSION, packageVersion());
  });

  it("内容损坏、缺字段、空串都不算合法版本", () => {
    assert.equal(parsePackageVersion("{ not json"), null);
    assert.equal(parsePackageVersion(JSON.stringify({ name: "without-version" })), null);
    assert.equal(parsePackageVersion(JSON.stringify({ version: "   " })), null);
    assert.equal(parsePackageVersion(JSON.stringify({ version: 7 })), null);
    assert.equal(parsePackageVersion(JSON.stringify({ version: " 1.2.3 " })), "1.2.3");
  });

  it("读取抛错时跳过该候选并继续下一个", () => {
    const seen: string[] = [];
    const version = resolveVersionFrom(["a.json", "b.json"], (file) => {
      seen.push(file);
      if (file === "a.json") throw new Error("EACCES");
      return JSON.stringify({ version: "9.9.9" });
    });
    assert.equal(version, "9.9.9");
    assert.deepEqual(seen, ["a.json", "b.json"]);
  });

  it("候选内容损坏时跳过该候选并继续下一个", () => {
    const version = resolveVersionFrom(["a.json", "b.json"], (file) =>
      file === "a.json" ? "{ not json" : JSON.stringify({ version: "8.8.8" }),
    );
    assert.equal(version, "8.8.8");
  });

  it("所有候选都失效时退回常量，且不抛异常", () => {
    assert.equal(
      resolveVersionFrom(["a.json"], () => {
        throw new Error("unreadable");
      }),
      FALLBACK_VERSION,
    );
    assert.equal(
      resolveVersionFrom(["/definitely/not/here/package.json"]),
      FALLBACK_VERSION,
    );
  });

  it("候选顺序固定，且刻意不包含仓库根 package.json", () => {
    const serverRoot = path.dirname(packageJsonFile);
    const agentRoot = path.resolve(serverRoot, "..");
    const repoRoot = path.resolve(agentRoot, "..");
    const candidates = versionCandidates().map((file) => path.resolve(file));
    assert.equal(candidates.length, 3);
    assert.equal(candidates[1], path.join(serverRoot, "package.json"));
    assert.equal(candidates[2], path.join(agentRoot, "package.json"));
    assert.ok(
      !candidates.includes(path.join(repoRoot, "package.json")),
      "仓库根 package.json 是旧产品线的版本号，不得进入内核版本候选",
    );
  });

  it("按候选顺序取第一个合法版本", () => {
    assert.equal(
      resolveVersionFrom(["a.json", "b.json"], (file) =>
        file === "a.json"
          ? JSON.stringify({ version: "1.0.0" })
          : JSON.stringify({ version: "2.0.0" }),
      ),
      "1.0.0",
    );
  });

  it("默认读取器真的从磁盘读，而不是直接返回兜底常量", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prism-version-"));
    try {
      const file = path.join(dir, "package.json");
      fs.writeFileSync(file, JSON.stringify({ version: "7.7.7" }));
      assert.equal(resolveVersionFrom([file]), "7.7.7");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
