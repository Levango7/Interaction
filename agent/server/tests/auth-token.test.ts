import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  AUTH_TOKEN_FILE_NAME,
  defaultAuthTokenFile,
  ensureLoopbackAuthToken,
  isValidAuthToken,
} from "../src/auth-token.js";

describe("loopback 默认鉴权令牌", () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-auth-token-"));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("首次生成随机 token 并写入 0600 文件，第二次复用同一文件", async () => {
    const dbPath = path.join(root, "data", "agent.db");
    const first = ensureLoopbackAuthToken(dbPath);
    assert.equal(first.file, path.join(root, "data", AUTH_TOKEN_FILE_NAME));
    assert.equal(first.generated, true);
    assert.ok(first.token.length >= 32);
    assert.ok(isValidAuthToken(first.token));
    assert.equal(
      (await fs.readFile(first.file, "utf8")).trim(),
      first.token,
    );
    if (process.platform !== "win32") {
      const stat = await fs.stat(first.file);
      assert.equal(stat.mode & 0o777, 0o600);
    }

    const second = ensureLoopbackAuthToken(dbPath);
    assert.equal(second.generated, false);
    assert.equal(second.token, first.token);
    assert.equal(second.file, first.file);
  });

  it("AGENT_AUTH_TOKEN_FILE 可覆盖持久化位置（相对路径解析为绝对路径）", async () => {
    const custom = path.join(root, "custom", "pairing-token.txt");
    const ensured = ensureLoopbackAuthToken(path.join(root, "agent.db"), custom);
    assert.equal(ensured.file, custom);
    assert.equal(ensured.generated, true);
    assert.equal(
      (await fs.readFile(custom, "utf8")).trim(),
      ensured.token,
    );
    assert.equal(defaultAuthTokenFile(path.join(root, "agent.db")),
      path.join(root, AUTH_TOKEN_FILE_NAME));
  });

  it("已存在的 token 文件非法或为空时 fail-closed，不静默覆盖", async () => {
    const file = path.join(root, AUTH_TOKEN_FILE_NAME);
    await fs.writeFile(file, "too-short\n", "utf8");
    assert.throws(
      () => ensureLoopbackAuthToken(path.join(root, "agent.db")),
      /invalid or empty/,
    );
    await fs.writeFile(file, "", "utf8");
    assert.throws(
      () => ensureLoopbackAuthToken(path.join(root, "agent.db")),
      /invalid or empty/,
    );
  });
});
