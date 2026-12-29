import type { ContextSummary } from "./types.js";

/** 暴露给 GET /api/sessions/:id/context 的摘要视图（只读、已去除空摘要）。 */
export interface ContextSummaryView {
  text: string;
  throughSeq: number;
  updatedAt: number;
}

export function contextSummaryView(
  summary: ContextSummary | undefined,
): ContextSummaryView | undefined {
  if (!summary) return undefined;
  const text = summary.summary.trim();
  if (!text) return undefined;
  return {
    text,
    throughSeq: summary.throughSeq,
    updatedAt: summary.updatedAt,
  };
}
