#!/usr/bin/env node
/**
 * 发布产物清单：校验 setup + portable 存在且非空，计算 SHA-256，写 SHA256SUMS.txt 与 RELEASE_NOTES.md。
 *
 * 发布 workflow 在 electron-builder 构建完成后调用；任一预期产物缺失 / 体积异常直接非零退出，
 * 不静默产出一个不完整的 Release。
 *
 * 用法：
 *   node desktop/scripts/release-manifest.mjs --version 0.1.0 --signed false \
 *     --commit <sha> --tag prism-agent-v0.1.0 --dist desktop/dist
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateReleaseTag } from "./check-release-tag.mjs";

export const MIN_ARTIFACT_BYTES = 1_000_000;

export function artifactNames(version) {
  return {
    setup: "PrismAgent-" + version + "-x64-setup.exe",
    portable: "PrismAgent-" + version + "-x64-portable.exe",
  };
}

export function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function formatBytes(bytes) {
  return String(bytes).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function buildNotes({ version, tag, commit, date, signed, artifacts }) {
  const rows = artifacts
    .map(
      (item) =>
        "| `" + item.name + "` | " + formatBytes(item.bytes) + " B | `" + item.sha256 + "` |",
    )
    .join("\n");
  const signatureLine = signed
    ? "已签名构建（构建环境已配置 CSC_LINK + CSC_KEY_PASSWORD）"
    : "**未签名构建**（未配置签名证书；Windows 首次运行可能显示 SmartScreen 提示，请先核对 SHA-256）";
  const unsignedNote = signed
    ? ""
    : "\n- 未签名构建：首次运行可能触发 Windows SmartScreen 提示；请先核对上方 SHA-256。";
  return (
    "# Prism Agent v" +
    version +
    "\n\n" +
    "- 发布标签：`" +
    tag +
    "`\n" +
    "- 构建提交：`" +
    commit +
    "`\n" +
    "- 构建时间：`" +
    date +
    "`\n" +
    "- 产物签名：" +
    signatureLine +
    "\n\n" +
    "## 安装包\n\n" +
    "| 文件 | 大小 | SHA-256 |\n" +
    "|---|---:|---|\n" +
    rows +
    "\n\n" +
    "校验和见 `SHA256SUMS.txt`（Git Bash 可用 `sha256sum -c SHA256SUMS.txt`；PowerShell 可用 `Get-FileHash`）。\n\n" +
    "## 说明\n\n" +
    "- 安装版（NSIS）与便携版（portable）均为 Windows x64 构建。\n" +
    "- 应用内「检查更新」只认 `prism-agent-v*` 发布标签；旧工坊 `v3.7.x` Release 与 Prism Agent 无关。\n" +
    unsignedNote +
    "\n"
  );
}

export function buildReleaseManifest({
  distDir,
  version,
  tag,
  commit = "",
  date = new Date().toISOString(),
  signed = false,
  minBytes = MIN_ARTIFACT_BYTES,
}) {
  if (!distDir) throw new Error("缺少 distDir");
  if (tag) {
    const check = validateReleaseTag(tag, version);
    if (!check.ok) throw new Error(check.error);
  }
  const names = artifactNames(version);
  const artifacts = [];
  for (const name of [names.setup, names.portable]) {
    const fullPath = path.join(distDir, name);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      throw new Error("发布产物缺失：" + fullPath);
    }
    const bytes = fs.statSync(fullPath).size;
    if (bytes < minBytes) {
      throw new Error("发布产物体积异常（" + fullPath + "）：" + bytes + " B < " + minBytes + " B");
    }
    artifacts.push({ name, path: fullPath, bytes, sha256: sha256File(fullPath) });
  }
  const checksumsText =
    artifacts.map((item) => item.sha256 + "  " + item.name).join("\n") + "\n";
  const checksumsPath = path.join(distDir, "SHA256SUMS.txt");
  const notesPath = path.join(distDir, "RELEASE_NOTES.md");
  const notes = buildNotes({
    version,
    tag: tag || "prism-agent-v" + version,
    commit: commit || "unknown",
    date,
    signed: Boolean(signed),
    artifacts,
  });
  fs.writeFileSync(checksumsPath, checksumsText, "utf8");
  fs.writeFileSync(notesPath, notes, "utf8");
  return {
    ok: true,
    version,
    tag: tag || "prism-agent-v" + version,
    signed: Boolean(signed),
    artifacts,
    checksumsPath,
    notesPath,
  };
}

function parseArgs(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = value;
      index += 1;
    }
  }
  return out;
}

function isMain() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const here = path.dirname(fileURLToPath(import.meta.url));
    const desktopRoot = path.resolve(here, "..");
    const pkg = JSON.parse(fs.readFileSync(path.join(desktopRoot, "package.json"), "utf8"));
    const version = typeof args.version === "string" ? args.version : pkg.version;
    const distDir = path.resolve(
      typeof args.dist === "string" ? args.dist : path.join(desktopRoot, "dist"),
    );
    const signed = args.signed === true || args.signed === "true";
    const minBytes =
      typeof args["min-bytes"] === "string" ? Number(args["min-bytes"]) : MIN_ARTIFACT_BYTES;
    const result = buildReleaseManifest({
      distDir,
      version,
      tag: typeof args.tag === "string" ? args.tag : "prism-agent-v" + version,
      commit: typeof args.commit === "string" ? args.commit : process.env.GITHUB_SHA || "",
      date: typeof args.date === "string" ? args.date : new Date().toISOString(),
      signed,
      minBytes: Number.isFinite(minBytes) ? minBytes : MIN_ARTIFACT_BYTES,
    });
    console.log(
      "[release-manifest] ✓ " +
        result.tag +
        " → " +
        result.artifacts.map((item) => item.name + " (" + item.bytes + " B)").join(", "),
    );
    console.log("[release-manifest] checksums: " + result.checksumsPath);
    console.log("[release-manifest] notes: " + result.notesPath);
  } catch (error) {
    console.error("[release-manifest] ✗ " + (error instanceof Error ? error.message : String(error)));
    process.exit(1);
  }
}
