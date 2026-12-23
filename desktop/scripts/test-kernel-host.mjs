#!/usr/bin/env node
/**
 * KernelHost 生命周期回归（不需要 Electron）。
 * 用 Module._load 把 electron.utilityProcess 换成假进程，验证：
 *  - restart 等旧子进程实际 exit 才 fork 新进程（不是 400ms sleep）；
 *  - 旧子进程迟到的 exit 不会清掉新 child/port；
 *  - 只有“成功启动后的意外退出”才触发 onExit，主动 stop/restart 不触发。
 *
 * 用法：node desktop/scripts/test-kernel-host.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Module = require("node:module");

let nextPort = 41100;
let children = [];

class FakeChild extends EventEmitter {
  constructor(port) {
    super();
    this.port = port;
    this.stdout = new EventEmitter();
    this.stderr = new EventEmitter();
    this.stdin = new EventEmitter();
    this.stdin.write = () => true;
    this.manualExit = false;
    this.killed = false;
  }

  kill() {
    this.killed = true;
    if (!this.manualExit) setImmediate(() => this.emit("exit", 0));
  }

  announce() {
    this.stdout.emit(
      "data",
      Buffer.from(
        "[prism-agent] listening on http://127.0.0.1:" + String(this.port) + "\n",
      ),
    );
  }
}

const fakeUtilityProcess = {
  fork() {
    const child = new FakeChild(nextPort++);
    children.push(child);
    return child;
  },
};

const originalLoad = Module._load;
Module._load = function loading(request, parent, isMain) {
  if (request === "electron") return { utilityProcess: fakeUtilityProcess };
  return originalLoad.call(this, request, parent, isMain);
};
let KernelHost;
try {
  ({ KernelHost } = require("../lib/kernel-host.js"));
} finally {
  Module._load = originalLoad;
}

function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function waitFor(predicate, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await tick();
  }
  throw new Error("timed out waiting for condition");
}

function makeHost(onExit) {
  return new KernelHost({
    entry: "fake-entry.js",
    workspaceRoot: "C:/fake/workspace",
    dbPath: "C:/fake/agent.db",
    model: {},
    ...(onExit ? { onExit } : {}),
  });
}

async function startChild(host) {
  const pending = host.start();
  await tick();
  const child = children[children.length - 1];
  child.announce();
  const info = await pending;
  return { child, info };
}

test.beforeEach(() => {
  children = [];
  nextPort = 41100;
});

test("restart 等旧子进程实际 exit 后才 fork 新进程", async () => {
  const host = makeHost();
  try {
    const { child: oldChild, info: info1 } = await startChild(host);
    oldChild.manualExit = true;
    const restarting = host.restart();
    await tick();
    assert.equal(children.length, 1, "旧进程还没 exit 就 fork 了新进程");
    oldChild.emit("exit", 0);
    await waitFor(() => children.length === 2);
    const newChild = children[1];
    newChild.announce();
    const info2 = await restarting;
    assert.notEqual(info2.port, info1.port);
    assert.equal(host.port, info2.port);
    assert.equal(host.child, newChild);
    assert.equal(host.apiBase, "http://127.0.0.1:" + String(info2.port));
  } finally {
    await host.stop();
  }
});

test("旧子进程迟到的 exit 不会清掉新 child/port", async () => {
  const host = makeHost();
  try {
    const { child: oldChild, info: info1 } = await startChild(host);
    oldChild.manualExit = true;
    const stopping = host.stop(); // 旧 child 还没真的退出
    const secondPending = host.start();
    await tick();
    const newChild = children[children.length - 1];
    assert.notEqual(newChild, oldChild);
    newChild.announce();
    const info2 = await secondPending;
    oldChild.emit("exit", 9); // 迟到的旧 exit
    await tick();
    await stopping;
    assert.notEqual(info2.port, info1.port);
    assert.equal(host.port, info2.port);
    assert.equal(host.child, newChild);
    assert.equal(host.apiBase, "http://127.0.0.1:" + String(info2.port));
  } finally {
    await host.stop();
  }
});

test("只有成功启动后的意外退出触发 onExit；主动 stop 不触发", async () => {
  const exits = [];
  const host = makeHost((code) => exits.push(code));
  try {
    const { child } = await startChild(host);
    child.emit("exit", 7);
    await tick();
    assert.deepEqual(exits, [7]);
    assert.equal(host.port, null);
    assert.equal(host.child, null);

    // 崩溃后重新 start，再主动 stop，不应把这次 exit 当意外。
    const restarted = host.start();
    await tick();
    const newChild = children[children.length - 1];
    newChild.announce();
    await restarted;
    await host.stop();
    assert.deepEqual(exits, [7]);
  } finally {
    await host.stop();
  }
});

test("start 等待握手时 stop 会立刻拒绝 start，而不是等 20s 超时", async () => {
  const host = makeHost();
  try {
    const starting = host.start();
    await tick();
    const child = children[0];
    child.manualExit = true;
    const stopping = host.stop();
    child.emit("exit", 1);
    await assert.rejects(starting, /提前退出/);
    await stopping;
    assert.equal(host.child, null);
  } finally {
    await host.stop();
  }
});

test("shellExecutor 注入 AGENT_SHELL_EXECUTOR_*，并清掉宿主残留变量", () => {
  const oldUrl = process.env.AGENT_SHELL_EXECUTOR_URL;
  const oldToken = process.env.AGENT_SHELL_EXECUTOR_TOKEN;
  try {
    process.env.AGENT_SHELL_EXECUTOR_URL = "http://127.0.0.1:1/stale";
    process.env.AGENT_SHELL_EXECUTOR_TOKEN = "stale-token";

    const without = makeHost();
    const envA = without.buildEnv();
    assert.equal(envA.AGENT_SHELL_EXECUTOR_URL, undefined);
    assert.equal(envA.AGENT_SHELL_EXECUTOR_TOKEN, undefined);

    const withExecutor = new KernelHost({
      entry: "fake-entry.js",
      workspaceRoot: "C:/fake/workspace",
      dbPath: "C:/fake/agent.db",
      model: {},
      shellExecutor: { url: "http://127.0.0.1:5555", token: "fresh-token" },
    });
    const envB = withExecutor.buildEnv();
    assert.equal(envB.AGENT_SHELL_EXECUTOR_URL, "http://127.0.0.1:5555");
    assert.equal(envB.AGENT_SHELL_EXECUTOR_TOKEN, "fresh-token");
  } finally {
    if (oldUrl === undefined) delete process.env.AGENT_SHELL_EXECUTOR_URL;
    else process.env.AGENT_SHELL_EXECUTOR_URL = oldUrl;
    if (oldToken === undefined) delete process.env.AGENT_SHELL_EXECUTOR_TOKEN;
    else process.env.AGENT_SHELL_EXECUTOR_TOKEN = oldToken;
  }
});
