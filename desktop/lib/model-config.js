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
 * 两者都放在 `app.getPath("userData")` 下 —— 卸载保留该目录
 * （`deleteAppDataOnUninstall: false`）；其中 `model-key.enc` 由 NSIS 卸载脚本
 * （`desktop/scripts/nsis/installer.nsh`）单独删除，`model-config.enc` 不含 Key，随数据保留。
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

/**
 * 单价字段归一化 —— 与内核 pricing.ts 同一口径：两档都合法才生效，半配一律不生效。
 * 返回 null 表示「未配置单价」（UI 只显示 token，不显示金额）。
 * 用户填的是「每百万 token 的价格」，负数/NaN/Infinity/非数字全拒；0 合法。
 */
function normalizePricing(input) {
  const toPrice = (value) => {
    if (value === undefined || value === null) return undefined;
    const raw = typeof value === "string" ? value.trim() : value;
    if (raw === "") return undefined;
    const number = Number(raw);
    return Number.isFinite(number) && number >= 0 ? number : NaN;
  };
  const inputPrice = toPrice(input.priceInput);
  const outputPrice = toPrice(input.priceOutput);
  const anyProvided =
    inputPrice !== undefined || outputPrice !== undefined;
  if (!anyProvided) return null;
  if (!Number.isFinite(inputPrice) || !Number.isFinite(outputPrice)) {
    const error = new Error("输入价与输出价要同时填写有效数字（每百万 token），否则不显示金额");
    error.code = "invalid_pricing";
    throw error;
  }
  const currencyRaw = input.currency;
  const currency =
    typeof currencyRaw === "string" && currencyRaw.trim()
      ? currencyRaw.trim().slice(0, 8)
      : "¥";
  return { priceInput: inputPrice, priceOutput: outputPrice, currency };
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

/** @returns {{ base: string, model: string, temperature: number, hasKey: boolean, priceInput?: number, priceOutput?: number, currency?: string }} */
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
  // 单价同样「两档都合法才算」。读取时宽容：手改配置/老版本只剩一档就当没配，
  // 绝不因为一个脏字段让整个 onboarding 打不开（保存时才会严格报错）。
  let pricing = null;
  try {
    pricing = normalizePricing({
      priceInput: parsed.priceInput,
      priceOutput: parsed.priceOutput,
      currency: parsed.currency,
    });
  } catch {
    pricing = null;
  }
  return {
    base: typeof parsed.base === "string" ? parsed.base : "",
    model: typeof parsed.model === "string" ? parsed.model : "",
    temperature:
      typeof parsed.temperature === "number" ? parsed.temperature : 0.2,
    hasKey: Boolean(key),
    key: key || "",
    ...(pricing ? { ...pricing } : {}),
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
  // 单价字段：未出现在 payload 里 ⇒ 保留原值；显式传空 ⇒ 清除。
  // 严格校验：半配或非法单价直接报错，不写盘（与内核不给假数同口径）。
  const pricingProvided =
    input.priceInput !== undefined ||
    input.priceOutput !== undefined ||
    input.currency !== undefined;
  if (pricingProvided) {
    const pricing = normalizePricing({
      priceInput:
        input.priceInput !== undefined
          ? input.priceInput
          : current.priceInput ?? undefined,
      priceOutput:
        input.priceOutput !== undefined
          ? input.priceOutput
          : current.priceOutput ?? undefined,
      currency: input.currency !== undefined ? input.currency : current.currency ?? "¥",
    });
    if (pricing) Object.assign(next, pricing);
    else {
      delete next.priceInput;
      delete next.priceOutput;
      delete next.currency;
    }
  } else if (current.priceInput !== undefined && current.priceOutput !== undefined) {
    // 只改 base/key 时保留已存单价
    next.priceInput = current.priceInput;
    next.priceOutput = current.priceOutput;
    next.currency = current.currency ?? "¥";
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

module.exports = { loadModelConfig, saveModelConfig, isSafeBaseUrl, normalizePricing };
