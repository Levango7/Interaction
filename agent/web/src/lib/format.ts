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
