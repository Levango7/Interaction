import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.js";
import { useUsageSummary } from "../lib/useUsageSummary.js";

const CACHE_METRICS = [
  "缓存命中率",
  "缓存写入",
  "缓存命中",
  "新增输入",
] as const;

const countFormat = new Intl.NumberFormat("zh-CN");

function formatCount(value: number): string {
  return countFormat.format(value);
}

/* 与 Composer.formatCost 逐字同口径：金额是 #38 的估算，不是第二套计价。 */
function formatAmount(amount: number, currency: string): string {
  const digits = amount === 0 ? 2 : amount < 0.01 ? 6 : amount < 1 ? 4 : 2;
  const text = amount.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "");
  return `${currency}${text}`;
}

function useNarrowLayout(): boolean {
  const [narrow, setNarrow] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 760px)").matches,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const query = window.matchMedia("(max-width: 760px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return narrow;
}

export function UsageView({ demo = false }: { demo?: boolean }) {
  const { summary, loading, error, reload } = useUsageSummary();
  const narrow = useNarrowLayout();
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const hasData = summary?.hasUsage === true;
  const cost = summary?.cost;

  return (
    <section
      className="content-view usage-page"
      data-testid="usage-page"
      data-layout={narrow ? "narrow" : "wide"}
    >
      <header className="view-head usage-header">
        <div className="usage-heading">
          <Icon name="gauge" size={20} />
          <h1
            ref={titleRef}
            className="usage-title"
            data-testid="usage-title"
            tabIndex={-1}
          >
            用量统计
          </h1>
        </div>
        <button
          type="button"
          className="usage-refresh"
          data-testid="usage-refresh"
          aria-label="刷新用量数据"
          onClick={reload}
        >
          <Icon name="refresh" size={16} />
          刷新
        </button>
      </header>

      {demo && (
        <div className="demo-banner usage-demo-banner" data-testid="usage-demo-banner">
          <span>演示内核不产生真实模型调用，因此没有真实用量</span>
        </div>
      )}

      {error && (
        <div className="error-banner usage-error" data-testid="usage-error" role="status">
          <span>无法连接内核，暂不显示用量</span>
          <button
            type="button"
            data-testid="usage-retry"
            aria-label="重新加载用量"
            onClick={reload}
          >
            重试
          </button>
        </div>
      )}

      {loading && !summary ? (
        <div className="view-loading usage-loading" data-testid="usage-loading">
          正在加载用量…
        </div>
      ) : hasData && summary ? (
        <>
          <div className="usage-hero">
            <div className="usage-hero-main">
              <div
                className="usage-total"
                data-testid="usage-total"
                aria-label={`约合计 ${summary.totalTokens} tokens，合计等于输入加输出`}
              >
                <span className="usage-total-label">≈ 合计</span>{" "}
                <strong>{formatCount(summary.totalTokens)}</strong>{" "}
                <span>tokens</span>
              </div>
              <p className="usage-footnote" data-testid="usage-total-footnote">
                合计 = 输入 + 输出
              </p>
            </div>
            <div
              className="usage-calls"
              data-testid="usage-calls"
              aria-label={`模型调用 ${summary.modelCalls} 次`}
            >
              模型调用 {summary.modelCalls} 次
            </div>
          </div>

          <dl className="usage-details">
            <div className="usage-detail-row">
              <dt>输入 token</dt>
              <dd data-testid="usage-input">{formatCount(summary.inputTokens)}</dd>
            </div>
            <div className="usage-detail-row">
              <dt>输出 token</dt>
              <dd data-testid="usage-output">{formatCount(summary.outputTokens)}</dd>
            </div>
          </dl>

          {cost && (
            <div className="usage-cost" data-testid="usage-cost-row">
              <strong aria-label={`估算金额 ${cost.total} ${cost.currency}，以供应商账单为准`}>
                ≈ {formatAmount(cost.total, cost.currency)}
              </strong>
              <span data-testid="usage-cost-note">估算，以供应商账单为准</span>
            </div>
          )}
        </>
      ) : !error && summary ? (
        <div className="view-empty usage-empty" data-testid="usage-empty">
          暂无真实用量，统计自本功能启用起累计
        </div>
      ) : null}

      <section
        className="usage-cache"
        data-testid="usage-cache-section"
        aria-labelledby="usage-cache-title"
      >
        <h2 id="usage-cache-title">缓存指标</h2>
        <dl className="usage-cache-list">
          {CACHE_METRICS.map((metric) => (
            <div
              key={metric}
              className="usage-cache-row"
              data-testid="usage-cache-row"
              aria-label={`${metric}：当前内核不提供`}
            >
              <dt>{metric}</dt>
              <dd>当前内核不提供</dd>
            </div>
          ))}
        </dl>
        <p className="usage-cache-explain">模型未回报这些字段，本页不估算。</p>
      </section>
    </section>
  );
}
