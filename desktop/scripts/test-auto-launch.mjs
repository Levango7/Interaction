#!/usr/bin/env node
/**
 * 开机自启 helper 单测（不需要 Electron）。
 *
 * 用法：node --test desktop/scripts/test-auto-launch.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  AUTO_LAUNCH_ARGS,
  readAutoLaunch,
  writeAutoLaunch,
} = require("../lib/auto-launch.js");

function makeApp({
  exe = "C:\\Apps\\Prism Agent\\Prism Agent.exe",
  settings = {},
  onSet,
} = {}) {
  const calls = [];
  let current = settings;
  return {
    calls,
    getPath(name) {
      assert.equal(name, "exe");
      return exe;
    },
    getName() {
      return "Prism Agent";
    },
    getLoginItemSettings(options) {
      calls.push({ kind: "get", options });
      return current;
    },
    setLoginItemSettings(next) {
      calls.push({ kind: "set", settings: next });
      if (onSet) current = onSet(next, current);
    },
  };
}

test("读取：当前 exe + --hidden 已启用时返回 true，只读不写", () => {
  const exe = "C:\\Apps\\Prism Agent\\Prism Agent.exe";
  const app = makeApp({
    exe,
    settings: {
      openAtLogin: true,
      launchItems: [
        { name: "Prism Agent", path: exe, args: ["--hidden"], enabled: true },
      ],
    },
  });
  assert.deepEqual(readAutoLaunch(app), { openAtLogin: true });
  assert.equal(app.calls.filter((c) => c.kind === "set").length, 0);
  assert.deepEqual(app.calls[0].options, { path: exe, args: AUTO_LAUNCH_ARGS });
});

test("读取：未注册时返回 false，不写注册表", () => {
  const app = makeApp({
    settings: { openAtLogin: false, launchItems: [] },
  });
  assert.deepEqual(readAutoLaunch(app), { openAtLogin: false });
  assert.equal(app.calls.filter((c) => c.kind === "set").length, 0);
});

test("自愈：旧路径（同应用名）会按当前 exe 重新注册并返回 true", () => {
  const oldPath = "C:\\Old\\Prism Agent\\Prism Agent.exe";
  const exe = "C:\\New\\Prism Agent\\Prism Agent.exe";
  const app = makeApp({
    exe,
    settings: {
      openAtLogin: false,
      launchItems: [
        { name: "Prism Agent", path: oldPath, args: ["--hidden"], enabled: true },
      ],
    },
    onSet(next, current) {
      return {
        ...current,
        openAtLogin: Boolean(next.openAtLogin),
        launchItems: next.openAtLogin
          ? [
              {
                name: "Prism Agent",
                path: next.path,
                args: next.args || [],
                enabled: true,
              },
            ]
          : [],
      };
    },
  });
  assert.deepEqual(readAutoLaunch(app), { openAtLogin: true });
  const sets = app.calls.filter((c) => c.kind === "set");
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0].settings, {
    openAtLogin: true,
    path: exe,
    args: ["--hidden"],
  });
});

test("自愈：同 exe 但旧参数（[]）修正为 --hidden", () => {
  const exe = "C:\\Apps\\Prism Agent\\Prism Agent.exe";
  const app = makeApp({
    exe,
    settings: {
      openAtLogin: false,
      launchItems: [
        { name: "com.prism.agent", path: exe, args: [], enabled: true },
      ],
    },
  });
  assert.deepEqual(readAutoLaunch(app), { openAtLogin: true });
  const sets = app.calls.filter((c) => c.kind === "set");
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0].settings.args, ["--hidden"]);
});

test("尊重系统禁用：enabled=false 的条目不会被自动抢回", () => {
  const exe = "C:\\Apps\\Prism Agent\\Prism Agent.exe";
  const app = makeApp({
    exe,
    settings: {
      openAtLogin: false,
      launchItems: [
        { name: "Prism Agent", path: exe, args: ["--hidden"], enabled: false },
      ],
    },
  });
  assert.deepEqual(readAutoLaunch(app), { openAtLogin: false });
  assert.equal(app.calls.filter((c) => c.kind === "set").length, 0);
});

test("写入：开启/关闭都固定按当前 exe + --hidden 注册，并回读真实结果", () => {
  const exe = "C:\\Apps\\Prism Agent\\Prism Agent.exe";
  let current = { openAtLogin: false, launchItems: [] };
  const app = makeApp({
    exe,
    onSet(next, state) {
      current = next.openAtLogin
        ? {
            openAtLogin: true,
            launchItems: [
              { name: "Prism Agent", path: next.path, args: next.args, enabled: true },
            ],
          }
        : { openAtLogin: false, launchItems: [] };
      return current;
    },
  });
  app.getLoginItemSettings = () => current;
  assert.deepEqual(writeAutoLaunch(app, true), { openAtLogin: true });
  const enabledCall = app.calls.find((c) => c.kind === "set");
  assert.deepEqual(enabledCall.settings, {
    openAtLogin: true,
    path: exe,
    args: ["--hidden"],
  });
  assert.deepEqual(writeAutoLaunch(app, false), { openAtLogin: false });
  const disabledCall = app.calls.filter((c) => c.kind === "set").at(-1);
  assert.deepEqual(disabledCall.settings, {
    openAtLogin: false,
    path: exe,
    args: ["--hidden"],
  });
});

test("路径比较兼容 Windows 盘符大小写与斜杠方向", () => {
  const app = makeApp({
    exe: "c:/apps/PRISM AGENT/prism agent.exe",
    settings: {
      openAtLogin: true,
      launchItems: [
        {
          name: "something-else",
          path: "C:\\Apps\\Prism Agent\\Prism Agent.exe",
          args: ["\"--hidden\""],
          enabled: true,
        },
      ],
    },
  });
  assert.deepEqual(readAutoLaunch(app), { openAtLogin: true });
  assert.equal(app.calls.filter((c) => c.kind === "set").length, 0);
});

test("非 Windows：没有 launchItems 时沿用 openAtLogin", () => {
  const app = makeApp({
    settings: { openAtLogin: true },
  });
  assert.deepEqual(readAutoLaunch(app), { openAtLogin: true });
});

test("portable：登录项注册用户双击的 portable exe，而不是临时解压 exe", () => {
  const tempExe = "C:\\Users\\winge\\AppData\\Local\\Temp\\2F3A\\Prism Agent.exe";
  const portableExe = "D:\\Tools\\PrismAgent-0.1.0-x64-portable.exe";
  let current = { openAtLogin: false, launchItems: [] };
  const app = makeApp({
    exe: tempExe,
    onSet(next) {
      current = next.openAtLogin
        ? {
            openAtLogin: true,
            launchItems: [
              {
                name: "com.prism.agent",
                path: next.path,
                args: next.args,
                enabled: true,
              },
            ],
          }
        : { openAtLogin: false, launchItems: [] };
      return current;
    },
  });
  app.getLoginItemSettings = () => current;
  const env = { PORTABLE_EXECUTABLE_FILE: portableExe };
  assert.deepEqual(writeAutoLaunch(app, true, env), { openAtLogin: true });
  const set = app.calls.find((c) => c.kind === "set");
  assert.deepEqual(set.settings, {
    openAtLogin: true,
    path: portableExe,
    args: ["--hidden"],
  });
  assert.deepEqual(readAutoLaunch(app, env), { openAtLogin: true });
  assert.equal(app.calls.filter((c) => c.kind === "set").length, 1);
});
