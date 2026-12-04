import { useState } from "react";
import type {
  ProjectWithWorkspaces,
  Session,
  Task,
  Workspace,
} from "../lib/types.js";
import type { AppView } from "../lib/ui-types.js";
import { relativeTime, statusLabel } from "../lib/format.js";
import { Icon, type IconName } from "./Icon.js";

interface SidebarProps {
  localSessions: Session[];
  cloudSessions: Session[];
  activeId: string | null;
  projects: ProjectWithWorkspaces[];
  currentProject: ProjectWithWorkspaces | null;
  currentWorkspace: Workspace | null;
  tasks: Task[];
  open: boolean;
  view: AppView;
  notificationCount: number;
  onSelect: (id: string) => void;
  onNew: () => void;
  onNewTask: () => void;
  onSearch: () => void;
  onClose: () => void;
  onSelectProject: (id: string) => void;
  onSelectWorkspace: (id: string) => void;
  onView: (view: AppView) => void;
  onUtility: (panel: "user" | "notifications" | "settings") => void;
}

const navigation: Array<{ view: AppView; label: string; icon: IconName }> = [
  { view: "tasks", label: "任务", icon: "check" },
  { view: "scheduled", label: "定时任务", icon: "clock" },
  { view: "extensions", label: "插件 · 技能 · 连接器", icon: "sparkles" },
  { view: "library", label: "资料库", icon: "file" },
  { view: "remote", label: "远程连接", icon: "globe" },
];

type EnvironmentScope = "local" | "cloud";

function SessionRow({
  session,
  active,
  onSelect,
}: {
  session: Session;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      className={"session-item" + (active ? " is-active" : "")}
      onClick={onSelect}
    >
      <span className={"session-dot status-" + session.status} />
      <span className="session-copy">
        <span className="session-title">{session.title}</span>
        <span className="session-meta">
          {statusLabel(session.status)} · {relativeTime(session.updatedAt)}
        </span>
      </span>
      <Icon name="chevron" size={14} className="session-chevron" />
    </button>
  );
}

