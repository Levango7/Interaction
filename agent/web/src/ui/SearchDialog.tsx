import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/Icon.js";
import { relativeTime } from "../lib/format.js";
import type { ProjectWithWorkspaces, Session, Task } from "../lib/types.js";
import { useFocusTrap } from "../lib/useFocusTrap.js";

interface SearchDialogProps {
  open: boolean;
  sessions: Session[];
  tasks: Task[];
  projects: ProjectWithWorkspaces[];
  onClose: () => void;
  onOpenSession: (id: string) => void;
  onOpenTasks: () => void;
  onOpenProjects: () => void;
  onOpenHistory: () => void;
  onNewConversation: () => void;
  onOpenSettings: () => void;
}

export function SearchDialog({
  open,
  sessions,
  tasks,
  projects,
  onClose,
  onOpenSession,
  onOpenTasks,
  onOpenProjects,
  onOpenHistory,
  onNewConversation,
  onOpenSettings,
}: SearchDialogProps) {
  const [query, setQuery] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useFocusTrap(dialogRef, open);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const q = query.trim().toLowerCase();
  const matchedSessions = useMemo(
    () =>
      [...sessions]
        .filter((session) => !session.archived)
        .filter((session) => !q || session.title.toLowerCase().includes(q))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, q ? 6 : 4),
    [q, sessions],
  );
  const matchedTasks = useMemo(
    () =>
      q
        ? tasks.filter((task) => task.title.toLowerCase().includes(q)).slice(0, 3)
        : [],
    [q, tasks],
  );
  const matchedProjects = useMemo(
    () =>
      q
        ? projects.filter((project) => project.name.toLowerCase().includes(q)).slice(0, 3)
        : [],
    [q, projects],
  );
  const quickActions = [
    { label: "开始新对话", hint: "Ctrl N", icon: "plus" as const, run: onNewConversation },
    { label: "查看全部对话", hint: "", icon: "layers" as const, run: onOpenHistory },
    { label: "打开任务", hint: "", icon: "check" as const, run: onOpenTasks },
    { label: "项目与文件夹", hint: "", icon: "folder" as const, run: onOpenProjects },
    { label: "打开设置", hint: "", icon: "settings" as const, run: onOpenSettings },
  ];

  if (!open) return null;
  const hasResults =
    matchedSessions.length > 0 || matchedTasks.length > 0 || matchedProjects.length > 0;

  const run = (action: () => void) => {
    onClose();
    action();
  };

  return (
    <div
      className="pr-search-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="pr-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="搜索 Prism"
        tabIndex={-1}
        ref={dialogRef}
      >
        <div className="pr-search-input-row">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              }
              if (event.key === "Enter") {
                const first = matchedSessions[0] ?? matchedTasks[0] ?? matchedProjects[0];
                if (first && "workspace" in first) run(() => onOpenSession(first.id));
                else if (first) run(onOpenTasks);
              }
            }}
            placeholder="搜索对话、任务或项目…"
            aria-label="搜索对话、任务或项目"
          />
          <kbd>Esc</kbd>
        </div>

        <div className="pr-search-results">
          {matchedSessions.length > 0 && (
            <section className="pr-search-group" aria-label="对话">
              <h3>{q ? "对话" : "最近的对话"}</h3>
              {matchedSessions.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  className="pr-search-row"
                  onClick={() => run(() => onOpenSession(session.id))}
                >
                  <span className="pr-search-row-icon">
                    <Icon name="chat" size={15} />
                  </span>
                  <span className="pr-search-row-copy">
                    <strong>{session.title || "新对话"}</strong>
                    <small>{relativeTime(session.updatedAt)}</small>
                  </span>
                  <span className="pr-search-row-kind">对话</span>
                </button>
              ))}
            </section>
          )}
          {matchedTasks.length > 0 && (
            <section className="pr-search-group" aria-label="任务">
              <h3>任务</h3>
              {matchedTasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  className="pr-search-row"
                  onClick={() => run(onOpenTasks)}
                >
                  <span className="pr-search-row-icon">
                    <Icon name="check" size={15} />
                  </span>
                  <span className="pr-search-row-copy">
                    <strong>{task.title}</strong>
                    <small>{task.status === "done" ? "已完成" : task.status === "doing" ? "进行中" : "待办"}</small>
                  </span>
                  <span className="pr-search-row-kind">任务</span>
                </button>
              ))}
            </section>
          )}
          {matchedProjects.length > 0 && (
            <section className="pr-search-group" aria-label="项目">
              <h3>项目</h3>
              {matchedProjects.map((project) => (
                <button
                  key={project.id}
                  type="button"
                  className="pr-search-row"
                  onClick={() => run(onOpenProjects)}
                >
                  <span className="pr-search-row-icon">
                    <Icon name="folder" size={15} />
                  </span>
                  <span className="pr-search-row-copy">
                    <strong>{project.name}</strong>
                    <small>{project.workspaces.length} 个文件夹</small>
                  </span>
                  <span className="pr-search-row-kind">项目</span>
                </button>
              ))}
            </section>
          )}
          {q && !hasResults && (
            <div className="pr-search-empty">
              <Icon name="search" size={22} />
              <p>没有找到“{query.trim()}”。</p>
              <span>换个关键词，或者直接开始一段新对话。</span>
            </div>
          )}
          {!q && (
            <section className="pr-search-group pr-search-actions" aria-label="快捷操作">
              <h3>快捷操作</h3>
              {quickActions.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="pr-search-row"
                  onClick={() => run(item.run)}
                >
                  <span className="pr-search-row-icon">
                    <Icon name={item.icon} size={15} />
                  </span>
                  <span className="pr-search-row-copy">
                    <strong>{item.label}</strong>
                  </span>
                  {item.hint && <kbd>{item.hint}</kbd>}
                </button>
              ))}
            </section>
          )}
        </div>
        <footer className="pr-search-foot">
          <span>
            <kbd>Enter</kbd> 打开
          </span>
          <span>
            <kbd>Esc</kbd> 关闭
          </span>
        </footer>
      </div>
    </div>
  );
}
