import type { UsageCost } from "./types.js";

/**
 * 模型单价配置 —— BYOK 下由用户/宿主按自己账单填写，内核不内置任何价表。
 *
 * 为什么内置价表不行：模型名会被供应商退役/重命名（同一名字在不同端点可能是
 * 不同模型），价格还会按峰谷、缓存命中与否变动。写死一张表必然给出过期甚至
 * 错误的金额，正好踩中 DL-O27「读不到就返回 undefined，宁可没有也不给假数」。
 */
export interface ModelPricing {
  /** 每百万 input token 的价格，数字，单位由 currency 标注。 */
  inputPerMillion: number;
  /** 每百万 output token 的价格。 */
  outputPerMillion: number;
  /** 金额展示用的币种符号，例如 ¥ / $。 */
  currency: string;
}

function priceEnv(env: NodeJS.ProcessEnv, name: string): number | undefined {
  const raw = env[name];
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const value = Number(raw.trim());
  // 负数、NaN、Infinity 都不是有效单价；0 合法（免费额度）。
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * 只有 input 与 output 两个单价**都**配置了合法数字才返回配置。
 * 只配一半 ⇒ 返回 undefined，绝不用「另一个按 0 算」拼出假金额。
 */
export function readPricing(env: NodeJS.ProcessEnv = process.env): ModelPricing | undefined {
  const inputPerMillion = priceEnv(env, "AGENT_MODEL_PRICE_INPUT");
  const outputPerMillion = priceEnv(env, "AGENT_MODEL_PRICE_OUTPUT");
  if (inputPerMillion === undefined || outputPerMillion === undefined) return undefined;
  const currencyRaw = env.AGENT_MODEL_PRICE_CURRENCY;
  const currency =
    typeof currencyRaw === "string" && currencyRaw.trim()
      ? currencyRaw.trim().slice(0, 8)
      : "¥";
  return { inputPerMillion, outputPerMillion, currency };
}

/**
 * 用模型回报的**真实** token 数 × 用户配置的单价算估算金额。
 *
 * - 没配单价 ⇒ undefined（UI 只显示 token，不显示金额）。
 * - usage 里 input/output 都没报 ⇒ undefined（不拿 0 冒充真实用量）。
 * - 结果显式标 `estimated: true`，UI 必须注明「估算，以账单为准」。
 */
export function estimateCost(
  usage: { inputTokens?: number; outputTokens?: number } | undefined,
  pricing: ModelPricing | undefined,
): UsageCost | undefined {
  if (!pricing || !usage) return undefined;
  if (usage.inputTokens === undefined && usage.outputTokens === undefined) return undefined;
  const input = ((usage.inputTokens ?? 0) / 1_000_000) * pricing.inputPerMillion;
  const output = ((usage.outputTokens ?? 0) / 1_000_000) * pricing.outputPerMillion;
  if (!Number.isFinite(input) || !Number.isFinite(output)) return undefined;
  return {
    currency: pricing.currency,
    input,
    output,
    total: input + output,
    priceInputPerMillion: pricing.inputPerMillion,
    priceOutputPerMillion: pricing.outputPerMillion,
    estimated: true,
  };
}
