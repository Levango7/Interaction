import { useMemo, useState } from "react";
import { compactPath, relativeTime, statusLabel } from "../lib/format.js";
import type { ProjectWithWorkspaces, Session } from "../lib/types.js";
import { Icon } from "./Icon.js";

interface SessionHistoryViewProps {
  sessions: Session[];
  projects: ProjectWithWorkspaces[];
  activeId: string | null;
  onOpen: (id: string) => void;
  onArchive: (id: string, archived: boolean) => Promise<boolean>;
}

type HistoryFilter = "all" | "active" | "archived";

const FILTERS: Array<{ id: HistoryFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "active", label: "未归档" },
  { id: "archived", label: "已归档" },
];

function placeName(
  session: Session,
  projects: ProjectWithWorkspaces[],
): string {
  const project = projects.find((item) => item.id === session.projectId);
  const workspace = project?.workspaces.find(
    (item) => item.id === session.workspaceId,
  );
  if (project && workspace) return project.name + " · " + workspace.name;
  return compactPath(session.workspace);
}

/** 会话历史与归档：完整列表、按标题/工作区/项目搜索、归档与恢复。 */
export function SessionHistoryView({
  sessions,
  projects,
  activeId,
  onOpen,
  onArchive,
}: SessionHistoryViewProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);


  const archivedCount = sessions.filter((session) => session.archived).length;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...sessions]
      .filter((session) => {
        if (filter === "active" && session.archived) return false;
        if (filter === "archived" && !session.archived) return false;
        if (!q) return true;
        return (
          session.title.toLowerCase().includes(q) ||
          placeName(session, projects).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [sessions, projects, query, filter]);

  const toggleArchive = async (session: Session) => {
    if (busyId) return;
    setBusyId(session.id);
    try {
      await onArchive(session.id, !session.archived);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="content-view">
      <header className="view-head">
        <div>
          <span className="eyebrow">会话</span>
          <h1>会话历史</h1>
          <p>
            查看全部会话；归档只隐藏会话，不删除消息，随时可以取消归档后继续。
          </p>
        </div>
        <div className="view-stat">
          <strong>{sessions.length}</strong>
          <span>会话</span>
        </div>
      </header>

      <div className="history-toolbar">
        <label className="history-search">
          <Icon name="search" size={14} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="按标题、项目或工作区搜索会话"
            aria-label="搜索会话"
          />
        </label>
        <div className="history-tabs" role="group" aria-label="会话筛选">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={"history-tab" + (filter === item.id ? " is-active" : "")}
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
              {item.id === "archived" && archivedCount > 0 ? (
                <span className="history-tab-count">{archivedCount}</span>
              ) : null}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="history-empty">
          {query.trim()
            ? "没有匹配的会话。"
            : filter === "archived"
              ? "还没有归档会话。"
              : "还没有会话。"}
        </p>
      ) : (
        <div className="history-list" role="list" aria-label="会话历史">
          {visible.map((session) => {
            const busy = busyId === session.id;
            const running =
              session.status === "running" ||
              session.status === "waiting_approval";
            return (
              <div
                key={session.id}
                role="listitem"
                className={
                  "history-row" + (session.id === activeId ? " is-active" : "")
                }
              >
                <button
                  type="button"
                  className="history-main"
                  onClick={() => onOpen(session.id)}
                >
                  <span className="history-title">{session.title}</span>
                  <span className="history-meta">
                    <span className={"dot status-" + session.status} />
                    <span>{statusLabel(session.status)}</span>
                    <span>{placeName(session, projects)}</span>
                    <span>{relativeTime(session.updatedAt)}</span>
                    {session.scope === "cloud" ? <span>云端</span> : null}
                    {session.archived ? (
                      <span className="history-archived-badge">已归档</span>
                    ) : null}
                  </span>
                </button>
                <div className="history-actions">
                  <button
                    type="button"
                    className="history-action"
                    disabled={busy || (!session.archived && running)}
                    title={
                      !session.archived && running
                        ? "运行中的会话暂不能归档"
                        : undefined
                    }
                    aria-label={
                      (session.archived ? "取消归档会话 " : "归档会话 ") +
                      session.title
                    }
                    onClick={() => void toggleArchive(session)}
                  >
                    <Icon name={session.archived ? "refresh" : "clock"} size={13} />
                    <span>
                      {busy ? "处理中…" : session.archived ? "取消归档" : "归档"}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
