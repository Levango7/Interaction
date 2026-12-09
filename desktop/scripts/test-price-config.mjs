// 桌面单价字段单测 —— 不需要真 Electron，用 Module._load 垫片注入最小 electron mock。
// 用法：node desktop/scripts/test-price-config.mjs
import Module, { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, "..");
let failures = 0;
function check(label, condition) {
  if (condition) process.stdout.write("PASS " + label + "\n");
  else {
    failures += 1;
    process.stdout.write("FAIL " + label + "\n");
  }
}

// ---- electron mock：safeStorage 用可逆的 base64，app.getPath 指到临时目录 ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prism-price-"));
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
  Menu: { buildFromTemplate: () => ({}) , setApplicationMenu: () => {} },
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
const { normalizePricing, loadModelConfig, saveModelConfig } = require(
  path.join(desktopRoot, "lib", "model-config.js"),
);
const { KernelHost } = require(path.join(desktopRoot, "lib", "kernel-host.js"));

function checkThrows(label, fn, code) {
  try {
    fn();
    check(label, false);
  } catch (error) {
    check(label, error.code === code);
  }
}

// ---- ① 纯归一化：两档都合法才生效 ----
check(
  "两档都填 → 生效，币种缺省 ¥",
  (() => {
    const p = normalizePricing({ priceInput: "2", priceOutput: "8" });
    return p && p.priceInput === 2 && p.priceOutput === 8 && p.currency === "¥";
  })(),
);
check(
  "两档都空 → null（不显示金额）",
  normalizePricing({ priceInput: "", priceOutput: "" }) === null,
);
checkThrows(
  "只填输入价 → invalid_pricing",
  () => normalizePricing({ priceInput: "2", priceOutput: "" }),
  "invalid_pricing",
);
checkThrows(
  "只填输出价 → invalid_pricing",
  () => normalizePricing({ priceInput: "", priceOutput: "8" }),
  "invalid_pricing",
);
for (const bad of ["-1", "NaN", "Infinity", "abc"]) {
  checkThrows(
    `非法单价 ${bad} → invalid_pricing`,
    () => normalizePricing({ priceInput: bad, priceOutput: "8" }),
    "invalid_pricing",
  );
}
check(
  "单价 0 合法",
  (() => {
    const p = normalizePricing({ priceInput: "0", priceOutput: "0" });
    return p && p.priceInput === 0 && p.priceOutput === 0;
  })(),
);

// ---- ② 持久化：保存后能读回，半配被拒且不落盘 ----
const saved = saveModelConfig({
  base: "https://api.deepseek.com",
  model: "deepseek-chat",
  key: "sk-test-placeholder",
  priceInput: "2",
  priceOutput: "8",
  currency: "$",
});
check(
  "保存后 loadModelConfig 回读单价",
  saved.priceInput === 2 && saved.priceOutput === 8 && saved.currency === "$",
);
checkThrows(
  "半配置保存被拒",
  () => saveModelConfig({ priceInput: "2", priceOutput: "" }),
  "invalid_pricing",
);
check(
  "半配置被拒后磁盘仍是旧值（不落盘）",
  (() => {
    const cfg = loadModelConfig();
    return cfg.priceInput === 2 && cfg.priceOutput === 8;
  })(),
);
check(
  "只改 base 时保留已存单价",
  (() => {
    saveModelConfig({ base: "https://api.deepseek.com/v1" });
    const cfg = loadModelConfig();
    return cfg.priceInput === 2 && cfg.priceOutput === 8 && cfg.base.endsWith("/v1");
  })(),
);
check(
  "显式清空两档 → 单价消失",
  (() => {
    saveModelConfig({ priceInput: "", priceOutput: "" });
    const cfg = loadModelConfig();
    return cfg.priceInput === undefined && cfg.priceOutput === undefined;
  })(),
);

// ---- ③ buildEnv：两档齐全才注入，demo 模式彻底删掉 ----
function buildHost(model) {
  return new KernelHost({
    entry: "kernel.js",
    workspaceRoot: tmp,
    dbPath: path.join(tmp, "a.db"),
    model,
  });
}

check(
  "有 Key + 两档单价 → env 注入三个变量",
  (() => {
    const env = buildHost({
      key: "sk-test-placeholder",
      priceInput: 2,
      priceOutput: 8,
      currency: "¥",
    }).buildEnv();
    return (
      env.AGENT_MODEL_PRICE_INPUT === "2" &&
      env.AGENT_MODEL_PRICE_OUTPUT === "8" &&
      env.AGENT_MODEL_PRICE_CURRENCY === "¥"
    );
  })(),
);
check(
  "有 Key 但没配单价 → env 无价格变量",
  (() => {
    const env = buildHost({ key: "sk-test-placeholder" }).buildEnv();
    return (
      !("AGENT_MODEL_PRICE_INPUT" in env) &&
      !("AGENT_MODEL_PRICE_OUTPUT" in env) &&
      !("AGENT_MODEL_PRICE_CURRENCY" in env)
    );
  })(),
);
check(
  "半配单价 → env 无价格变量（不给假数）",
  (() => {
    const env = buildHost({ key: "sk-test-placeholder", priceInput: 2 }).buildEnv();
    return !("AGENT_MODEL_PRICE_INPUT" in env);
  })(),
);
check(
  "demo 模式（无 Key）→ 宿主继承的价格 env 也被删除",
  (() => {
    const before = process.env.AGENT_MODEL_PRICE_INPUT;
    process.env.AGENT_MODEL_PRICE_INPUT = "999";
    try {
      const env = buildHost({ priceInput: 2, priceOutput: 8 }).buildEnv();
      return (
        env.AGENT_MODEL_PROVIDER === "fake" &&
        !("AGENT_MODEL_PRICE_INPUT" in env) &&
        !("AGENT_MODEL_PRICE_OUTPUT" in env)
      );
    } finally {
      if (before === undefined) delete process.env.AGENT_MODEL_PRICE_INPUT;
      else process.env.AGENT_MODEL_PRICE_INPUT = before;
    }
  })(),
);

Module._load = originalLoad;
fs.rmSync(tmp, { recursive: true, force: true });
process.stdout.write(failures === 0 ? "ALL PASS\n" : `FAILURES=${failures}\n`);
process.exit(failures === 0 ? 0 : 1);
