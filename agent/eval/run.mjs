#!/usr/bin/env node
/**
 * Prism Agent Kernel 评测集跑分入口。
 *
 *   node agent/eval/run.mjs                 # 跑两遍（默认），写 baseline/
 *   node agent/eval/run.mjs --repeat 1      # 只跑一遍
 *   node agent/eval/run.mjs --only read-    # 只跑 id 含该子串的题
 *   node agent/eval/run.mjs --no-write      # 只打印，不写 baseline/
 *   node agent/eval/run.mjs --list          # 只列题库，不跑
 *
 * 本文件是**纯 JS**（不需要 tsx）。它会把自己重新起在 tsx 下，
 * 因为 inproc 腿要直接 import `agent/server/src/*.ts`。
 *
 * 硬边界（CONTRACT §1.4）：本评测集**只新增 `agent/eval/**`**，
 * 不改内核源码、不改任何 package.json、不跑 npm install。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveTsxCli } from "./lib/paths.mjs";

if (process.env.PRISM_EVAL_TSX !== "1") {
  let tsx;
  try {
    tsx = resolveTsxCli();
  } catch (error) {
    process.stderr.write(String(error?.message ?? error) + "\n");
    process.exit(2);
  }
  const child = spawnSync(
    process.execPath,
    [tsx, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: "inherit", env: { ...process.env, PRISM_EVAL_TSX: "1" } },
  );
  process.exit(child.status ?? 1);
}

/* ------------------------------------------------------------------ *
 * 以下只在 tsx 下执行
 * ------------------------------------------------------------------ */

await import("./lib/no-egress.mjs");

const { loadCases, summarizeLibrary } = await import("./lib/cases.mjs");
const { evaluateExpect } = await import("./lib/assertions.mjs");
const { caseMetrics, summarize, metricCoverage, answerability } = await import(
  "./lib/metrics.mjs"
);
const { buildReport, renderMarkdown, suiteDigest } = await import("./lib/report.mjs");
const { verifyFindings, LIMITATIONS } = await import("./lib/findings.mjs");
const { emptyObservation } = await import("./lib/observe.mjs");
const { runInprocCase } = await import("./lib/inproc-harness.mjs");
const { KernelServer, runHttpCase } = await import("./lib/http-harness.mjs");
const { baselineDir, ensureDir, repoRoot, serverRoot } = await import("./lib/paths.mjs");

function parseArgs(argv) {
  const options = { repeat: 2, only: null, write: true, list: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--repeat") {
      options.repeat = Math.max(1, Number(argv[index + 1] ?? 2) || 2);
      index += 1;
    } else if (arg === "--only") {
      options.only = String(argv[index + 1] ?? "");
      index += 1;
    } else if (arg === "--no-write") {
      options.write = false;
    } else if (arg === "--list") {
      options.list = true;
    } else {
      throw new Error("未知参数：" + arg);
    }
  }
  return options;
}

function git(args) {
  const result = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
  return result.status === 0 ? String(result.stdout).trim() : null;
}

function log(line) {
  process.stdout.write(line + "\n");
}

async function executeCase(caseDef, server) {
  if (caseDef.status === "blocked") {
    return {
      id: caseDef.id,
      title: caseDef.title,
      category: caseDef.category,
      status: "blocked",
      source: caseDef.source,
      blockedReason: caseDef.blockedReason,
      passed: null,
      failures: [],
      checks: [],
      metrics: null,
      notes: [],
      observation: emptyObservation(null, null),
    };
  }

  let observation;
  try {
    observation =
      caseDef.harness === "http"
        ? await runHttpCase(caseDef, server)
        : await runInprocCase(caseDef);
  } catch (error) {
    return {
      id: caseDef.id,
      title: caseDef.title,
      category: caseDef.category,
      status: "runnable",
      harness: caseDef.harness,
      model: caseDef.model,
      source: caseDef.source,
      passed: false,
      failures: ["harness-error"],
      checks: [
        {
          key: "harness-error",
          ok: false,
          expected: "harness 正常返回 observation",
          actual: String(error?.stack ?? error?.message ?? error),
        },
      ],
      metrics: null,
      notes: [String(error?.message ?? error)],
      observation: emptyObservation(caseDef.harness, caseDef.model),
    };
  }

  const verdict = evaluateExpect(caseDef.expect, observation);
  /* 这道题是否**故意**让工具失败（判据里写了期望的错误码）。 */
  const intentionalFailure =
    Array.isArray(caseDef.expect?.toolErrorCodes) &&
    caseDef.expect.toolErrorCodes.length > 0;
  return {
    id: caseDef.id,
    title: caseDef.title,
    category: caseDef.category,
    status: "runnable",
    harness: caseDef.harness,
    model: caseDef.model,
    source: caseDef.source,
    intentionalFailure,
    passed: verdict.ok,
    failures: verdict.failures,
    checks: verdict.checks,
    metrics: caseMetrics(observation),
    notes: observation.notes ?? [],
    observation,
  };
}

