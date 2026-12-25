import { useEffect, useRef, useState } from "react";
import { relativeTime, statusLabel } from "../lib/format.js";
import type { Session } from "../lib/types.js";
import { Icon } from "./Icon.js";

interface SessionMenuProps {
  sessions: Session[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete?: (id: string) => void;
  /** 打开完整会话历史（含归档）视图。 */
  onHistory?: () => void;
}

/**
 * 会话切换器：侧栏不再放会话列表（项目/任务区保持干净），
 * 会话切换与新建收进聊天标题旁的小菜单。
 */
export function SessionMenu({
  sessions,
  activeId,
  onSelect,
  onNew,
  onDelete,
  onHistory,
}: SessionMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const recent = [...sessions]
    .filter((session) => !session.archived || session.id === activeId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 12);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="session-menu" ref={rootRef}>
      <button
        type="button"
        className="session-menu-trigger"
        aria-label="切换会话"
        aria-haspopup="menu"
        aria-expanded={open}
        title="切换会话"
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="chevron" size={12} className="session-menu-caret" />
      </button>
      {open && (
        <div className="session-menu-pop" role="menu" aria-label="会话列表">
          <button
            type="button"
            role="menuitem"
            className="session-menu-new"
            onClick={() => {
              setOpen(false);
              onNew();
            }}
          >
            <Icon name="plus" size={13} />
            <span>新建会话</span>
          </button>
          <div className="session-menu-sep" />
          {recent.map((session) => (
            <div
              key={session.id}
              className="session-menu-row"
              role="none"
            >
              <button
                type="button"
                role="menuitemradio"
                aria-checked={session.id === activeId}
                className={
                  "session-menu-item" +
                  (session.id === activeId ? " is-active" : "")
                }
                onClick={() => {
                  setOpen(false);
                  onSelect(session.id);
                }}
              >
                <span className={"dot status-" + session.status} />
                <span className="session-menu-copy">
                  <span className="session-menu-title">{session.title}</span>
                  <em>
                    {statusLabel(session.status)} · {relativeTime(session.updatedAt)}
                  </em>
                </span>
                {session.id === activeId && <Icon name="check" size={12} />}
              </button>
              {onDelete &&
                session.status !== "running" &&
                session.status !== "waiting_approval" && (
                  <button
                    type="button"
                    role="menuitem"
                    className="session-menu-delete"
                    aria-label={"删除会话 " + session.title}
                    title="删除会话"
                    onClick={() => onDelete(session.id)}
                  >
                    <Icon name="trash" size={12} />
                  </button>
                )}
            </div>
          ))}
          {recent.length === 0 && (
            <p className="session-menu-empty">还没有会话</p>
          )}
          {onHistory && (
            <>
              <div className="session-menu-sep" />
              <button
                type="button"
                role="menuitem"
                className="session-menu-new"
                onClick={() => {
                  setOpen(false);
                  onHistory();
                }}
              >
                <Icon name="layers" size={13} />
                <span>查看全部会话</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
