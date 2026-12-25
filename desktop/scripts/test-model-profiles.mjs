// 桌面多模型 profile 存储单测 —— 不需要真 Electron，用 Module._load 垫片注入最小 electron mock。
// 用法：node --test desktop/scripts/test-model-profiles.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prism-model-profiles-"));

const electronMock = {
  app: {
    getPath: () => tmp,
    getVersion: () => "0.0.0-test",
    getLocale: () => "zh-CN",
    on: () => {},
    whenReady: () => Promise.resolve(),
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from("enc:" + text, "utf8"),
    decryptString: (buf) => String(buf.toString("utf8")).replace(/^enc:/, ""),
  },
  utilityProcess: { fork: () => ({ on: () => {}, once: () => {}, kill: () => {} }) },
  ipcMain: { handle: () => {} },
  contextBridge: { exposeInMainWorld: () => {} },
  ipcRenderer: { invoke: () => Promise.resolve() },
  BrowserWindow: class {},
  Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
  Tray: class { setContextMenu() {} on() {} destroy() {} },
  shell: { openExternal: () => Promise.resolve() },
  nativeImage: { createFromDataURL: () => ({}) },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "electron") return electronMock;
  return originalLoad.apply(this, arguments);
};

const require = createRequire(import.meta.url);
const {
  loadModelConfig,
  saveModelConfig,
  getModelProfile,
  saveModelProfile,
  setActiveModelProfile,
  deleteModelProfile,
} = require(path.join(desktopRoot, "lib", "model-config.js"));

function writeEncrypted(name, value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  fs.writeFileSync(
    path.join(tmp, name),
    Buffer.from("enc:" + text, "utf8"),
  );
}

function resetFiles() {
  for (const name of fs.readdirSync(tmp)) {
    fs.rmSync(path.join(tmp, name), { force: true });
  }
}

test("老的单对象配置自动迁移为 default profile（保留老 Key）", () => {
  resetFiles();
  writeEncrypted("model-config.enc", {
    base: "https://old.example.com/v1",
    model: "old-model",
    temperature: 0.3,
    priceInput: 1,
    priceOutput: 2,
    currency: "¥",
  });
  writeEncrypted("model-key.enc", "sk-legacy");

  const config = loadModelConfig();
  assert.equal(config.profileId, "default");
  assert.equal(config.profileName, "默认模型");
  assert.equal(config.base, "https://old.example.com/v1");
  assert.equal(config.model, "old-model");
  assert.equal(config.hasKey, true);
  assert.equal(config.key, "sk-legacy");
  assert.equal(config.priceInput, 1);
  assert.equal(config.activeId, "default");
  assert.equal(config.profiles.length, 1);
  assert.equal(config.profiles[0].id, "default");
  assert.equal(config.profiles[0].active, true);
  assert.equal(config.profiles[0].hasKey, true);
});

