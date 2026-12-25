/**
 * 模型配置存储 —— API Key 只落主进程，用 Electron `safeStorage` 加密。
 *
 * 两条硬规则（沿用旧产品的凭据纪律，见 `electron/main.js` 的 `saveAiConfig`）：
 * ① **拿不到系统加密能力就不存**（fail-closed）：宁可不保存，也不能把 Key 写成明文文件。
 * ② 存盘前校验 Base URL 形态，**只允许 http/https**，避免把 Key 发到非 HTTP 端点。
 *
 * 存下来的东西（v2：多 profile）：
 * - `model-config.enc`：safeStorage 加密的 JSON `{ version: 2, activeId, profiles: [...] }`，
 *   每个 profile 含 { id, name, base, model, temperature, priceInput?, priceOutput?, currency? }；
 * - **API Key 每个 profile 单独存**：默认 profile 沿用 `model-key.enc`（兼容老版本与卸载脚本），
 *   其他 profile 为 `model-key-<id>.enc`，同样走 safeStorage。
 * 读到老的「单对象」config 时自动迁移为 `default` profile（内存迁移，下一次保存写回 v2）。
 * 两者都放在 `app.getPath("userData")` 下 —— 卸载保留该目录
 * （`deleteAppDataOnUninstall: false`）；`model-key*.enc` 由 NSIS 卸载脚本
 * （`desktop/scripts/nsis/installer.nsh`）单独删除，`model-config.enc` 不含 Key，随数据保留。
 */
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("node:crypto");
const { app, safeStorage } = require("electron");

const LEGACY_DEFAULT_ID = "default";
const MAX_PROFILES = 20;

function configDir() {
  return app.getPath("userData");
}

function configPath() {
  return path.join(configDir(), "model-config.enc");
}

function keyPathFor(id) {
  return id === LEGACY_DEFAULT_ID
    ? path.join(configDir(), "model-key.enc")
    : path.join(configDir(), "model-key-" + id + ".enc");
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

function newProfileId() {
  return "p-" + randomUUID().slice(0, 8);
}

function validProfileId(value) {
  return (
    value === LEGACY_DEFAULT_ID ||
    (typeof value === "string" && /^[a-z0-9-]{1,40}$/i.test(value))
  );
}

function normalizeProfileRecord(raw, index) {
  const record = raw && typeof raw === "object" ? raw : {};
  const id = validProfileId(record.id) ? record.id : newProfileId();
  const name =
    typeof record.name === "string" && record.name.trim()
      ? record.name.trim().slice(0, 40)
      : "模型 " + String(index + 1);
  const base = typeof record.base === "string" ? record.base.trim() : "";
  const model = typeof record.model === "string" ? record.model.trim() : "";
  const temperature =
    typeof record.temperature === "number" && Number.isFinite(record.temperature)
      ? record.temperature
      : 0.2;
  let pricing = null;
  try {
    pricing = normalizePricing({
      priceInput: record.priceInput,
      priceOutput: record.priceOutput,
      currency: record.currency,
    });
  } catch {
    pricing = null;
  }
  return {
    id,
    name,
    base,
    model,
    temperature,
    ...(pricing ? { ...pricing } : {}),
  };
}

/** 读取 v2 存储；老的单对象 config 自动迁移为 default profile（不立即写盘）。 */
function readStore() {
  const raw = readEncrypted(configPath());
  let parsed = {};
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  }
  if (parsed && typeof parsed === "object" && Array.isArray(parsed.profiles)) {
    const profiles = [];
    const seen = new Set();
    for (let index = 0; index < parsed.profiles.length; index += 1) {
      const candidate = parsed.profiles[index];
      if (!candidate || typeof candidate !== "object") continue;
      const normalized = normalizeProfileRecord(candidate, index);
      if (seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      profiles.push(normalized);
    }
    if (profiles.length > 0) {
      const activeId = profiles.some((profile) => profile.id === parsed.activeId)
        ? parsed.activeId
        : profiles[0].id;
      return { version: 2, activeId, profiles };
    }
  }
  const legacy = parsed && typeof parsed === "object" ? parsed : {};
  const defaultProfile = normalizeProfileRecord(
    {
      id: LEGACY_DEFAULT_ID,
      name: "默认模型",
      base: legacy.base,
      model: legacy.model,
      temperature: legacy.temperature,
      priceInput: legacy.priceInput,
      priceOutput: legacy.priceOutput,
      currency: legacy.currency,
    },
    0,
  );
  return { version: 2, activeId: LEGACY_DEFAULT_ID, profiles: [defaultProfile] };
}

function writeStore(store) {
  writeEncrypted(
    configPath(),
    JSON.stringify({
      version: 2,
      activeId: store.activeId,
      profiles: store.profiles,
    }),
  );
}

function profileWithKey(profile) {
  const key = readEncrypted(keyPathFor(profile.id)) || "";
  return {
    profileId: profile.id,
    profileName: profile.name,
    base: profile.base,
    model: profile.model,
    temperature: profile.temperature,
    hasKey: Boolean(key),
    key,
    ...(profile.priceInput !== undefined && profile.priceOutput !== undefined
      ? {
          priceInput: profile.priceInput,
          priceOutput: profile.priceOutput,
          currency: profile.currency ?? "¥",
        }
      : {}),
  };
}

function profileSummary(profile, activeId) {
  return {
    id: profile.id,
    name: profile.name,
    base: profile.base,
    model: profile.model,
    temperature: profile.temperature,
    hasKey: Boolean(readEncrypted(keyPathFor(profile.id))),
    active: profile.id === activeId,
    priceInput: profile.priceInput ?? null,
    priceOutput: profile.priceOutput ?? null,
    currency: profile.currency ?? "¥",
  };
}

/** 当前生效 profile（含 profiles 摘要）；保持旧字段 base/model/temperature/hasKey 兼容。 */
function loadModelConfig() {
  const store = readStore();
  const active =
    store.profiles.find((profile) => profile.id === store.activeId) ??
    store.profiles[0];
  const withKey = profileWithKey(active);
  return {
    ...withKey,
    activeId: store.activeId,
    profiles: store.profiles.map((profile) =>
      profileSummary(profile, store.activeId),
    ),
  };
}

/** 读取指定 profile（含 Key，仅供主进程使用；未知 id 返回 null）。 */
function getModelProfile(id) {
  const store = readStore();
  const profile = store.profiles.find((item) => item.id === id);
  return profile ? profileWithKey(profile) : null;
}

function applyKey(profileId, key) {
  if (key === null || key === "") {
    try {
      const file = keyPathFor(profileId);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      /* 删不掉不算致命：hasKey 会因此仍为 true，下次可再清 */
    }
  } else if (typeof key === "string" && key.trim()) {
    writeEncrypted(keyPathFor(profileId), key.trim());
  }
}

function applyFields(existing, input) {
  const next = { ...existing };
  if (typeof input.name === "string" && input.name.trim()) {
    next.name = input.name.trim().slice(0, 40);
  }
  if (typeof input.base === "string") next.base = input.base.trim();
  if (typeof input.model === "string") next.model = input.model.trim();
  if (typeof input.temperature === "number" && Number.isFinite(input.temperature)) {
    next.temperature = input.temperature;
  }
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
          : existing.priceInput ?? undefined,
      priceOutput:
        input.priceOutput !== undefined
          ? input.priceOutput
          : existing.priceOutput ?? undefined,
      currency:
        input.currency !== undefined ? input.currency : existing.currency ?? "¥",
    });
    if (pricing) Object.assign(next, pricing);
    else {
      delete next.priceInput;
      delete next.priceOutput;
      delete next.currency;
    }
  }
  return next;
}

