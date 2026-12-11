import { useCallback, useEffect, useState } from "react";
import { getUsageSummary } from "./api.js";
import type { UsageSummary } from "./types.js";

export interface UseUsageSummaryResult {
  summary: UsageSummary | null;
  loading: boolean;
  error: Error | null;
  reload: () => void;
}

/**
 * 独立用量页的唯一数据源。
 *
 * 不接 useAgent：用量跨会话聚合，与当前 activeSession 无关；接全局状态会重新引入
 * 「切会话清零」的第二套口径。切页/卸载时 AbortController 取消在途请求，
 * 失败只写 error，绝不回调假 0。
 */
export function useUsageSummary(): UseUsageSummaryResult {
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [requestId, setRequestId] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);
    getUsageSummary(controller.signal)
      .then((result) => {
        if (!active) return;
        setSummary(result.summary);
      })
      .catch((cause: unknown) => {
        if (!active || controller.signal.aborted) return;
        setError(cause instanceof Error ? cause : new Error(String(cause)));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [requestId]);

  const reload = useCallback(() => setRequestId((id) => id + 1), []);

  return { summary, loading, error, reload };
}
