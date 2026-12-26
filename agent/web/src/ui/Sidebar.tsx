import { useEffect, useMemo, useRef, useState } from "react";
import { BrandMark } from "../components/BrandMark.js";
import { Icon, type IconName } from "../components/Icon.js";
import { relativeTime } from "../lib/format.js";
import type { ProjectWithWorkspaces, Session, Task, Workspace } from "../lib/types.js";
import type { AppView } from "../lib/ui-types.js";

interface SidebarProps {
  projects: ProjectWithWorkspaces[];
  currentProject: ProjectWithWorkspaces | null;
  currentWorkspace: Workspace | null;
  allSessions: Session[];
  activeId: string | null;
  tasks: Task[];
  view: AppView;
  open: boolean;
  collapsed: boolean;
  advanced: boolean;
  onAdvancedChange: (next: boolean) => void;
  onClose: () => void;
  onToggleCollapse: () => void;
  onNewConversation: () => void;
  onSearch: () => void;
  onOpenSession: (id: string) => void;
  onView: (view: AppView) => void;
  onSelectProject: (id: string) => void;
  onSelectWorkspace: (id: string) => void;
}

interface NavItem {
  view: AppView;
  label: string;
  icon: IconName;
  activeFor?: AppView[];
}

const primaryNav: NavItem[] = [
  { view: "tasks", label: "任务", icon: "check" },
  { view: "library", label: "资料", icon: "file", activeFor: ["library", "memory"] },
  { view: "scheduled", label: "自动化", icon: "clock" },
];

const advancedNav: NavItem[] = [
  { view: "projects", label: "项目与文件夹", icon: "folder" },
  { view: "extensions", label: "扩展与工具", icon: "grid" },
  { view: "remote", label: "远程连接", icon: "globe" },
];

