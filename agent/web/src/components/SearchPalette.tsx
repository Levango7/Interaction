import { useEffect, useRef, useState } from "react";
import type { ProjectWithWorkspaces, Session, Task } from "../lib/types.js";
import { useFocusTrap } from "../lib/useFocusTrap.js";
import { Icon } from "./Icon.js";

interface SearchPaletteProps {
  open: boolean;
  projects: ProjectWithWorkspaces[];
  sessions: Session[];
  tasks: Task[];
  onClose: () => void;
  onProject: (id: string) => void;
  onSession: (id: string) => void;
  onTask: () => void;
}

interface Result {
  id: string;
  label: string;
  hint: string;
  icon: "folder" | "layers" | "check";
  run: () => void;
}

export function SearchPalette({
  open,
  projects,
  sessions,
  tasks,
  onClose,
  onProject,
  onSession,
  onTask,
}: SearchPaletteProps) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);
  useFocusTrap(panelRef, open);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const matched = q
    ? {
        projects: projects.filter((project) =>
          project.name.toLowerCase().includes(q),
        ),
        sessions: sessions.filter((session) =>
          session.title.toLowerCase().includes(q),
        ),
        tasks: tasks.filter((task) => task.title.toLowerCase().includes(q)),
      }
    : { projects: projects.slice(0, 4), sessions: sessions.slice(0, 4), tasks: tasks.slice(0, 4) };

  const groups: Array<{ title: string; items: Result[] }> = [
    {
      title: "项目",
      items: matched.projects.map((project) => ({
        id: "project-" + project.id,
        label: project.name,
        hint: project.workspaces.length + " 个工作区",
        icon: "folder" as const,
        run: () => onProject(project.id),
      })),
    },
    {
      title: "会话",
      items: matched.sessions.map((session) => ({
        id: "session-" + session.id,
        label: session.title,
        hint: session.scope === "cloud" ? "云端" : "本地",
        icon: "layers" as const,
        run: () => onSession(session.id),
      })),
    },
    {
      title: "任务",
      items: matched.tasks.map((task) => ({
        id: "task-" + task.id,
        label: task.title,
        hint: task.status === "doing" ? "进行中" : task.status === "done" ? "已完成" : "待办",
        icon: "check" as const,
        run: onTask,
      })),
    },
  ].filter((group) => group.items.length > 0);

  return (
    <div className="command-overlay" role="presentation" onClick={onClose}>
      <section
        className="command-panel search-panel"
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="搜索"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="command-input-row">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") onClose();
              if (event.key === "Enter") {
                const first = groups[0]?.items[0];
                if (first) {
                  onClose();
                  first.run();
                }
              }
            }}
            placeholder="搜索项目、会话、任务…"
            aria-label="搜索"
          />
          <button className="icon-button" onClick={onClose} aria-label="关闭搜索">
            <Icon name="x" size={15} />
          </button>
        </div>
        <div className="search-results">
          {groups.map((group) => (
            <div className="search-group" key={group.title}>
              <span className="search-group-title">{group.title}</span>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  className="command-item"
                  onClick={() => {
                    onClose();
                    item.run();
                  }}
                >
                  <Icon name={item.icon} size={15} />
                  <span className="command-label">{item.label}</span>
                  <span className="hint">{item.hint}</span>
                </button>
              ))}
            </div>
          ))}
          {groups.length === 0 && (
            <p className="command-empty">没有匹配的项目、会话或任务。</p>
          )}
        </div>
        <div className="command-foot">
          <span>Enter 打开第一个结果 · Esc 关闭</span>
          <span>搜索范围：当前内核的项目、会话、任务</span>
        </div>
      </section>
    </div>
  );
}
