/**
 * 模型配置存储 —— API Key 只落主进程，用 Electron `safeStorage` 加密。
 *
 * 两条硬规则（沿用旧产品的凭据纪律，见 `electron/main.js` 的 `saveAiConfig`）：
 * ① **拿不到系统加密能力就不存**（fail-closed）：宁可不保存，也不能把 Key 写成明文文件。
 * ② 存盘前校验 Base URL 形态，**只允许 http/https**，避免把 Key 发到非 HTTP 端点。
 *
 * 存下来的东西：
 * - `model-config.enc`：safeStorage 加密的 JSON，含 { base, model, temperature }；
 * - **API Key 单独存** `model-key.enc`，同样走 safeStorage。
 * 两者都放在 `app.getPath("userData")` 下 —— 卸载时随 userData 一起清掉，
 * 不在系统里留残留。
 */
const fs = require("fs");
const path = require("path");
const { app, safeStorage } = require("electron");

function configDir() {
  return app.getPath("userData");
}

function configPath() {
  return path.join(configDir(), "model-config.enc");
}

function keyPath() {
  return path.join(configDir(), "model-key.enc");
}

/** Base URL 只允许 http/https，且必须带 host。 */
function isSafeBaseUrl(base) {
  if (typeof base !== "string" || !base.trim()) return false;
  let parsed;
  try {
    parsed = new URL(base.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  return Boolean(parsed.hostname);
}

function readEncrypted(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file);
    if (!safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(raw);
  } catch {
    return null;
  }
}

function writeEncrypted(file, text) {
  if (!safeStorage.isEncryptionAvailable()) {
    const error = new Error(
      "系统密钥库不可用，无法安全保存 API Key（不会以明文落盘）",
    );
    error.code = "encryption_unavailable";
    throw error;
  }
  fs.writeFileSync(file, safeStorage.encryptString(text), { mode: 0o600 });
}

/** @returns {{ base: string, model: string, temperature: number, hasKey: boolean }} */
function loadModelConfig() {
  const raw = readEncrypted(configPath());
  let parsed = {};
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  }
  const key = readEncrypted(keyPath());
  return {
    base: typeof parsed.base === "string" ? parsed.base : "",
    model: typeof parsed.model === "string" ? parsed.model : "",
    temperature:
      typeof parsed.temperature === "number" ? parsed.temperature : 0.2,
    hasKey: Boolean(key),
    key: key || "",
  };
}

/**
 * 保存模型配置。
 * @param {{ base?: string, model?: string, temperature?: number, key?: string | null }} input
 *        key 省略 = 保留原 Key；key === null 或 "" = 清除 Key。
 * @returns {{ base: string, model: string, temperature: number, hasKey: boolean }}
 */
function saveModelConfig(input) {
  const current = loadModelConfig();
  const next = {
    base: typeof input.base === "string" ? input.base.trim() : current.base,
    model: typeof input.model === "string" ? input.model.trim() : current.model,
    temperature:
      typeof input.temperature === "number" ? input.temperature : current.temperature,
  };
  if (next.base && !isSafeBaseUrl(next.base)) {
    const error = new Error("Base URL 必须是 http/https 开头的完整地址");
    error.code = "invalid_base_url";
    throw error;
  }
  writeEncrypted(configPath(), JSON.stringify(next));

  const key = input.key;
  if (key === null || key === "") {
    try {
      if (fs.existsSync(keyPath())) fs.unlinkSync(keyPath());
    } catch {
      /* 删不掉不算致命：hasKey 会因此仍为 true，下次可再清 */
    }
  } else if (typeof key === "string" && key.trim()) {
    writeEncrypted(keyPath(), key.trim());
  }
  return loadModelConfig();
}

module.exports = { loadModelConfig, saveModelConfig, isSafeBaseUrl };
