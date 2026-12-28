import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon.js";
import { getAuditEvents } from "../lib/api.js";
import { errorMessage } from "../lib/errorMessage.js";
import type { AgentEvent } from "../lib/types.js";

const EVENT_LABELS: Record<string, string> = {
  "export.created": "导出备份",
  "memory.deleted": "删除记忆",
  "note.deleted": "删除笔记",
  "project.workspace_root_external": "项目使用工作区外路径",
  "workspace.root_external": "工作区使用外部路径",
  "permission_mode.run_override": "本次运行覆盖审批策略",
  "run.resumed": "继续运行",
};

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}

function shortId(value: unknown): string {
  const raw = text(value);
  return raw.length > 10 ? raw.slice(0, 8) + "…" : raw;
}

export function auditKind(event: AgentEvent): string {
  const inner = event.payload.type;
  return typeof inner === "string" && inner ? inner : event.type;
}

export function auditLabel(kind: string): string {
  return EVENT_LABELS[kind] ?? kind;
}

export function auditSummary(event: AgentEvent): string {
  const kind = auditKind(event);
  const payload = event.payload;
  switch (kind) {
    case "export.created":
      return (
        "导出数据备份：会话 " +
        text(payload.sessions) +
        " · 消息 " +
        text(payload.messages) +
        " · 任务 " +
        text(payload.tasks) +
        " · 记忆 " +
        text(payload.memories) +
        " · 笔记 " +
        text(payload.notes)
      );
    case "memory.deleted":
      return "删除记忆 " + text(payload.memoryId);
    case "note.deleted":
      return "删除笔记 " + text(payload.noteId);
    case "project.workspace_root_external":
      return (
        "项目「" + text(payload.name) + "」使用工作区外路径：" + text(payload.root)
      );
    case "workspace.root_external":
      return (
        "工作区「" + text(payload.name) + "」使用工作区外路径：" + text(payload.root)
      );
    case "permission_mode.run_override":
      return (
        "审批策略 " +
        text(payload.permissionMode) +
        (payload.sessionId ? " · 会话 " + shortId(payload.sessionId) : "")
      );
    case "run.resumed":
      return (
        "继续运行 · 会话 " +
        shortId(payload.sessionId) +
        (payload.mode ? " · 模式 " + text(payload.mode) : "") +
        (payload.permissionMode ? " · 审批策略 " + text(payload.permissionMode) : "")
      );
    default: {
      const value = JSON.stringify(payload);
      return value.length > 180 ? value.slice(0, 177) + "…" : value;
    }
  }
}

function auditTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

/**
 * 设置页「数据 → 安全审计」面板。只读消费已有 GET /api/audit；不触发新审计事件，
 * 不改鉴权、不提供写操作。事件按 seq 倒序显示，原始 payload 折叠保留。
 */
export function AuditLogPanel({ limit = 200 }: { limit?: number }) {
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getAuditEvents(limit)
      .then((data) => {
        if (cancelled) return;
        setEvents([...data.events].sort((left, right) => right.seq - left.seq));
        setTotal(data.total);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [limit, reloadToken]);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  return (
    <section
      className="pr-audit-page"
      data-testid="audit-page"
      aria-labelledby="pr-audit-title"
    >
      <header className="pr-audit-head">
        <div className="pr-audit-heading">
          <Icon name="shield" size={20} />
          <h1 id="pr-audit-title" ref={titleRef} tabIndex={-1}>
            安全审计
          </h1>
        </div>
        <button
          type="button"
          className="pr-audit-refresh"
          aria-label="刷新审计记录"
          disabled={loading}
          onClick={() => setReloadToken((value) => value + 1)}
        >
          <Icon name="refresh" size={15} />
          刷新
        </button>
      </header>
      <p className="pr-audit-intro">
        本机记录的敏感操作：导出备份、删除记忆或笔记、工作区外路径、审批策略覆盖与继续运行。只读展示，不会生成新的事件。
      </p>

      {error ? (
        <div className="pr-audit-state is-error" role="alert">
          <Icon name="alert" size={16} />
          <span>无法读取审计记录：{error}</span>
          <button
            type="button"
            className="pr-audit-retry"
            onClick={() => setReloadToken((value) => value + 1)}
          >
            重试
          </button>
        </div>
      ) : loading && events.length === 0 ? (
        <div className="pr-audit-state" role="status">
          正在读取审计记录…
        </div>
      ) : events.length === 0 ? (
        <div className="pr-audit-state" role="status" data-testid="audit-empty">
          <Icon name="shield" size={18} />
          <strong>还没有审计事件</strong>
          <span>
            当你导出备份、删除记忆或笔记、使用工作区外路径、覆盖审批策略或继续运行时，这里会出现对应记录。
          </span>
        </div>
      ) : (
        <>
          <p className="pr-audit-count" data-testid="audit-count">
            共 {total} 条审计事件，显示最近 {events.length} 条（最新在前）。
          </p>
          <ol className="pr-audit-list">
            {events.map((event) => {
              const kind = auditKind(event);
              return (
                <li className="pr-audit-item" key={event.seq} data-audit-kind={kind}>
                  <div className="pr-audit-item-head">
                    <span className="pr-audit-kind">{auditLabel(kind)}</span>
                    <time
                      className="pr-audit-time"
                      dateTime={new Date(event.createdAt).toISOString()}
                    >
                      {auditTime(event.createdAt)}
                    </time>
                  </div>
                  <p className="pr-audit-summary">{auditSummary(event)}</p>
                  <details className="pr-audit-raw">
                    <summary>原始数据 · #{event.seq}</summary>
                    <pre>{JSON.stringify(event.payload, null, 2)}</pre>
                  </details>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
