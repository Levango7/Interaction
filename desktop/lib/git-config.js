/**
 * 云端代码托管 token 的桌面端持久化 —— 只落主进程，走 Electron `safeStorage`。
 *
 * 与 `model-config.js` 同一套凭据纪律：
 * ① 拿不到系统加密能力就不存（fail-closed），绝不写明文；
 * ② 文件权限 0600，放 `app.getPath("userData")`；卸载保留该目录
 *    （`deleteAppDataOnUninstall: false`），本文件由卸载脚本单独删除
 *    （`desktop/scripts/nsis/installer.nsh`）；
 * ③ 渲染进程拿不到 token 明文：保存走 IPC，启动时由主进程回填给内核。
 */
const fs = require("fs");
const path = require("path");
const { app, safeStorage } = require("electron");

const PROVIDERS = ["github", "gitlab", "gitee"];

function tokensPath() {
  return path.join(app.getPath("userData"), "git-tokens.enc");
}

function readTokens() {
  try {
    if (!fs.existsSync(tokensPath())) return {};
    if (!safeStorage.isEncryptionAvailable()) return {};
    const raw = safeStorage.decryptString(fs.readFileSync(tokensPath()));
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const result = {};
    for (const provider of PROVIDERS) {
      if (typeof parsed[provider] === "string" && parsed[provider].trim()) {
        result[provider] = parsed[provider].trim();
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeTokens(tokens) {
  if (!safeStorage.isEncryptionAvailable()) {
    const error = new Error(
      "系统密钥库不可用，无法安全保存访问令牌（不会以明文落盘）",
    );
    error.code = "encryption_unavailable";
    throw error;
  }
  fs.writeFileSync(tokensPath(), safeStorage.encryptString(JSON.stringify(tokens)), {
    mode: 0o600,
  });
}

function saveGitToken(provider, token) {
  if (!PROVIDERS.includes(provider)) throw new Error("unknown provider");
  const value = typeof token === "string" ? token.trim() : "";
  if (!value) throw new Error("token is empty");
  const tokens = readTokens();
  tokens[provider] = value;
  writeTokens(tokens);
}

function clearGitToken(provider) {
  if (!PROVIDERS.includes(provider)) throw new Error("unknown provider");
  const tokens = readTokens();
  delete tokens[provider];
  if (Object.keys(tokens).length === 0) {
    try {
      if (fs.existsSync(tokensPath())) fs.unlinkSync(tokensPath());
    } catch {
      /* 删不掉不算致命：下次保存会覆盖 */
    }
    return;
  }
  writeTokens(tokens);
}

function loadGitTokens() {
  return readTokens();
}

module.exports = { loadGitTokens, saveGitToken, clearGitToken, PROVIDERS };
