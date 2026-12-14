#!/usr/bin/env node
/**
 * 草稿收益评测入口（PR-022 第三刀后续：草稿评测集验证收益）。
 *
 *   node agent/eval/draft-benefit.mjs
 *
 * 端到端跑「失败模式 → 草稿 → approve → 注入 → 行为改变」管线，
 * 输出结构化结论与报告。退出码：`0` = 全部断言通过；`1` = 有断言失败；
 * `2` = 跑分本身出错。
 *
 * 诚实边界：收益由脚本化代理模型（BenefitProxyModel）度量，
 * 证明的是管线连通与行为改变方向，**不是**真实模型收益。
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

const { runDraftBenefit } = await import("./lib/draft-benefit.mjs");
const { evalRoot, ensureDir } = await import("./lib/paths.mjs");

let result;
try {
  result = await runDraftBenefit();
} catch (error) {
  process.stderr.write(
    "草稿收益评测失败：" + String(error?.message ?? error) + "\n",
  );
  process.exit(1);
}

const summary = {
  generatedAt: new Date().toISOString(),
  failureMode: result.failureMode,
  draft: result.draft,
  approvedSkill: result.approvedSkill,
  baseline: result.baseline,
  skill: result.skill,
  benefit: result.benefit,
};

const outDir = ensureDir(evalRoot + "/baseline");
fs.writeFileSync(
  outDir + "/draft-benefit-report.json",
  JSON.stringify(summary, null, 2),
);

const lines = [
  "# 草稿收益评测报告（PR-022 第三刀后续）",
  "",
  "- 生成时间：" + summary.generatedAt,
  "- 失败模式：`" + result.failureMode.toolName + "` × `" + result.failureMode.errorCode + "`（count=" + String(result.failureMode.count) + "）",
  "- 草稿：`" + result.draft.name + "`（status=" + result.draft.status + "）",
  "- approved 技能：`" + result.approvedSkill.name + "`",
  "",
  "| 臂 | 注入 | 工具调用 | 成功 | 失败 | 成功率 |",
  "|---|---|---|---|---|---|",
  "| 基线（无技能） | " + String(result.baseline.injected) +
    " | " + String(result.baseline.stats.toolCalls) +
    " | " + String(result.baseline.stats.toolSucceeded) +
    " | " + String(result.baseline.stats.toolFailed) +
    " | " + String(result.baseline.stats.toolSuccessRate) + " |",
  "| 技能（approved） | " + String(result.skill.injected) +
    " | " + String(result.skill.stats.toolCalls) +
    " | " + String(result.skill.stats.toolSucceeded) +
    " | " + String(result.skill.stats.toolFailed) +
    " | " + String(result.skill.stats.toolSuccessRate) + " |",
  "",
  "- 成功率增量（收益代理）：`" + String(result.benefit.toolSuccessRateDelta) + "`",
  "",
  "诚实边界：收益由脚本化代理模型（BenefitProxyModel）度量，证明的是",
  "「失败模式 → 草稿 → approve → 注入 → 行为改变」管线端到端连通且行为",
  "改变方向与技能意图一致，**不是**真实模型收益；真实收益度量需真实模型腿。",
];
fs.writeFileSync(outDir + "/draft-benefit-report.md", lines.join("\n") + "\n");

process.stdout.write(
  "草稿收益评测：失败模式 count=" + String(result.failureMode.count) +
    "，草稿 `" + result.draft.name + "`，approved 技能 `" + result.approvedSkill.name + "`\n" +
    "基线成功率 " + String(result.baseline.stats.toolSuccessRate) +
    " → 技能臂成功率 " + String(result.skill.stats.toolSuccessRate) +
    "（增量 " + String(result.benefit.toolSuccessRateDelta) + "）\n" +
    "报告：" + outDir + "/draft-benefit-report.json / .md\n",
);