test("新建/更新 profile：Key 隔离，不改变 active；旧 saveModelConfig 仍更新当前生效 profile", () => {
  resetFiles();
  const created = saveModelProfile({
    name: "DeepSeek",
    base: "https://ds.example.com/v1",
    model: "deepseek-flash",
    key: "sk-ds",
    priceInput: "0.5",
    priceOutput: "1.5",
  });
  const newId = created.savedProfileId;
  assert.ok(newId && newId !== "default");
  assert.equal(created.activeId, "default", "新建 profile 不自动切换 active");
  assert.equal(created.profiles.length, 2);
  assert.equal(getModelProfile(newId).key, "sk-ds");
  assert.equal(getModelProfile(newId).priceInput, 0.5);
  assert.equal(fs.existsSync(path.join(tmp, "model-key-" + newId + ".enc")), true);

  // 更新该 profile 但不传 key：保留原 Key；改名/改模型生效
  const updated = saveModelProfile({
    id: newId,
    name: "DeepSeek 主力",
    base: "https://ds2.example.com/v1",
    model: "deepseek-pro",
  });
  assert.equal(updated.savedProfileId, newId);
  assert.equal(updated.activeId, "default");
  assert.equal(getModelProfile(newId).key, "sk-ds");
  assert.equal(getModelProfile(newId).base, "https://ds2.example.com/v1");
  assert.equal(
    updated.profiles.find((profile) => profile.id === newId)?.name,
    "DeepSeek 主力",
  );

  // 旧入口：saveModelConfig 更新当前生效 profile（default）
  const savedDefault = saveModelConfig({
    base: "https://default.example.com/v1",
    model: "default-model",
    key: "sk-default",
  });
  assert.equal(savedDefault.profileId, "default");
  assert.equal(savedDefault.base, "https://default.example.com/v1");
  assert.equal(savedDefault.hasKey, true);
  assert.equal(getModelProfile(newId).key, "sk-ds", "更新 default 不影响其他 profile 的 Key");

  // 清理该 profile 的 Key 只删自己的文件
  const cleared = saveModelProfile({ id: newId, key: null });
  assert.equal(getModelProfile(newId).key, "");
  assert.equal(
    cleared.profiles.find((profile) => profile.id === newId)?.hasKey,
    false,
  );
  assert.equal(getModelProfile("default").key, "sk-default");
});

test("切换 active、删除 profile（含删除当前）与至少保留一个", () => {
  resetFiles();
  saveModelConfig({ base: "https://a.example.com/v1", model: "a", key: "sk-a" });
  const created = saveModelProfile({
    name: "B",
    base: "https://b.example.com/v1",
    model: "b",
    key: "sk-b",
  });
  const bId = created.savedProfileId;

  const switched = setActiveModelProfile(bId);
  assert.equal(switched.activeId, bId);
  assert.equal(switched.profileId, bId);
  assert.equal(switched.base, "https://b.example.com/v1");
  assert.equal(switched.hasKey, true);
  assert.equal(switched.key, "sk-b");

  // 删除非当前 profile：active 不变
  const c = saveModelProfile({
    name: "C",
    base: "https://c.example.com/v1",
    model: "c",
    key: "sk-c",
  });
  const cId = c.savedProfileId;
  const afterDeleteC = deleteModelProfile(cId);
  assert.equal(afterDeleteC.activeId, bId);
  assert.equal(afterDeleteC.profiles.some((profile) => profile.id === cId), false);
  assert.equal(fs.existsSync(path.join(tmp, "model-key-" + cId + ".enc")), false);

  // 删除当前 profile：自动切到剩余的第一个
  const afterDeleteActive = deleteModelProfile(bId);
  assert.equal(afterDeleteActive.activeId, "default");
  assert.equal(afterDeleteActive.profileId, "default");
  assert.equal(afterDeleteActive.base, "https://a.example.com/v1");

  // 只剩一个时禁止删除
  assert.throws(
    () => deleteModelProfile("default"),
    (error) => error.code === "cannot_delete_last",
  );
  assert.throws(
    () => setActiveModelProfile("missing"),
    (error) => error.code === "profile_not_found",
  );
  assert.throws(
    () => saveModelProfile({ id: "missing", name: "x" }),
    (error) => error.code === "profile_not_found",
  );
});

test("校验与失败不落盘：非法 Base URL / 单价半配 / 非法类型", () => {
  resetFiles();
  saveModelConfig({ base: "https://ok.example.com/v1", model: "ok" });
  assert.throws(
    () => saveModelProfile({ name: "bad", base: "ftp://x.example/v1" }),
    (error) => error.code === "invalid_base_url",
  );
  assert.throws(
    () =>
      saveModelProfile({
        name: "bad",
        base: "https://x.example/v1",
        priceInput: "1",
      }),
    (error) => error.code === "invalid_pricing",
  );
  const config = loadModelConfig();
  assert.equal(config.profiles.length, 1, "失败的新建不应留下半截 profile");
  assert.equal(config.profiles[0].base, "https://ok.example.com/v1");
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});
