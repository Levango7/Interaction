import type { SessionStatus } from "./types.js";

export function relativeTime(timestamp: number): string {
  const delta = Date.now() - timestamp;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (delta < minute) return "刚刚";
  if (delta < hour) return String(Math.floor(delta / minute)) + " 分钟前";
  if (delta < day) return String(Math.floor(delta / hour)) + " 小时前";
  if (delta < 7 * day) return String(Math.floor(delta / day)) + " 天前";
  return new Date(timestamp).toLocaleDateString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
  });
}

export function statusLabel(status: SessionStatus): string {
  if (status === "running") return "运行中";
  if (status === "waiting_approval") return "待审批";
  if (status === "failed") return "失败";
  if (status === "cancelled") return "已取消";
  return "空闲";
}

export function compactPath(value: string, max = 42): string {
  if (value.length <= max) return value;
  return "…" + value.slice(value.length - max + 1);
}

export function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function formatTokens(tokens: number): string {
  return tokens >= 1000 ? (tokens / 1000).toFixed(1) + "k" : String(tokens);
}

/**
 * 单次调用金额格式化，金额主单位（非分）。
 * - 0 原样显示 `${currency}0`，不伪装成「< 0.000001」；
 * - 大于 0 但小于最小可显示精度 1e-6：显示上界 `< ${currency}0.000001`，
 *   避免 toFixed(6) 四舍五入成 0 后谎报「没花钱」（原 ¥0 bug）；
 * - 其余按量级自适应精度（<0.01 六位 / <1 四位 / 否则两位），末尾去多余的 0。
 */
export function formatCost(amount: number, currency: string): string {
  if (amount === 0) return `${currency}0`;
  if (amount > 0 && amount < 1e-6) return `< ${currency}0.000001`;
  const digits = amount < 0.01 ? 6 : amount < 1 ? 4 : 2;
  const text = amount.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "");
  return `${currency}${text}`;
}
