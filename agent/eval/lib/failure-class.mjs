/**
 * real-bench 失败分类（纯函数，供报告与记分牌使用）。
 *
 * 分类语义（按优先级）：
 * - `pass`          —— 成功（判据通过且 run 正常结束）；
 * - `start_error`   —— startRun 就抛错（内核装配层，未进入循环）；
 * - `step_limit`    —— run 因「step limit reached」失败（步数预算饿死）；
 * - `time_budget`   —— run 因「run time budget exceeded」失败（时长预算饿死）；
 * - `run_error`     —— run 失败但不是预算类（模型端点/工具/内核其它错误）；
 * - `check_error`   —— 判据函数自身抛错（判据 bug，不是模型错）；
 * - `check_failed`  —— run 正常结束但判据不通过（真正的模型能力失败）。
 *
 * 预算类失败与 `check_passed` 的组合是记分牌的关键读数：
 * 12-20 基线里 compression 组 4 题失败全部是「文件已改对（checkPassed=true）但
 * run 超预算」——那是预算校准问题，不是模型能力问题；分类后两类失败不再混在
 * 同一个成功率里。
 */

export const FAILURE_CLASSES = [
  "pass",
  "start_error",
  "step_limit",
  "time_budget",
  "run_error",
  "check_error",
  "check_failed",
];

export function classifyRow(row) {
  if (!row || typeof row !== "object") return "check_failed";
  if (row.success) return "pass";
  if (row.startError) return "start_error";
  const runError = String(row.runError ?? "");
  if (/step limit/i.test(runError)) return "step_limit";
  if (/time budget|budget exceeded/i.test(runError)) return "time_budget";
  if (runError) return "run_error";
  if (row.checkError) return "check_error";
  return "check_failed";
}

export function countFailures(rows) {
  const counts = {};
  for (const cls of FAILURE_CLASSES) counts[cls] = 0;
  for (const row of rows ?? []) {
    if (!row || typeof row !== "object") continue;
    counts[classifyRow(row)] += 1;
  }
  return counts;
}
