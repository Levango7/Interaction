#!/usr/bin/env node
/**
 * 汇总多份信创探针 JSON → 一张可粘进矩阵的 Markdown 表。
 *
 * 用法：
 *   node xinchuang-merge.mjs probe-*.json
 *   node xinchuang-merge.mjs --dir ./probes          # 目录下所有 *.json
 *   node xinchuang-merge.mjs --dir ./probes --csv     # 同时输出 CSV
 *
 * 输出的每一行对应 `docs/prism/XINCHUANG-MATRIX.md` §2.3 的一个矩阵格。
 *
 * **纪律**（与探针一致）：
 * ① 探针报 `unknown` 的项，这里输出 `?`（**测不了**），与 `✅`（**测过了且通过**）严格区分；
 * ② 探针报 `skipped` 的项输出 `-`（**没测**），不并入通过率；
 * ③ 任何一格缺失就空着，**不填推断值**。
 *
 * 通过率按「已测且通过」占「已测」的比例算，**分母里不含未测项**——否则一个只测了
 * 一半的机器会显示成 100%，那是最容易骗人的一种报表。
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const argv = process.argv.slice(2);
const wantCsv = argv.includes("--csv");
const dirIndex = argv.indexOf("--dir");
const files = [];

if (dirIndex >= 0) {
  const dir = argv[dirIndex + 1];
  if (!dir) {
    process.stderr.write("--dir 需要一个目录参数\n");
    process.exit(2);
  }
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith(".json")) files.push(path.join(dir, name));
  }
} else {
  for (const arg of argv) {
    if (arg.endsWith(".json")) files.push(arg);
  }
}

if (files.length === 0) {
  process.stderr.write("没有找到任何 probe JSON。用法：node xinchuang-merge.mjs probe-*.json\n");
  process.exit(2);
}

const columns = [
  "环境",
  "OS / 版本",
  "架构",
  "Node",
  "①node:sqlite",
  "②Node版本",
  "③OS",
  "④CPU",
  "⑤FS",
  "⑥危险开关",
  "⑦npm",
  "⑧TLS",
  "⑨Chromium",
  "⑩资源",
  "判定",
];

function ok(value) {
  return value && value.status === "ok";
}

/** 单项三态：✅ 通过 / ? 测不了 / - 没测 / ❌ 测了但不通过 */
function cell(status, passed, text) {
  if (status === "skipped") return { mark: "-", text };
  if (status !== "ok") return { mark: "?", text };
  return { mark: passed ? "✅" : "❌", text };
}

function rowFor(report) {
  const host = report.host ?? {};
  const distro = host.distro;
  const envName = distro
    ? `${distro.name ?? "?"} ${distro.version ?? "?"}`.trim()
    : `${host.platform ?? "?"} ${host.osRelease ?? ""}`.trim();

  const osCell = distro
    ? { mark: "✅", text: `${distro.name} ${distro.version}` }
    : { mark: "·", text: `${host.platform} ${host.osRelease ?? "?"}（非 Linux，无发行版文件）` };
  const cpuCell = host.cpuModel
    ? { mark: "✅", text: host.cpuModel }
    : { mark: "?", text: "未读出 CPU 型号" };

  const sqlite = report.nodeSqlite ?? {};
  const sqliteOk = ok(sqlite) && sqlite.value?.available && sqlite.value?.readWrite;
  const sqliteCell = cell(
    sqlite.status,
    sqliteOk,
    ok(sqlite) ? `journal=${sqlite.value?.journalMode}` : (sqlite.reason ?? "?"),
  );

  const nodeOk = ok(report.runtime) && /^v?(\d+)\./.exec(report.runtime.nodeVersion ?? "");
  const nodeVersion = report.runtime?.nodeVersion ?? "?";
  const nodeMeet = (() => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(nodeVersion);
    if (!m) return false;
    const [major, minor] = [Number(m[1]), Number(m[2])];
    return major >= 24 || (major === 22 && minor >= 13);
  })();
  const nodeCell = cell(
    report.runtime ? "ok" : "unknown",
    nodeMeet,
    nodeVersion + (nodeMeet ? "" : " ← 不满足 ≥22.13"),
  );

  const fsProbe = report.filesystem ?? {};
  const cs = fsProbe.caseSensitivity;
  // 文件系统语义只作**信息项**：大小写敏感与否取决于 OS，没有统一的「对/错」，
  // 标 ✅/❌ 只会制造假失败（例如 Windows 上「不敏感」本来就是预期行为）。
  const csCell = ok(cs)
    ? { mark: "·", text: cs.value?.caseInsensitive ? "大小写不敏感" : "大小写敏感" }
    : { mark: "?", text: cs?.reason ?? "?" };

  const sl = fsProbe.symlink;
  const slCell = ok(sl)
    ? { mark: "·", text: sl.value?.supported ? "符号链接可用" : "符号链接不可用" }
    : { mark: "?", text: sl?.reason ?? "?" };

  const sec = report.security ?? {};
  const secBad = sec.tlsVerificationDisabled === true;
  const secCell = cell(
    "ok",
    !secBad,
    secBad ? "⚠️ TLS 校验被关" : "TLS 校验开启 ✅",
  );

  const net = report.network ?? {};
  const npmProbe = net.npmRegistry;
  const npmCell = cell(
    net.skipped ? "skipped" : npmProbe?.status,
    ok(npmProbe) && Boolean(npmProbe.value?.registry),
    ok(npmProbe) ? String(npmProbe.value?.registry) : (npmProbe?.reason ?? "?"),
  );

  const tlsProbe = net.tls;
  const tlsCell = cell(
    net.skipped ? "skipped" : tlsProbe?.status,
    ok(tlsProbe) && tlsProbe.value?.httpsOk === true,
    ok(tlsProbe)
      ? tlsProbe.value?.httpsOk
        ? `可用 (${tlsProbe.value?.status})`
        : "握手失败"
      : (tlsProbe?.reason ?? "?"),
  );

  const browser = report.browser ?? {};
  // 同理：没有 Chromium 只影响**桌面壳**形态；在信创 Linux 上是预期结果。
  const browserCell = ok(browser)
    ? browser.value?.found
      ? { mark: "·", text: `${browser.value?.binary} ${browser.value?.version}` }
      : { mark: "·", text: "无 Chromium（信创 Linux 上属预期）" }
    : { mark: "?", text: browser.reason ?? "?" };

  const resource = `${host.cpus ?? "?"}C / ${host.totalMemMB ?? "?"}MB`;
  const resourceCell = { mark: "·", text: resource };

  // 判定：只看「硬项」——sqlite 可用、Node 合规、TLS 未被关。
  // Chromium 不计入：信创 Linux 上「没有 Chromium」是预期结果，不是缺陷。
  const hard = [
    { cell: sqliteCell, name: "node:sqlite" },
    { cell: nodeCell, name: "Node 版本" },
    { cell: secCell, name: "危险开关" },
  ];
  const failed = hard.filter((item) => item.cell.mark === "❌");
  const verdict = failed.length
    ? "❌ " + failed.map((item) => item.name).join("/")
    : hard.some((item) => item.cell.mark === "?")
      ? "⚠️ 有未测项"
      : "✅ 可行";

  return {
    envName,
    platform: host.platform ?? "?",
    arch: host.arch ?? "?",
    cpuModel: host.cpuModel ?? "?",
    osCell,
    cpuCell,
    nodeCell,
    sqliteCell,
    csCell,
    slCell,
    secCell,
    npmCell,
    tlsCell,
    browserCell,
    resourceCell,
    verdict,
  };
}

