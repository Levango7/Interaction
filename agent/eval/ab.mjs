#!/usr/bin/env node
/**
 * A/B 评测入口（PR-022 第四刀：评测集验证收益的安全闸门）。
 *
 *   node agent/eval/ab.mjs --skill <skill.json> [--only read-] [--repeat 1]
 *
 * 对每道题跑两臂：基线（无技能） vs 注入技能，输出逐题增量与
 * 零回归结论。技能 JSON 可为单个技能对象或技能数组。
 *
 * 诚实边界：评测模型内容无关，本入口验证的是「注入到位 + 零回归」，
 * 不证明正向收益（需要真实模型腿，留待后续）。
 *
 * 硬边界（CONTRACT §1.4）：本文件只新增 agent/eval/**，不改内核源码。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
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

const { loadCases } = await import("./lib/cases.mjs");
const { runAB } = await import("./lib/ab.mjs");
const { evalRoot, ensureDir } = await import("./lib/paths.mjs");

function parseArgs(argv) {
  const options = { skill: null, only: null, repeat: 1, requireInjected: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--skill") {
      options.skill = String(argv[index + 1] ?? "");
      index += 1;
    } else if (arg === "--only") {
      options.only = String(argv[index + 1] ?? "");
      index += 1;
    } else if (arg === "--repeat") {
      options.repeat = Math.max(1, Number(argv[index + 1] ?? 1) || 1);
      index += 1;
    } else if (arg === "--require-injected") {
      options.requireInjected = true;
    } else {
      throw new Error("未知参数：" + arg);
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
if (!options.skill) {
  process.stderr.write(
    "用法：node agent/eval/ab.mjs --skill <skill.json> [--only <id>] [--repeat <n>] [--require-injected]\n",
  );
  process.exit(2);
}

const skillSpec = JSON.parse(
  fs.readFileSync(options.skill, "utf8"),
);
const skills = Array.isArray(skillSpec) ? skillSpec : [skillSpec];
for (const skill of skills) {
  if (!skill.name || !skill.description || !skill.prompt) {
    throw new Error("技能必须含 name / description / prompt：" + JSON.stringify(skill));
  }
}

const allCases = loadCases();
const cases = options.only
  ? allCases.filter((entry) => entry.id.includes(options.only))
  : allCases;

const results = [];
for (const caseDef of cases) {
  if (caseDef.status !== "runnable") continue;
  let result = null;
  for (let pass = 1; pass <= options.repeat; pass += 1) {
    const current = await runAB({ caseDef, skills });
    if (result && JSON.stringify(current.delta) !== JSON.stringify(result.delta)) {
      throw new Error("A/B 增量不稳定（确定性被破坏）：" + caseDef.id);
    }
    result = current;
  }
  results.push(result);
  process.stdout.write(
    (result.regression ? "✗ " : "✓ ") +
      caseDef.id +
      "  injected=" +
      String(result.injected) +
      "  delta=" +
      JSON.stringify(result.delta) +
      "\n",
  );
}

const regressions = results.filter((item) => item.regression);
const notInjected = results.filter(
  (item) => item.injected === false,
);
const unobservable = results.filter((item) => item.injected === null);

const summary = {
  generatedAt: new Date().toISOString(),
  skill: skills,
  cases: results.length,
  regressions: regressions.length,
  notInjected: notInjected.length,
  unobservableInjection: unobservable.length,
  results,
};

const outDir = ensureDir(evalRoot + "/ab");
fs.writeFileSync(
  outDir + "/report.json",
  JSON.stringify(summary, null, 2),
);

const lines = [
  "# A/B 评测报告（PR-022 第四刀）",
  "",
  "- 生成时间：" + summary.generatedAt,
  "- 技能：" + skills.map((skill) => skill.name).join(", "),
  "- 题数：" + String(results.length),
  "- 回归：" + String(regressions.length),
  "- 注入未到位：" + String(notInjected.length),
  "- 注入不可观测（fake 模型）：" + String(unobservable.length),
  "",
  "| 题 | 模型 | 注入 | 回归 | 步数Δ | 工具Δ | 成功率Δ | 判据 |",
  "|---|---|---|---|---|---|---|---|",
];
for (const item of results) {
  lines.push(
    "| " + item.id +
      " | " + item.model +
      " | " + String(item.injected) +
      " | " + (item.regression ? "**是**" : "否") +
      " | " + String(item.delta.steps) +
      " | " + String(item.delta.toolCalls) +
      " | " + String(item.delta.toolSuccessRate) +
      " | " + (item.withSkillPassed === item.baselinePassed ? "不变" : "翻转") +
      " |",
  );
}
fs.writeFileSync(outDir + "/report.md", lines.join("\n") + "\n");

process.stdout.write(
  "\nA/B 评测：题数 " + String(results.length) +
    "，回归 " + String(regressions.length) +
    "，注入未到位 " + String(notInjected.length) +
    "，注入不可观测 " + String(unobservable.length) +
    "\n报告：" + outDir + "/report.json / report.md\n",
);

/* 退出语义（与 run.mjs 对齐）：只有真实回归才失败。
 * 「注入未到位」是技能触发词与题目不匹配的预期结果（相关性过滤），
 * 只作信息汇报；需要强制全部命中时传 --require-injected。 */
if (
  regressions.length > 0 ||
  (options.requireInjected && notInjected.length > 0)
) {
  process.exitCode = 1;
}