/**
 * 新建或更新一个模型 profile（不改 activeId）。
 * @param {{ id?: string, name?: string, base?: string, model?: string,
 *   temperature?: number, key?: string | null, priceInput?: number|string,
 *   priceOutput?: number|string, currency?: string }} input
 *   id 省略 = 新建 profile；key 省略 = 保留原 Key；key === null 或 "" = 清除 Key。
 */
function saveModelProfile(input) {
  const payload = input && typeof input === "object" ? input : {};
  const store = readStore();
  let profile;
  if (typeof payload.id === "string" && payload.id) {
    const index = store.profiles.findIndex((item) => item.id === payload.id);
    if (index < 0) {
      const error = new Error("模型配置不存在");
      error.code = "profile_not_found";
      throw error;
    }
    profile = applyFields(store.profiles[index], payload);
    store.profiles[index] = profile;
  } else {
    if (store.profiles.length >= MAX_PROFILES) {
      const error = new Error("最多保存 " + String(MAX_PROFILES) + " 个模型配置");
      error.code = "too_many_profiles";
      throw error;
    }
    let id = newProfileId();
    while (store.profiles.some((item) => item.id === id)) id = newProfileId();
    profile = applyFields(
      {
        id,
        name: "模型 " + String(store.profiles.length + 1),
        base: "",
        model: "",
        temperature: 0.2,
      },
      payload,
    );
    store.profiles.push(profile);
  }
  writeStore(store);
  applyKey(profile.id, payload.key);
  return { ...loadModelConfig(), savedProfileId: profile.id };
}

/** 兼容旧调用：保存当前生效 profile。 */
function saveModelConfig(input) {
  const payload = input && typeof input === "object" ? input : {};
  const store = readStore();
  return saveModelProfile({
    ...payload,
    id: typeof payload.id === "string" && payload.id ? payload.id : store.activeId,
  });
}

function setActiveModelProfile(id) {
  const store = readStore();
  if (!store.profiles.some((profile) => profile.id === id)) {
    const error = new Error("模型配置不存在");
    error.code = "profile_not_found";
    throw error;
  }
  store.activeId = id;
  writeStore(store);
  return loadModelConfig();
}

function deleteModelProfile(id) {
  const store = readStore();
  if (store.profiles.length <= 1) {
    const error = new Error("至少保留一个模型配置");
    error.code = "cannot_delete_last";
    throw error;
  }
  const index = store.profiles.findIndex((profile) => profile.id === id);
  if (index < 0) {
    const error = new Error("模型配置不存在");
    error.code = "profile_not_found";
    throw error;
  }
  store.profiles.splice(index, 1);
  try {
    const file = keyPathFor(id);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    /* 删不掉不算致命：profile 已从列表移除，Key 文件成为孤儿 */
  }
  if (store.activeId === id) {
    store.activeId = store.profiles[0].id;
  }
  writeStore(store);
  return loadModelConfig();
}

module.exports = {
  loadModelConfig,
  saveModelConfig,
  getModelProfile,
  saveModelProfile,
  setActiveModelProfile,
  deleteModelProfile,
  isSafeBaseUrl,
  normalizePricing,
  MAX_PROFILES,
};
