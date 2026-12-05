#!/usr/bin/env node
/**
 * 信创探针 —— 在目标环境上跑一次，产出一行可填进矩阵的实测数据。
 *
 * 用法：
 *   node xinchuang-probe.mjs            # 人读格式
 *   node xinchuang-probe.mjs --json     # 机读 JSON（矩阵汇总用）
 *   node xinchuang-probe.mjs --json > row.json
 *   PRISM_PROBE_URL=https://内网可达地址 node xinchuang-probe.mjs --json
 *
 * 环境变量：
 *   PRISM_PROBE_URL —— HTTPS 连通性探测的目标地址（默认公网 npm registry）。
 *                      内网环境请指向一个内网可达的 HTTPS 地址，否则第 ⑧ 项会假阴性。
 *                      若确实无法访问任何 HTTPS，用 --no-network 跳过 ⑦⑧ 两项
 *                      （**这两项会记为 skipped，不记为通过**）。
 *
 * 设计约束：
 * ① **零依赖** —— 目标环境可能没有 npm registry 可达，探针本身不能依赖任何包。
 * ② **只读** —— 除了在临时目录里建一个临时 SQLite 库（测完即删），不改任何系统状态。
 * ③ **失败要显式** —— 测不到的项写 `"unknown"` 并给出原因，**不许**用默认值冒充通过。
 *    「测不了」和「测过了」在矩阵里必须是两回事。
 *
 * 关键项说明：
 *  - `nodeSqlite`：本项目用 `node:sqlite`（Node 22.5+ 内置）。它是**内置模块**，
 *    意味着国产 CPU/OS 上**不需要编译原生扩展** —— 这是本技术路线在信创上的最大利好。
 *    但它是否在目标环境的 Node 构建里可用、是否受 glibc/musl 影响，**必须实测**。
 *  - `caseSensitive`：Windows/macOS 默认大小写不敏感，多数国产 Linux 敏感。
 *    工作区工具按路径定位文件，**大小写不敏感会把 `a.ts` 和 `A.ts` 当同一个**，
 *    这是真实的功能风险（Linux 上反而是对的，Windows 上会错）。
 *  - `registry` / `tls`：国产内网通常走 npm 镜像 + 私有 CA，模型端点也在内网，
 *    这两项决定「能不能装上、能不能连上」。
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const asJson = process.argv.includes("--json");
const skipNetwork = process.argv.includes("--no-network");

function probe(name, fn) {
  try {
    const value = fn();
    return { status: "ok", value };
  } catch (error) {
    return {
      status: "unknown",
      value: null,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

async function probeAsync(name, fn) {
  try {
    const value = await fn();
    return { status: "ok", value };
  } catch (error) {
    return {
      status: "unknown",
      value: null,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/** 读 /etc/os-release（国产 Linux 的发行版与版本号基本都在这）。 */
function readOsRelease() {
  if (!fs.existsSync("/etc/os-release")) return null;
  const raw = fs.readFileSync("/etc/os-release", "utf8");
  const out = {};
  for (const line of raw.split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (!match) continue;
    out[match[1]] = match[2].replace(/^"|"$/g, "");
  }
  return out;
}

function readCpuModel() {
  // ① Linux：/proc/cpuinfo 的 model name
  try {
    if (fs.existsSync("/proc/cpuinfo")) {
      const raw = fs.readFileSync("/proc/cpuinfo", "utf8");
      const match = /model name\s*:\s*(.+)/.exec(raw);
      if (match) return match[1].trim();
    }
  } catch {
    /* 读不到就退到下一档 */
  }
  // ② 跨平台兜底：os.cpus() 在 Windows/macOS 上带 model
  const first = os.cpus()[0];
  if (first && first.model) return first.model.trim();
  return null;
}

