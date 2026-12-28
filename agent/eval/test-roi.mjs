#!/usr/bin/env node
/**
 * real-bench 算力 ROI 指标单测（不需要网络 / 真实模型）。
 * 用法：node --test agent/eval/test-roi.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { renderRoiSection, summarizeRoi } from "./lib/roi.mjs";

const row = (overrides = {}) => ({
  success: true,
  durationMs: 1000,
  usage: { inputTokens: 100, outputTokens: 10 },
  ...overrides,
});

test("每成功成本 = 全臂 token 总量 ÷ 成功数（含失败运行的花费）", () => {
  const roi = summarizeRoi([
    row({ success: true, durationMs: 1000, usage: { inputTokens: 1000, outputTokens: 100 } }),
    row({ success: true, durationMs: 3000, usage: { inputTokens: 2000, outputTokens: 200 } }),
    row({ success: false, durationMs: 6000, usage: { inputTokens: 500, outputTokens: 50 } }),
  ]);
  assert.equal(roi.runs, 3);
  assert.equal(roi.success, 2);
  assert.equal(roi.tokensTotal, 1100 + 2200 + 550);
  // 失败那 550 token 进分子、不进分母：3850 / 2 = 1925
  assert.equal(roi.tokensPerSuccess, 1925);
  assert.equal(roi.durationTotalMs, 10000);
  assert.equal(roi.durationPerSuccessMs, 5000);
  assert.equal(roi.failedTokensShare, Number((550 / 3850).toFixed(4)));
  assert.equal(roi.failedDurationShare, 0.6);
});

test("失败的花费摊到成功头上：多失败一次不会显得更便宜", () => {
  const once = summarizeRoi([row({ success: true, usage: { inputTokens: 100, outputTokens: 0 } })]);
  const withFail = summarizeRoi([
    row({ success: true, usage: { inputTokens: 100, outputTokens: 0 } }),
    row({ success: false, usage: { inputTokens: 100, outputTokens: 0 } }),
  ]);
  assert.equal(once.tokensPerSuccess, 100);
  assert.equal(withFail.tokensPerSuccess, 200);
  assert.ok(withFail.tokensPerSuccess > once.tokensPerSuccess);
});

test("无 usage 的行按 0 token 计；全部无 usage 时 token 指标为 null", () => {
  const partial = summarizeRoi([
    row({ usage: { inputTokens: 100, outputTokens: 0 } }),
    row({ success: false, usage: null }),
  ]);
  assert.equal(partial.tokensTotal, 100);
  assert.equal(partial.tokensPerSuccess, 100);

  const none = summarizeRoi([row({ usage: null }), row({ success: false, usage: null })]);
  assert.equal(none.tokensTotal, null);
  assert.equal(none.tokensPerSuccess, null);
  assert.equal(none.failedTokensShare, null);
  assert.equal(none.durationPerSuccessMs, 2000);
});

test("成功为 0 时 per-success 指标为 null（不除以零、不编造）", () => {
  const roi = summarizeRoi([row({ success: false }), row({ success: false })]);
  assert.equal(roi.success, 0);
  assert.equal(roi.tokensPerSuccess, null);
  assert.equal(roi.durationPerSuccessMs, null);
  assert.equal(roi.failedTokensShare, 1);
});

test("空输入与脏行安全处理", () => {
  const empty = summarizeRoi([]);
  assert.equal(empty.runs, 0);
  assert.equal(empty.tokensPerSuccess, null);
  const dirty = summarizeRoi([null, undefined, "x", row()]);
  assert.equal(dirty.runs, 1);
  assert.equal(dirty.success, 1);
  assert.equal(dirty.tokensPerSuccess, 110);
});

test("部分 usage 缺 input/output 字段时按 0 补，不产生 NaN", () => {
  const roi = summarizeRoi([
    row({ usage: { inputTokens: 100 } }),
    row({ usage: { outputTokens: 50 } }),
    row({ usage: {} }),
  ]);
  assert.equal(roi.tokensTotal, 150);
  assert.ok(Number.isFinite(roi.tokensPerSuccess));
});

test("renderRoiSection 输出表格：相对 baseline 倍率按每成功 token 计算", () => {
  const results = [
    {
      arm: { id: "baseline" },
      summary: { success: 2, runs: 2 },
      rows: [
        row({ usage: { inputTokens: 100, outputTokens: 0 } }),
        row({ usage: { inputTokens: 100, outputTokens: 0 } }),
      ],
    },
    {
      arm: { id: "compression" },
      summary: { success: 1, runs: 2 },
      rows: [
        row({ usage: { inputTokens: 100, outputTokens: 0 } }),
        row({ success: false, usage: { inputTokens: 100, outputTokens: 0 } }),
      ],
    },
  ];
  const lines = renderRoiSection(results);
  const text = lines.join("\n");
  assert.match(text, /## 算力 ROI（每成功成本）/);
  assert.match(text, /\| baseline \| 2\/2 \| 200 \| 100 \|/);
  // compression：总 200 / 成功 1 = 200 → 相对 baseline 2.00×；耗时 2000/1 = 2000
  assert.match(text, /\| compression \| 1\/2 \| 200 \| 200 \| 2000 \| 50% \| 2\.00× \|/);
});

test("renderRoiSection：无 baseline 臂或成功 0 时相对列输出 —（不抛错）", () => {
  const results = [
    { arm: { id: "compression" }, summary: { success: 0, runs: 1 }, rows: [row({ success: false })] },
  ];
  const text = renderRoiSection(results).join("\n");
  // success=0：总量照实（110 token），per-success 为 n/a，相对列为 —。
  assert.match(text, /\| compression \| 0\/1 \| 110 \| n\/a \| n\/a \|/);
  assert.match(text, /\| — \|/);
});

test("renderRoiSection 兼容脏输入（缺 rows / summary）", () => {
  const text = renderRoiSection([{ arm: { id: "baseline" } }]).join("\n");
  assert.match(text, /\| baseline \| 0\/0 \|/);
});
