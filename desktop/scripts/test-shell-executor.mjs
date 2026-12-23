#!/usr/bin/env node
/**
 * 桌面版本地 shell 执行器回归（不需要 Electron）。
 *
 * 覆盖：鉴权/Origin/路由拒绝、真实命令 stdout/exitCode、cwd 校验、
 * 输出截断、超时杀进程树并返回 timedOut。
 *
 * 用法：node desktop/scripts/test-shell-executor.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { LocalShellExecutor } = require("../lib/shell-executor.js");

const TOKEN = "test-shell-token";

async function withExecutor(options, fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-shell-exec-"));
  const executor = new LocalShellExecutor({ root, token: TOKEN, ...options });
  await executor.start();
  try {
    return await fn({ executor, root });
  } finally {
    await executor.stop();
    await fs.rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
}

function post(executor, body, headers = {}) {
  return fetch(executor.url + "/run", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + TOKEN,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

test("拒绝未授权、带 Origin、错误方法与未知路径", async () => {
  await withExecutor({}, async ({ executor }) => {
    const noAuth = await fetch(executor.url + "/run", { method: "POST" });
    assert.equal(noAuth.status, 401);

    const badToken = await post(
      executor,
      { command: "echo nope" },
      { authorization: "Bearer wrong" },
    );
    assert.equal(badToken.status, 401);

    const origin = await post(
      executor,
      { command: "echo nope" },
      { origin: "http://evil.example" },
    );
    assert.equal(origin.status, 403);

    const get = await fetch(executor.url + "/run", {
      headers: { authorization: "Bearer " + TOKEN },
    });
    assert.equal(get.status, 405);

    const unknown = await fetch(executor.url + "/other", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN },
    });
    assert.equal(unknown.status, 404);
  });
});

test("执行命令返回 exitCode/stdout/stderr/cwd", async () => {
  await withExecutor({}, async ({ executor, root }) => {
    const ok = await post(executor, {
      command: "node -e \"process.stdout.write('hello-shell')\"",
      cwd: root,
    });
    assert.equal(ok.status, 200);
    const okBody = await ok.json();
    assert.equal(okBody.exitCode, 0);
    assert.match(okBody.stdout, /hello-shell/);
    assert.equal(okBody.timedOut, false);

    const sub = path.join(root, "sub");
    await fs.mkdir(sub);
    const cwdRes = await post(executor, {
      command: "node -e \"console.log(require('path').basename(process.cwd()))\"",
      cwd: sub,
    });
    const cwdBody = await cwdRes.json();
    assert.equal(cwdBody.exitCode, 0);
    assert.match(cwdBody.stdout.trim(), /^sub$/);

    const fail = await post(executor, {
      command: "node -e \"process.stderr.write('boom'); process.exit(3)\"",
      cwd: root,
    });
    const failBody = await fail.json();
    assert.equal(failBody.exitCode, 3);
    assert.match(failBody.stderr, /boom/);

    const badCwd = await post(executor, {
      command: "echo x",
      cwd: path.join(root, "missing-dir"),
    });
    assert.equal(badCwd.status, 400);
  });
});

test("输出超限被截断并标记 truncated", async () => {
  await withExecutor({ maxOutputBytes: 80 }, async ({ executor, root }) => {
    const res = await post(executor, {
      command: "node -e \"process.stdout.write('x'.repeat(500))\"",
      cwd: root,
    });
    const body = await res.json();
    assert.equal(body.exitCode, 0);
    assert.equal(body.truncated, true);
    assert.ok(body.stdout.length <= 80, "stdout 必须被截断到上限内");
  });
});

test("超时杀掉进程树并返回 timedOut，不拖到命令自然结束", async () => {
  await withExecutor({ timeoutMs: 600 }, async ({ executor, root }) => {
    const started = Date.now();
    const res = await post(executor, {
      command: "node -e \"setTimeout(function(){}, 3000)\"",
      cwd: root,
    });
    const elapsed = Date.now() - started;
    const body = await res.json();
    assert.equal(body.timedOut, true);
    assert.ok(elapsed < 2800, "应在超时后尽快返回，实际 " + elapsed + "ms");
  });
});