async function probeNodeSqlite() {
  let mod;
  try {
    mod = await import("node:sqlite");
  } catch (error) {
    // 「模块不存在」与「测不出来」是两回事，必须分开报：
    // 前者是结论（这台机器的 Node 不带 node:sqlite），后者是待办。
    const message = error instanceof Error ? error.message : String(error);
    const notFound =
      error?.code === "ERR_UNKNOWN_BUILTIN_MODULE" ||
      /Cannot find module|Cannot find built-in module/i.test(message);
    if (notFound) {
      return {
        available: false,
        reason:
          "node:sqlite 模块不存在（当前 Node " +
          process.version +
          " < 22.5）—— 这是一条结论，不是探测失败",
      };
    }
    throw error;
  }
  const DatabaseSync = mod.DatabaseSync;
  if (!DatabaseSync) throw new Error("node:sqlite 未导出 DatabaseSync");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prism-xc-"));
  const file = path.join(dir, "probe.db");
  let db;
  try {
    db = new DatabaseSync(file);
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
    db.prepare("INSERT INTO t (v) VALUES (?)").run("ok");
    const row = db.prepare("SELECT v FROM t WHERE id = 1").get();
    if (!row || row.v !== "ok") throw new Error("读写回读不一致");
    // WAL 是本项目的默认模式（events 表要靠它做 seq 单调递增）
    let wal = "unsupported";
    try {
      db.exec("PRAGMA journal_mode = WAL");
      const mode = db.prepare("PRAGMA journal_mode").get();
      wal = String(mode?.journal_mode ?? "unknown");
    } catch (error) {
      wal = "failed: " + (error instanceof Error ? error.message : String(error));
    }
    return {
      available: true,
      readWrite: true,
      journalMode: wal,
      version: typeof mod.DatabaseSync === "function" ? "DatabaseSync" : "unknown",
    };
  } finally {
    try {
      db?.close();
    } catch {
      /* 关闭失败不影响结论 */
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function probeCaseSensitivity() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prism-case-"));
  try {
    const lower = path.join(dir, "prismprobe.txt");
    fs.writeFileSync(lower, "x");
    const upper = path.join(dir, "PRISMPROBE.TXT");
    // 能读到同一个文件 ⇒ 大小写不敏感
    const caseInsensitive = fs.existsSync(upper);
    return {
      caseInsensitive,
      note: caseInsensitive
        ? "路径大小写不敏感 —— 同一目录下 PRISMPROBE.TXT 与 prismprobe.txt 视为同一文件"
        : "路径大小写敏感 —— 与 Linux 常规语义一致",
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function probeSymlink() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prism-link-"));
  try {
    const target = path.join(dir, "target.txt");
    const link = path.join(dir, "link.txt");
    fs.writeFileSync(target, "x");
    fs.symlinkSync(target, link);
    return { supported: true, resolved: fs.realpathSync(link) === fs.realpathSync(target) };
  } catch (error) {
    return {
      supported: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function probeNpmRegistry() {
  // ① 先看环境变量（最可靠，也覆盖内网镜像的典型设置方式）
  // ② Windows 上 npm 是 npm.cmd：Node 22+ 的安全修复禁止 spawnSync 直接执行 .cmd
  //    （否则 EINVAL），win32 必须带 shell 才能跑；参数是静态的，无注入面。
  const fromEnv = process.env.npm_config_registry ?? process.env.NPM_CONFIG_REGISTRY ?? null;
  if (fromEnv) return { registry: fromEnv, source: "env" };
  const binary = process.platform === "win32" ? "npm.cmd" : "npm";
  const raw = execFileSync(binary, ["config", "get", "registry"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    shell: process.platform === "win32",
  }).trim();
  return { registry: raw, source: "npm config" };
}

async function probeTls() {
  // 探测目标可用环境变量覆盖：内网环境通常访问不了公网 registry，
  // 但仍需要一次真实 HTTPS 握手来验证信任链 —— 让对方给一个内网可达的 HTTPS 地址即可。
  const target = process.env.PRISM_PROBE_URL || "https://registry.npmjs.org/-/ping";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(target, {
      signal: controller.signal,
    });
    return { httpsOk: true, status: response.status, target };
  } catch (error) {
    return {
      httpsOk: false,
      target,
      reason: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

function probeChromium() {
  const candidates = [
    "chromium",
    "chromium-browser",
    "google-chrome",
    "microsoft-edge",
  ];
  for (const candidate of candidates) {
    try {
      const version = execFileSync(candidate, ["--version"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      return { found: true, binary: candidate, version };
    } catch {
      /* 试下一个 */
    }
  }
  return {
    found: false,
    note: "未找到 Chromium 系浏览器；Electron 桌面形态与「Web 内嵌浏览器」形态都需要它",
  };
}

/**
 * 运行环境里的**危险开关**。
 *
 * 为什么单列：信创内网常见做法是「关掉 TLS 校验」或「塞自签 CA」来让内网端点跑通。
 * 但本项目把 **模型 API Key** 放在请求头里送出去 —— 一旦证书校验被关，
 * 这把 Key 对任何能做中间人的进程都是明文。这是**部署形态直接决定密钥安全**的典型例子，
 * 必须在矩阵里被看见，而不是等出事才发现。
 */
function probeSecurityEnv() {
  const rejectUnauthorized = process.env.NODE_TLS_REJECT_UNAUTHORIZED ?? null;
  const extraCa = process.env.NODE_EXTRA_CA_CERTS ?? null;
  const nodeOptions = process.env.NODE_OPTIONS ?? null;
  const findings = [];
  if (rejectUnauthorized === "0") {
    findings.push(
      "NODE_TLS_REJECT_UNAUTHORIZED=0 —— TLS 证书校验被全局关闭；模型 API Key 在链路上等同于明文",
    );
  }
  if (extraCa) {
    findings.push("NODE_EXTRA_CA_CERTS 已设置 —— 私有 CA 已挂载（需确认该 CA 的签发范围）");
  }
  if (nodeOptions) {
    findings.push("NODE_OPTIONS 已设置：" + nodeOptions);
  }
  return {
    nodeTlsRejectUnauthorized: rejectUnauthorized,
    nodeExtraCaCerts: extraCa ? extraCa : null,
    nodeOptions: nodeOptions ? nodeOptions : null,
    tlsVerificationDisabled: rejectUnauthorized === "0",
    findings,
  };
}

async function main() {
  const osRelease = readOsRelease();
  const report = {
    schema: "prism-xinchuang-probe/1",
    probedAt: new Date().toISOString(),
    host: {
      platform: process.platform,
      arch: process.arch,
      osType: os.type(),
      osRelease: os.release(),
      distro: osRelease
        ? {
            id: osRelease.ID ?? null,
            name: osRelease.NAME ?? osRelease.PRETTY_NAME ?? null,
            version: osRelease.VERSION_ID ?? null,
            prettyName: osRelease.PRETTY_NAME ?? null,
          }
        : null,
      cpuModel: readCpuModel(),
      totalMemMB: Math.round(os.totalmem() / 1024 / 1024),
      cpus: os.cpus().length,
    },
    runtime: {
      nodeVersion: process.version,
      nodeArch: process.arch,
      modulesAbi: process.versions.modules,
      v8: process.versions.v8,
      uv: process.versions.uv,
    },
    nodeSqlite: await probeAsync("node:sqlite", probeNodeSqlite),
    filesystem: {
      caseSensitivity: probe("case", probeCaseSensitivity),
      symlink: probe("symlink", probeSymlink),
      tmpdir: os.tmpdir(),
      homedir: os.homedir(),
    },
    network: skipNetwork
      ? { skipped: true, reason: "--no-network" }
      : {
          npmRegistry: probe("npm", probeNpmRegistry),
          tls: await probeAsync("tls", probeTls),
        },
    browser: probe("chromium", probeChromium),
    security: probeSecurityEnv(),
  };

  if (asJson) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return;
  }

  const lines = [];
  const push = (label, value) => lines.push(`  ${label.padEnd(22)} ${value}`);
  lines.push("══ 信创探针报告 ══════════════════════════════════════");
  push("schema", report.schema);
  push("探测时间", report.probedAt);
  lines.push("");
  lines.push("主机");
  push("平台 / 架构", `${report.host.platform} / ${report.host.arch}`);
  push("内核版本", `${report.host.osType} ${report.host.osRelease}`);
  push("发行版", report.host.distro ? `${report.host.distro.name} (${report.host.distro.version})` : "unknown");
  push("CPU", report.host.cpuModel ?? "unknown");
  push("内存 / 核数", `${report.host.totalMemMB} MB / ${report.host.cpus}`);
  lines.push("");
  lines.push("运行时");
  push("Node", `${report.runtime.nodeVersion} (${report.runtime.nodeArch}, modules ${report.runtime.modulesAbi})`);
  push("V8 / libuv", `${report.runtime.v8} / ${report.runtime.uv}`);
  lines.push("");
  lines.push("node:sqlite（本项目存储层）");
  if (report.nodeSqlite.status === "ok") {
    push("可用性", report.nodeSqlite.value.available ? "可用" : "不可用");
    push("读写回读", report.nodeSqlite.value.readWrite ? "通过" : "失败");
    push("journal_mode", String(report.nodeSqlite.value.journalMode));
  } else {
    push("状态", `**未知** — ${report.nodeSqlite.reason}`);
  }
  lines.push("");
  lines.push("文件系统");
  const cs = report.filesystem.caseSensitivity;
  push("大小写敏感", cs.status === "ok" ? (cs.value.caseInsensitive ? "否（不敏感）" : "是（敏感）") : `未知 — ${cs.reason}`);
  const sl = report.filesystem.symlink;
  push("符号链接", sl.status === "ok" ? (sl.value.supported ? "支持" : `不支持 — ${sl.value.reason}`) : `未知 — ${sl.reason}`);
  push("临时目录", report.filesystem.tmpdir);
  lines.push("");
  lines.push("网络");
  if (report.network.skipped) {
    push("状态", "已跳过（--no-network）");
  } else {
    const reg = report.network.npmRegistry;
    push("npm registry", reg.status === "ok" ? reg.value.registry : `未知 — ${reg.reason}`);
    const tls = report.network.tls;
    push("HTTPS 探测目标", tls.status === "ok" ? String(tls.value.target) : "—");
    push("HTTPS 信任链", tls.status === "ok" ? (tls.value.httpsOk ? `可用 (${tls.value.status})` : `失败 — ${tls.value.reason}`) : `未知 — ${tls.reason}`);
  }
  lines.push("");
  lines.push("浏览器（Electron / Web 内嵌形态的前置）");
  push("Chromium 系", report.browser.status === "ok" ? (report.browser.value.found ? `${report.browser.value.binary} ${report.browser.value.version}` : `未找到 — ${report.browser.value.note}`) : `未知 — ${report.browser.reason}`);
  lines.push("");
  lines.push("运行环境危险开关");
  push("TLS 校验关闭", report.security.tlsVerificationDisabled ? "**是**（NODE_TLS_REJECT_UNAUTHORIZED=0）" : "否");
  push("私有 CA", report.security.nodeExtraCaCerts ?? "未设置");
  push("NODE_OPTIONS", report.security.nodeOptions ?? "未设置");
  for (const finding of report.security.findings) {
    lines.push("  ! " + finding);
  }
  lines.push("");
  lines.push("══ 结束 ═══════════════════════════════════════════════");
  process.stdout.write(lines.join("\n") + "\n");
}

main().catch((error) => {
  process.stderr.write("probe failed: " + (error instanceof Error ? error.stack : String(error)) + "\n");
  process.exitCode = 1;
});