const rows = [];
for (const file of files) {
  try {
    // Windows 上用 PowerShell `Out-File -Encoding utf8` 导出的文件带 BOM，
    // JSON.parse 会直接报「Unexpected token '﻿'」——这里主动剥掉，别让回传方踩坑。
    const raw = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
    const parsed = JSON.parse(raw);
    rows.push({ file, ...rowFor(parsed) });
  } catch (error) {
    process.stderr.write("跳过无法解析的文件：" + file + "（" + error.message + "）\n");
  }
}

const md = [];
md.push("| " + columns.join(" | ") + " |");
md.push("|" + columns.map(() => "---").join("|") + "|");
for (const row of rows) {
  md.push(
    "| " +
      [
        row.envName.replace(/\|/g, "\\|"),
        row.platform,
        row.arch,
        row.nodeCell.text.replace(/\|/g, "\\|"),
        row.sqliteCell.mark + " " + row.sqliteCell.text,
        row.nodeCell.mark + " " + row.nodeCell.text,
        row.osCell.mark + " " + row.osCell.text,
        row.cpuCell.mark + " " + row.cpuCell.text,
        row.csCell.mark + " " + row.csCell.text + " / " + row.slCell.mark + " 符号链接",
        row.secCell.mark + " " + row.secCell.text,
        row.npmCell.mark + " " + row.npmCell.text,
        row.tlsCell.mark + " " + row.tlsCell.text,
        row.browserCell.mark + " " + row.browserCell.text,
        row.resourceCell.text,
        "**" + row.verdict + "**",
      ]
        .map((cell) => String(cell).replace(/\|/g, "\\|"))
        .join(" | ") +
      " |",
  );
}

// 通过率只按「已测项」算，未测与跳过都不进分母。
const measured = [];
for (const row of rows) {
  for (const item of [row.sqliteCell, row.nodeCell, row.csCell, row.secCell, row.npmCell, row.tlsCell]) {
    if (item.mark === "✅" || item.mark === "❌") measured.push(item);
  }
}
const passedCount = measured.filter((item) => item.mark === "✅").length;
const rate = measured.length
  ? Math.round((passedCount / measured.length) * 100)
  : null;

md.push("");
md.push(
  `> 已测项 ${passedCount}/${measured.length} 通过` +
    (rate === null ? "（**无已测项**）" : `（${rate}%）`) +
    `　·　未测项不计入分母（否则只测了一半的机器会显示 100%）。`,
);
md.push("");
md.push(
  "> 图例：✅ 测过且通过　❌ 测过但不通过　? **测不了**（探针报 unknown）　- 没测（skipped）　· 仅信息项",
);

process.stdout.write(md.join("\n") + "\n");

if (wantCsv) {
  const csv = [
    columns.join(","),
    ...rows.map((row) =>
      [
        row.envName,
        row.platform,
        row.arch,
        row.nodeCell.text,
        row.sqliteCell.mark + " " + row.sqliteCell.text,
        row.nodeCell.mark,
        row.osCell.mark + " " + row.osCell.text,
        row.cpuCell.mark + " " + row.cpuCell.text,
        row.csCell.mark + " " + row.csCell.text,
        row.secCell.mark + " " + row.secCell.text,
        row.npmCell.mark + " " + row.npmCell.text,
        row.tlsCell.mark + " " + row.tlsCell.text,
        row.browserCell.mark + " " + row.browserCell.text,
        row.resourceCell.text,
        row.verdict,
      ]
        .map((value) => '"' + String(value).replace(/"/g, '""') + '"')
        .join(","),
    ),
  ].join("\n");
  process.stdout.write("\n" + csv + "\n");
}
