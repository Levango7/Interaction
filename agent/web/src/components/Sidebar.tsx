import type {
  ProjectWithWorkspaces,
  Task,
  Workspace,
} from "../lib/types.js";
import type { AppView } from "../lib/ui-types.js";
import { relativeTime } from "../lib/format.js";
import { Dropdown } from "./Dropdown.js";
import { Icon, type IconName } from "./Icon.js";

interface SidebarProps {
  projects: ProjectWithWorkspaces[];
  currentProject: ProjectWithWorkspaces | null;
  currentWorkspace: Workspace | null;
  tasks: Task[];
  open: boolean;
  view: AppView;
  notificationCount: number;
  onNewTask: () => void;
  onSearch: () => void;
  onClose: () => void;
  onSelectProject: (id: string) => void;
  onSelectWorkspace: (id: string) => void;
  onView: (view: AppView) => void;
  onUtility: (panel: "user" | "notifications" | "settings") => void;
}

const navigation: Array<{ view: AppView; label: string; icon: IconName }> = [
  { view: "chat", label: "对话", icon: "chat" },
  { view: "history", label: "会话历史", icon: "layers" },
  { view: "tasks", label: "任务", icon: "check" },
  { view: "scheduled", label: "定时任务", icon: "clock" },
  { view: "extensions", label: "插件 · 技能 · MCP", icon: "sparkles" },
  { view: "library", label: "资料库", icon: "file" },
  { view: "memory", label: "记忆 · 笔记", icon: "grid" },
  { view: "remote", label: "远程连接", icon: "globe" },
];

export function Sidebar({
  projects,
  currentProject,
  currentWorkspace,
  tasks,
  open,
  view,
  notificationCount,
  onNewTask,
  onSearch,
  onClose,
  onSelectProject,
  onSelectWorkspace,
  onView,
  onUtility,
}: SidebarProps) {
  const recentTasks = [...tasks]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5);

  return (
    <>
      <aside className={"sidebar" + (open ? " is-open" : "")} aria-label="左侧栏">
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
                aria-current={view === item.view ? "page" : undefined}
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

          <section className="side-block" aria-label="项目">
            <div className="side-block-head">
              <span>项目</span>
              <div className="side-block-actions">
                <button
                  type="button"
                  className="side-block-icon"
                  title="项目管理"
                  aria-label="项目管理"
                  onClick={() => onView("projects")}
                >
                  <Icon name="edit" size={12} />
                </button>
                <button
                  type="button"
                  className="side-block-icon"
                  title="新建项目"
                  aria-label="新建项目"
                  onClick={() => onView("projects")}
                >
                  <Icon name="plus" size={12} />
                </button>
              </div>
            </div>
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
                <p className="side-empty">默认项目 · 点右上角 + 新建</p>
              )}
            </div>
            {currentProject && (
              <div className="workspace-select-row">
                <span>工作区</span>
                <Dropdown
                  ariaLabel="工作区"
                  value={currentWorkspace?.id ?? ""}
                  options={currentProject.workspaces.map((workspace) => ({
                    id: workspace.id,
                    label: workspace.name,
                  }))}
                  onChange={(id) => onSelectWorkspace(id)}
                  placeholder="未配置工作区"
                />
              </div>
            )}
          </section>

          <section className="side-block" aria-label="任务">
            <div className="side-block-head">
              <span>最近任务</span>
              <div className="side-block-actions">
                <button
                  type="button"
                  className="side-block-icon"
                  title="新建任务"
                  aria-label="新建任务"
                  onClick={onNewTask}
                >
                  <Icon name="plus" size={12} />
                </button>
                <button
                  type="button"
                  className="side-block-icon"
                  title="查看全部任务"
                  aria-label="查看全部任务"
                  onClick={() => onView("tasks")}
                >
                  <Icon name="check" size={12} />
                </button>
              </div>
            </div>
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
          </section>
        </div>

        <div className="sidebar-foot">
          <button
            className="foot-icon is-avatar"
            onClick={() => onUtility("user")}
            title="本地用户"
            aria-label="本地用户"
          >
            <span className="foot-avatar">P</span>
          </button>
          <span className="foot-env">本地内核</span>
          <button
            className="foot-icon"
            onClick={() => onUtility("notifications")}
            title="通知中心"
            aria-label={
              notificationCount > 0
                ? "通知中心：" + notificationCount + " 条未读"
                : "通知中心"
            }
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
