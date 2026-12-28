#!/usr/bin/env node
/**
 * real-bench 失败分类单测（不需要网络 / 真实模型）。
 * 用法：node --test agent/eval/test-failure-class.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { FAILURE_CLASSES, classifyRow, countFailures } from "./lib/failure-class.mjs";

const passRow = {
  success: true,
  checkPassed: true,
  finalStatus: "idle",
  startError: null,
  runError: null,
  checkError: null,
};

test("七类分类互斥且全集覆盖", () => {
  assert.equal(new Set(FAILURE_CLASSES).size, FAILURE_CLASSES.length);
  assert.deepEqual([...FAILURE_CLASSES], [
    "pass",
    "start_error",
    "step_limit",
    "time_budget",
    "run_error",
    "check_error",
    "check_failed",
  ]);
});

test("成功行恒为 pass（即使带杂讯字段）", () => {
  assert.equal(classifyRow(passRow), "pass");
  assert.equal(classifyRow({ ...passRow, runError: "stale noise" }), "pass");
});

test("start_error 优先于 run 级错误（未进循环）", () => {
  assert.equal(
    classifyRow({ ...passRow, success: false, startError: "no model", runError: "step limit reached" }),
    "start_error",
  );
});

test("预算类失败按 runError 文案区分（大小写不敏感）", () => {
  assert.equal(
    classifyRow({ ...passRow, success: false, runError: "step limit reached" }),
    "step_limit",
  );
  assert.equal(
    classifyRow({ ...passRow, success: false, runError: "Step Limit Reached after 10 steps" }),
    "step_limit",
  );
  assert.equal(
    classifyRow({ ...passRow, success: false, runError: "run time budget exceeded" }),
    "time_budget",
  );
  assert.equal(
    classifyRow({ ...passRow, success: false, runError: "Run Time Budget Exceeded (120000ms)" }),
    "time_budget",
  );
});

test("非预算 run 失败 → run_error；判据抛错 → check_error；判据不通过 → check_failed", () => {
  assert.equal(
    classifyRow({ ...passRow, success: false, runError: "upstream 429" }),
    "run_error",
  );
  assert.equal(
    classifyRow({ ...passRow, success: false, checkError: "check threw" }),
    "check_error",
  );
  assert.equal(
    classifyRow({ ...passRow, success: false, finalStatus: "idle" }),
    "check_failed",
  );
});

test("判据抛错时 runError 不抢分类（check_error 需显式优先于 run_error？否——runError 优先）", () => {
  // run 已经失败（如预算饿死）时，判据抛错只是连带结果，分类归 run 侧。
  assert.equal(
    classifyRow({ ...passRow, success: false, runError: "step limit reached", checkError: "boom" }),
    "step_limit",
  );
  // run 正常结束、判据抛错 → check_error。
  assert.equal(
    classifyRow({ ...passRow, success: false, checkError: "boom" }),
    "check_error",
  );
});

test("异常输入不抛错（null / 非对象归 check_failed）", () => {
  assert.equal(classifyRow(null), "check_failed");
  assert.equal(classifyRow("row"), "check_failed");
  assert.equal(classifyRow(undefined), "check_failed");
});

test("countFailures 聚合并保留零计数类", () => {
  const counts = countFailures([
    passRow,
    { ...passRow, success: false, runError: "step limit reached" },
    { ...passRow, success: false, runError: "run time budget exceeded" },
    { ...passRow, success: false, runError: "step limit reached" },
    { ...passRow, success: false },
  ]);
  assert.equal(counts.pass, 1);
  assert.equal(counts.step_limit, 2);
  assert.equal(counts.time_budget, 1);
  assert.equal(counts.check_failed, 1);
  assert.equal(counts.start_error, 0);
  assert.equal(counts.run_error, 0);
  assert.equal(counts.check_error, 0);
  assert.equal(Object.keys(counts).length, FAILURE_CLASSES.length);
});

test("12-20 基线 compression 组 4 题失败逐题复放：全部为预算类（非模型能力失败）", () => {
  // 这些是真实基线报告里的失败形态（runError 原文），钉死分类器对它们的判定。
  assert.equal(
    classifyRow({ success: false, checkPassed: true, finalStatus: "failed", runError: "step limit reached" }),
    "step_limit",
  );
  assert.equal(
    classifyRow({ success: false, checkPassed: true, finalStatus: "failed", runError: "run time budget exceeded" }),
    "time_budget",
  );
});