async function runPass(cases, server, passIndex) {
  const results = [];
  for (const caseDef of cases) {
    const started = Date.now();
    const result = await executeCase(caseDef, server);
    const elapsed = Date.now() - started;
    results.push(result);
    if (result.status === "blocked") {
      log("  [blocked] " + result.id);
      continue;
    }
    log(
      "  [" +
        (result.passed ? "PASS" : "FAIL") +
        "] " +
        result.id +
        "  (" +
        String(elapsed) +
        "ms)" +
        (result.failures.length ? "  失败判据: " + result.failures.join(", ") : ""),
    );
    if (!result.passed) {
      for (const check of result.checks.filter((item) => !item.ok)) {
        log(
          "        ✗ " +
            check.key +
            "\n            期望: " +
            JSON.stringify(check.expected) +
            "\n            实际: " +
            JSON.stringify(check.actual),
        );
      }
    }
  }
  log("  —— 第 " + String(passIndex) + " 遍结束");
  return results;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const allCases = loadCases();
  const library = summarizeLibrary(allCases);
  const cases = options.only
    ? allCases.filter((entry) => entry.id.includes(options.only))
    : allCases;

  if (options.list) {
    for (const entry of cases) {
      log(
        (entry.status === "blocked" ? "blocked  " : "runnable ") +
          entry.category.padEnd(9) +
          entry.id,
      );
    }
    log("");
    log(
      "题库 " +
        String(library.total) +
        " 题：runnable " +
        String(library.runnable) +
        " / blocked " +
        String(library.blocked),
    );
    return 0;
  }

  log("Prism Agent Kernel 评测集");
  log("  commit " + (git(["rev-parse", "HEAD"]) ?? "?") + "  branch " + (git(["rev-parse", "--abbrev-ref", "HEAD"]) ?? "?"));
  log(
    "  题库 " +
      String(cases.length) +
      " 题（runnable " +
      String(cases.filter((c) => c.status === "runnable").length) +
      " / blocked " +
      String(cases.filter((c) => c.status === "blocked").length) +
      "）",
  );
  log("  重复 " + String(options.repeat) + " 遍以验证可重复性");
  log("");

  const needsHttp = cases.some(
    (entry) => entry.status === "runnable" && entry.harness === "http",
  );
  let server = null;
  if (needsHttp) {
    server = await new KernelServer().start();
    log("  内核子进程已起：port=" + String(server.port) + "（AGENT_PORT=0，FakeModel）");
  }

  const passes = [];
  const digests = [];
  let healthVersion = null;
  try {
    if (server) {
      const health = await fetch(server.base + "/api/health");
      const body = await health.json();
      healthVersion = body?.data?.version ?? null;
    }
    for (let pass = 1; pass <= options.repeat; pass += 1) {
      log("第 " + String(pass) + " 遍：");
      const results = await runPass(cases, server, pass);
      passes.push(results);
      digests.push(suiteDigest(results));
    }
  } finally {
    if (server) await server.stop();
  }

  const results = passes[passes.length - 1];
  const mismatches = [];
  for (const [id, digest] of Object.entries(digests[0].perCase)) {
    for (let index = 1; index < digests.length; index += 1) {
      if (digests[index].perCase[id] !== digest) {
        mismatches.push(id);
        break;
      }
    }
  }
  const determinism = {
    runs: passes.length,
    identical: mismatches.length === 0,
    digests: digests.map((item) => item.digest),
    mismatches,
    note: "指纹只覆盖确定性字段（判据结果/步数/工具序列/错误码/审批/事件计数/文件 sha256/HTTP 状态/出网尝试），不含任何耗时。",
  };

  const summary = summarize(results);
  const coverage = metricCoverage(summary);
  const { kept: findings, dropped: droppedFindings } = verifyFindings();
  if (droppedFindings.length) {
    log("");
    log("  注意：以下 finding 的现场核验未通过，已从报告中剔除：");
    for (const item of droppedFindings) log("    - " + item);
  }

  let kernelVersion;
  try {
    kernelVersion = JSON.parse(
      fs.readFileSync(path.join(serverRoot, "package.json"), "utf8"),
    ).version;
  } catch {
    kernelVersion = null;
  }

  const meta = {
    commit: git(["rev-parse", "HEAD"]) ?? "unknown",
    branch: git(["rev-parse", "--abbrev-ref", "HEAD"]) ?? "unknown",
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: os.platform() + " " + os.release(),
    kernelVersion,
    healthVersion,
    modelNote:
      "FakeModel（内核自带，零联网）+ ScriptedModel（agent/eval/lib/scripted-model.mjs，零联网）；未使用任何真实模型或 API Key",
    egressNote:
      "零出网：子进程预加载 no-egress.mjs 拦截全部非 loopback 出网（fetch / http / https / net 客户端路径）；" +
      "守卫射程由 contract-020 自证；跑分期间出网尝试 " +
      String(summary.egress.attempts) +
      " 次",
    dirtyTree: git(["status", "--short"]) ?? "",
  };

  const report = buildReport({
    meta,
    library,
    results,
    summary,
    coverage,
    answerability: answerability(),
    findings,
    limitations: LIMITATIONS,
    determinism,
  });

  log("");
  log("汇总：");
  log(
    "  通过 " +
      String(summary.cases.passed) +
      " / " +
      String(summary.cases.runnable) +
      "（blocked " +
      String(summary.cases.blocked) +
      " 未跑）",
  );
  log("  工具调用成功率（含故意失败题） " + String(summary.toolCalls.successRate));
  log("  工具调用成功率（正常路径） " + String(summary.toolCalls.happyPath.successRate));
  log("  审批拒绝率 " + String(summary.approvals.rejectRate));
  log("  平均步数/run " + String(summary.steps.avgStepsPerRun));
  log("  出网尝试 " + String(summary.egress.attempts));
  log("  可重复性 " + (determinism.identical ? "一致" : "不一致: " + mismatches.join(",")));
  if (server?.notes?.length) {
    for (const note of server.notes) log("  内核子进程：" + note);
  }

  if (options.write) {
    ensureDir(baselineDir);
    fs.writeFileSync(
      path.join(baselineDir, "report.json"),
      JSON.stringify(report, null, 2) + "\n",
      "utf8",
    );
    fs.writeFileSync(path.join(baselineDir, "report.md"), renderMarkdown(report), "utf8");
    fs.writeFileSync(
      path.join(baselineDir, "run-digests.json"),
      JSON.stringify(
        {
          schemaVersion: "prism-agent-eval-digests/1",
          commit: meta.commit,
          runs: determinism.runs,
          identical: determinism.identical,
          digests: determinism.digests,
          mismatches: determinism.mismatches,
          perCase: digests.map((item) => item.perCase),
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    log("");
    log("已写入：");
    log("  " + path.join(baselineDir, "report.json"));
    log("  " + path.join(baselineDir, "report.md"));
    log("  " + path.join(baselineDir, "run-digests.json"));
  }

  return summary.cases.failed === 0 && determinism.identical ? 0 : 1;
}

let exitCode;
try {
  exitCode = await main();
} catch (error) {
  process.stderr.write("评测集跑分失败：\n" + String(error?.stack ?? error) + "\n");
  exitCode = 2;
}
process.exit(exitCode);
