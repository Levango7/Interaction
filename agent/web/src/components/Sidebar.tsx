import { useState } from "react";
import type {
  Health,
  ProjectWithWorkspaces,
  Session,
  Task,
  Workspace,
} from "../lib/types.js";
import type { AppView } from "../lib/ui-types.js";
import { relativeTime, statusLabel } from "../lib/format.js";
import { BrandMark } from "./BrandMark.js";
import { Icon, type IconName } from "./Icon.js";

interface SidebarProps {
  localSessions: Session[];
  cloudSessions: Session[];
  activeId: string | null;
  projects: ProjectWithWorkspaces[];
  currentProject: ProjectWithWorkspaces | null;
  currentWorkspace: Workspace | null;
  health: Health | null;
  tasks: Task[];
  open: boolean;
  view: AppView;
  notificationCount: number;
  onSelect: (id: string) => void;
  onNew: () => void;
  onClose: () => void;
  onCollapse: () => void;
  onSelectProject: (id: string) => void;
  onSelectWorkspace: (id: string) => void;
  onView: (view: AppView) => void;
  onUtility: (panel: "user" | "notifications" | "settings") => void;
}

const navigation: Array<{ view: AppView; label: string; icon: IconName }> = [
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
  onClose,
  onCollapse,
  onSelectProject,
  onSelectWorkspace,
  onView,
  onUtility,
}: SidebarProps) {
  const [scope, setScope] = useState<EnvironmentScope>("local");
  const sessions = scope === "local" ? localSessions : cloudSessions;
  const openTasks = tasks.filter((task) => task.status !== "done").slice(0, 3);

  return (
    <>
      <aside className={"sidebar" + (open ? " is-open" : "")}>
        <div className="sidebar-head">
          <div className="sidebar-brand">
            <BrandMark size={38} />
            <h1>Prism Agent</h1>
          </div>
          <div className="sidebar-head-actions">
            <button
              className="icon-button sidebar-collapse"
              onClick={onCollapse}
              aria-label="收起侧边栏"
            >
              <Icon name="chevron" className="flip-x" />
            </button>
            <button className="icon-button sidebar-close" onClick={onClose} aria-label="关闭会话栏">
              <Icon name="x" />
            </button>
          </div>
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

        <div className="sidebar-scroll">
          <section className="side-block" aria-label="项目">
            <div className="side-block-head">
              <span>项目</span>
              {scope === "local" && (
                <button className="side-block-link" onClick={() => onView("projects")}>
                  管理
                </button>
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
                      <span className="dot" />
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
              <span>任务</span>
              {scope === "local" && (
                <button className="side-block-link" onClick={() => onView("tasks")}>
                  全部
                </button>
              )}
            </div>
            {scope === "local" ? (
              <div className="side-block-list">
                {openTasks.map((task) => (
                  <button key={task.id} className="side-row" onClick={() => onView("tasks")}>
                    <span className={"dot status-" + task.status} />
                    <span className="name">{task.title}</span>
                    <span className="meta">{task.status === "doing" ? "进行中" : "待办"}</span>
                  </button>
                ))}
                {openTasks.length === 0 && <p className="side-empty">没有进行中的任务</p>}
              </div>
            ) : (
              <p className="side-empty">云端未连接 · 任务区尚未同步</p>
            )}
          </section>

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

          <div className="sidebar-section-title session-section-title">
            <span>会话</span>
            <button className="text-action" onClick={onNew}>
              新建 <Icon name="plus" size={12} />
            </button>
          </div>

          <div className="session-list">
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
            onClick={() => onUtility("settings")}
            title="设置"
            aria-label="设置"
          >
            <Icon name="settings" size={16} />
          </button>
          <span className="foot-env">
            {scope === "local" ? "本地内核" : "云端未连接"}
          </span>
        </div>
      </aside>
      {open && <button className="sidebar-scrim" onClick={onClose} aria-label="关闭会话栏" />}
    </>
  );
}