export function Sidebar({
  projects,
  currentProject,
  currentWorkspace,
  allSessions,
  activeId,
  tasks,
  view,
  open,
  collapsed,
  advanced,
  onAdvancedChange,
  onClose,
  onToggleCollapse,
  onNewConversation,
  onSearch,
  onOpenSession,
  onView,
  onSelectProject,
  onSelectWorkspace,
}: SidebarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) setMoreOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

  const recent = useMemo(
    () =>
      [...allSessions]
        .filter((session) => !session.archived && session.scope !== "cloud")
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 8),
    [allSessions],
  );
  const openCount = tasks.filter((task) => task.status !== "done").length;
  const handleView = (next: AppView) => {
    onView(next);
    setMoreOpen(false);
    onClose();
  };
  const itemClass = (item: NavItem) =>
    "pr-nav-item" +
    ((item.activeFor ?? [item.view]).includes(view) ? " is-active" : "");

  return (
    <aside
      className={
        "pr-sidebar" + (open ? " is-open" : "") + (collapsed ? " is-collapsed" : "")
      }
      aria-label="Prism 导航"
    >
      <div className="pr-brand-row">
        <div className="pr-brand" aria-label="Prism Agent">
          <BrandMark size={26} />
          <span className="pr-brand-word">Prism</span>
          <span className="pr-brand-tag">Agent</span>
        </div>
        <button
          type="button"
          className="pr-icon-btn pr-sidebar-collapse"
          aria-label="收起侧栏"
          title="收起侧栏"
          onClick={onToggleCollapse}
        >
          <Icon name="sidebar" size={17} />
        </button>
      </div>

      <button type="button" className="pr-new-chat" onClick={onNewConversation}>
        <Icon name="plus" size={17} />
        <span className="pr-label">新对话</span>
        <kbd className="pr-label">Ctrl N</kbd>
      </button>
      <button type="button" className="pr-side-search" onClick={onSearch}>
        <Icon name="search" size={15} />
        <span className="pr-label">搜索对话与任务</span>
        <kbd className="pr-label">Ctrl K</kbd>
      </button>

      <div className="pr-side-scroll">
        <section className="pr-recent" aria-label="最近对话">
          <div className="pr-side-label">
            <span className="pr-label">最近对话</span>
            {recent.length > 0 && <span className="pr-label pr-count">{recent.length}</span>}
          </div>
          <div className="pr-recent-list">
            {recent.map((session) => {
              const active = session.id === activeId && view === "chat";
              return (
                <button
                  type="button"
                  key={session.id}
                  className={"pr-recent-item" + (active ? " is-active" : "")}
                  aria-current={active ? "page" : undefined}
                  title={session.title}
                  onClick={() => onOpenSession(session.id)}
                >
                  <span
                    className={
                      "pr-status-dot" +
                      (session.status === "running"
                        ? " is-running"
                        : session.status === "waiting_approval"
                          ? " is-waiting"
                          : session.status === "failed"
                            ? " is-failed"
                            : "")
                    }
                    aria-hidden="true"
                  />
                  <span className="pr-recent-title pr-label">{session.title || "新对话"}</span>
                  <span className="pr-recent-time pr-label">{relativeTime(session.updatedAt)}</span>
                </button>
              );
            })}
            {recent.length === 0 && (
              <p className="pr-side-empty pr-label">还没有对话。说出你的第一个目标吧。</p>
            )}
          </div>
          <button
            type="button"
            className="pr-view-all pr-label"
            onClick={() => handleView("history")}
          >
            全部对话
            <Icon name="chevron" size={12} />
          </button>
        </section>

        <nav className="pr-side-nav" aria-label="工作台">
          {primaryNav.map((item) => (
            <button
              type="button"
              key={item.view}
              className={itemClass(item)}
              aria-current={itemClass(item).includes("is-active") ? "page" : undefined}
              onClick={() => handleView(item.view)}
            >
              <Icon name={item.icon} size={16} />
              <span className="pr-label">{item.label}</span>
              {item.view === "tasks" && openCount > 0 && (
                <span className="pr-nav-badge pr-label">{openCount}</span>
              )}
            </button>
          ))}
        </nav>

        {advanced && (
          <nav className="pr-side-nav pr-side-nav-advanced" aria-label="开发者工具">
            <div className="pr-side-label">
              <span className="pr-label">开发者工具</span>
            </div>
            {advancedNav.map((item) => (
              <button
                type="button"
                key={item.view}
                className={itemClass(item)}
                aria-current={itemClass(item).includes("is-active") ? "page" : undefined}
                onClick={() => handleView(item.view)}
              >
                <Icon name={item.icon} size={16} />
                <span className="pr-label">{item.label}</span>
              </button>
            ))}
          </nav>
        )}
      </div>

      <div className="pr-side-bottom">
        <div className="pr-privacy pr-label">
          <span className="pr-privacy-icon">
            <Icon name="shield" size={15} />
          </span>
          <div>
            <strong>只在这台电脑上</strong>
            <span>对话、文件与记忆留在本机</span>
          </div>
        </div>

        <div className="pr-side-foot">
          <button
            type="button"
            className="pr-side-foot-btn"
            title="设置"
            aria-label="设置"
            onClick={() => handleView("settings")}
          >
            <Icon name="settings" size={17} />
            <span className="pr-label">设置</span>
          </button>
          <div className="pr-more-wrap" ref={moreRef}>
            <button
              type="button"
              className="pr-side-foot-btn pr-more-btn"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              aria-label="更多"
              title="更多"
              onClick={() => setMoreOpen((value) => !value)}
            >
              <Icon name="menu" size={17} />
              <span className="pr-label">更多</span>
            </button>
            {moreOpen && (
              <div className="pr-more-menu" role="menu" aria-label="更多选项">
                <div className="pr-more-caption">工作区</div>
                <div className="pr-more-context">
                  <strong>{currentWorkspace?.name ?? "未选择文件夹"}</strong>
                  <span>{currentProject?.name ?? "默认项目"}</span>
                </div>
                {projects.length > 1 && (
                  <select
                    className="pr-project-select"
                    aria-label="切换项目"
                    value={currentProject?.id ?? ""}
                    onChange={(event) => {
                      onSelectProject(event.target.value);
                      setMoreOpen(false);
                    }}
                  >
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </select>
                )}
                {currentProject && currentProject.workspaces.length > 1 && (
                  <select
                    className="pr-project-select"
                    aria-label="切换文件夹"
                    value={currentWorkspace?.id ?? ""}
                    onChange={(event) => {
                      onSelectWorkspace(event.target.value);
                      setMoreOpen(false);
                    }}
                  >
                    {currentProject.workspaces.map((workspace) => (
                      <option key={workspace.id} value={workspace.id}>
                        {workspace.name}
                      </option>
                    ))}
                  </select>
                )}
                <div className="pr-more-divider" />
                {advancedNav.map((item) => (
                  <button
                    key={item.view}
                    type="button"
                    role="menuitem"
                    className="pr-more-item"
                    onClick={() => handleView(item.view)}
                  >
                    <Icon name={item.icon} size={15} />
                    <span>{item.label}</span>
                  </button>
                ))}
                <div className="pr-more-divider" />
                <button
                  type="button"
                  role="switch"
                  aria-checked={advanced}
                  className="pr-more-item pr-more-switch"
                  onClick={() => {
                    onAdvancedChange(!advanced);
                    setMoreOpen(false);
                  }}
                >
                  <Icon name="terminal" size={15} />
                  <span>开发者模式</span>
                  <span className={"pr-switch" + (advanced ? " is-on" : "")} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