export function Sidebar({
  localSessions,
  cloudSessions,
  activeId,
  projects,
  currentProject,
  currentWorkspace,
  tasks,
  open,
  view,
  notificationCount,
  onSelect,
  onNew,
  onNewTask,
  onSearch,
  onClose,
  onSelectProject,
  onSelectWorkspace,
  onView,
  onUtility,
}: SidebarProps) {
  const [scope, setScope] = useState<EnvironmentScope>("local");
  const sessions = scope === "local" ? localSessions : cloudSessions;
  const recentTasks = [...tasks]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5);

  return (
    <>
      <aside className={"sidebar" + (open ? " is-open" : "")}>
        <div className="sidebar-scroll">
          <div className="sidebar-actions">
            <button className="sidebar-search-field" onClick={onSearch}>
              <Icon name="search" size={14} />
              <span>搜索项目、任务、会话…</span>
              <kbd>Ctrl K</kbd>
            </button>
          </div>

          <nav className="side-nav" aria-label="工作区导航">
            {navigation.map((item) => (
              <button
                key={item.view}
                className={"side-nav-item" + (view === item.view ? " is-active" : "")}
                onClick={() => {
                  onView(item.view);
                  onClose();
                }}
              >
                <Icon name={item.icon} size={15} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="side-block-head side-scope-head">
            <span>会话</span>
          </div>

          <div className="env-tabs" role="tablist" aria-label="运行环境">
            <button
              role="tab"
              aria-selected={scope === "local"}
              className={scope === "local" ? "is-active" : ""}
              onClick={() => setScope("local")}
            >
              本地
              <span className="count">{localSessions.length}</span>
            </button>
            <button
              role="tab"
              aria-selected={scope === "cloud"}
              className={scope === "cloud" ? "is-active" : ""}
              onClick={() => setScope("cloud")}
            >
              云端
              <span className="count">{cloudSessions.length}</span>
            </button>
          </div>

          <section className="side-block" aria-label="项目">
            <div className="side-block-head">
              <span>项目</span>
              {scope === "local" && (
                <details className="side-menu">
                  <summary className="side-block-link">管理</summary>
                  <div className="side-menu-pop">
                    <button type="button" onClick={() => onView("projects")}>
                      新建项目
                    </button>
                    <button type="button" onClick={() => onView("projects")}>
                      新建工作区
                    </button>
                    <button type="button" onClick={() => onView("projects")}>
                      打开项目管理
                    </button>
                  </div>
                </details>
              )}
            </div>
            {scope === "local" ? (
              <>
                <div className="side-block-list">
                  {projects.map((project) => (
                    <button
                      key={project.id}
                      className={
                        "side-row" + (currentProject?.id === project.id ? " is-active" : "")
                      }
                      onClick={() => onSelectProject(project.id)}
                    >
                      <Icon name="folder" size={13} className="row-icon" />
                      <span className="name">{project.name}</span>
                      <span className="meta">{project.workspaces.length} 区</span>
                    </button>
                  ))}
                  {projects.length === 0 && (
                    <p className="side-empty">默认项目 · 可在「管理」里创建</p>
                  )}
                </div>
                {currentProject && (
                  <label className="workspace-select-row">
                    <span>工作区</span>
                    <select
                      value={currentWorkspace?.id ?? ""}
                      onChange={(event) => onSelectWorkspace(event.target.value)}
                      aria-label="工作区"
                    >
                      {currentProject.workspaces.map((workspace) => (
                        <option key={workspace.id} value={workspace.id}>
                          {workspace.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            ) : (
              <p className="side-empty">云端未连接 · 项目区尚未同步</p>
            )}
          </section>

          <section className="side-block" aria-label="任务">
            <div className="side-block-head">
              <span>最近任务</span>
              {scope === "local" && (
                <details className="side-menu">
                  <summary className="side-block-link">管理</summary>
                  <div className="side-menu-pop">
                    <button type="button" onClick={onNewTask}>
                      新建任务
                    </button>
                    <button type="button" onClick={() => onView("tasks")}>
                      查看全部任务
                    </button>
                  </div>
                </details>
              )}
            </div>
            {scope === "local" ? (
              <div className="side-block-list">
                {recentTasks.map((task) => (
                  <button key={task.id} className="side-row" onClick={() => onView("tasks")}>
                    <span className={"dot status-" + task.status} />
                    <span className="name">{task.title}</span>
                    <span className="meta">{relativeTime(task.updatedAt)}</span>
                  </button>
                ))}
                {recentTasks.length === 0 && (
                  <button className="side-empty action" onClick={onNewTask}>
                    还没有任务 · 新建一个
                  </button>
                )}
              </div>
            ) : (
              <p className="side-empty">云端未连接 · 任务区尚未同步</p>
            )}
          </section>

          <div className="session-list">
            <button
              type="button"
              className="side-row new-session-row"
              onClick={() => {
                onNew();
                onView("chat");
                onClose();
              }}
            >
              <Icon name="plus" size={13} className="row-icon" />
              <span className="name">新建会话</span>
            </button>
            {sessions.map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                active={session.id === activeId && view === "chat"}
                onSelect={() => {
                  onSelect(session.id);
                  onView("chat");
                  onClose();
                }}
              />
            ))}
            {sessions.length === 0 && (
              <p className="session-empty">
                {scope === "local"
                  ? "还没有本地会话"
                  : "未连接云端 · 远程连接接入后显示"}
              </p>
            )}
          </div>
        </div>

        <div className="sidebar-foot">
          <button
            className="foot-icon"
            onClick={() => onUtility("user")}
            title="本地用户"
            aria-label="本地用户"
          >
            <span className="foot-avatar">P</span>
          </button>
          <span className="foot-env">
            {scope === "local" ? "本地内核" : "云端未连接"}
          </span>
          <button
            className="foot-icon"
            onClick={() => onUtility("notifications")}
            title="通知中心"
            aria-label="通知中心"
          >
            <Icon name="bell" size={16} />
            {notificationCount > 0 && (
              <span className="utility-badge">{notificationCount}</span>
            )}
          </button>
          <button
            className="foot-icon"
            onClick={() => {
              onView("settings");
              onClose();
            }}
            title="设置"
            aria-label="设置"
          >
            <Icon name="settings" size={16} />
          </button>
        </div>
      </aside>
      {open && <button className="sidebar-scrim" onClick={onClose} aria-label="关闭会话栏" />}
    </>
  );
}
