/**
 * real-bench 算力 ROI 指标（纯函数，供报告与记分牌使用）。
 *
 * 口径（「算力」的通用单位是 token；没有货币成本配置时 token 即算力消耗）：
 * - `tokensTotal`          —— 全臂所有运行消耗的 token 总量（input+output，**含失败运行**）；
 * - `tokensPerSuccess`     —— 每成功一题消耗的 token（tokensTotal ÷ 成功数；无成功时 null）；
 * - `durationPerSuccessMs` —— 每成功一题消耗的毫秒数（总耗时 ÷ 成功数）；
 * - `failedTokensShare`    —— 失败运行消耗的 token 占全部 token 的比例（0..1）；
 * - `failedDurationShare`  —— 失败运行耗时占全部耗时的比例（0..1）。
 *
 * 为什么把失败运行的消耗也算进分子：失败同样烧算力（重试、超步、超时都是钱）。
 * ROI 的分母是成功数 —— 失败的花费必须摊到成功头上，否则「多失败几次再成功」
 * 会被算得比一次成功更便宜。没有 token 数据（usage 缺失）的行按 0 计，
 * token 指标在完全无 usage 时返回 null，绝不编造数字。
 */

export function summarizeRoi(rows) {
  const list = Array.isArray(rows) ? rows : [];
  let tokensTotal = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  let failedTokens = 0;
  let durationTotalMs = 0;
  let failedDurationMs = 0;
  let success = 0;
  let tokenRows = 0;
  let runs = 0;

  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    runs += 1;
    const ok = Boolean(row.success);
    if (ok) success += 1;
    const duration = Number.isFinite(row.durationMs) ? row.durationMs : 0;
    durationTotalMs += duration;
    if (!ok) failedDurationMs += duration;
    const usage = row.usage;
    if (usage) {
      tokenRows += 1;
      const tin = Number.isFinite(usage.inputTokens) ? usage.inputTokens : 0;
      const tout = Number.isFinite(usage.outputTokens) ? usage.outputTokens : 0;
      tokensIn += tin;
      tokensOut += tout;
      tokensTotal += tin + tout;
      if (!ok) failedTokens += tin + tout;
    }
  }

  const hasTokens = tokenRows > 0;
  const hasDuration = runs > 0;
  return {
    tokensTotal: hasTokens ? tokensTotal : null,
    tokensIn: hasTokens ? tokensIn : null,
    tokensOut: hasTokens ? tokensOut : null,
    tokensPerSuccess:
      hasTokens && success > 0 ? Math.round(tokensTotal / success) : null,
    durationTotalMs: hasDuration ? durationTotalMs : null,
    durationPerSuccessMs:
      hasDuration && success > 0 ? Math.round(durationTotalMs / success) : null,
    failedTokensShare:
      hasTokens && tokensTotal > 0 ? Number((failedTokens / tokensTotal).toFixed(4)) : null,
    failedDurationShare:
      hasDuration && durationTotalMs > 0
        ? Number((failedDurationMs / durationTotalMs).toFixed(4))
        : null,
    success,
    runs,
  };
}

/**
 * 把各臂的 ROI 渲染成 markdown 段（报告用）。
 * 传入 real-bench 的 results 形状：`[{ arm: { id }, summary: { success, runs }, rows }]`。
 * 「相对 baseline」列 = 每成功 token ÷ baseline 的每成功 token（倍率，低者更省）。
 */
export function renderRoiSection(results) {
  const arms = (Array.isArray(results) ? results : []).map((item) => {
    const id = item?.arm?.id ?? "unknown";
    const roi = summarizeRoi(item?.rows ?? []);
    const summary = item?.summary ?? {};
    return {
      id,
      success: Number.isFinite(summary.success) ? summary.success : roi.success,
      runs: Number.isFinite(summary.runs) ? summary.runs : roi.runs,
      ...roi,
    };
  });
  const baselineArm = arms.find((a) => a.id === "baseline" && a.tokensPerSuccess != null);
  const lines = [
    "## 算力 ROI（每成功成本）",
    "",
    "投入口径：全臂所有运行（**含失败**）的 token 与耗时都计入分子；分母是成功题数。",
    "失败也烧算力，把失败花费摊到成功头上，避免「多失败几次再成功反而更便宜」的错觉。",
    "",
    "| 组 | 成功/总 | 总 tokens | 每成功 tokens | 每成功耗时 ms | 失败耗算力占比 | 相对 baseline |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const a of arms) {
    const relative =
      baselineArm && a.tokensPerSuccess != null && baselineArm.tokensPerSuccess > 0
        ? (a.tokensPerSuccess / baselineArm.tokensPerSuccess).toFixed(2) + "×"
        : "—";
    lines.push(
      `| ${a.id} | ${a.success}/${a.runs} | ` +
        `${a.tokensTotal == null ? "n/a" : a.tokensTotal} | ` +
        `${a.tokensPerSuccess == null ? "n/a" : a.tokensPerSuccess} | ` +
        `${a.durationPerSuccessMs == null ? "n/a" : a.durationPerSuccessMs} | ` +
        `${a.failedTokensShare == null ? "n/a" : Math.round(a.failedTokensShare * 100) + "%"} | ` +
        `${relative} |`,
    );
  }
  lines.push("");
  return lines;
}
