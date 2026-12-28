import type { Session, Workspace } from "../lib/types.js";
import type { AppView } from "../lib/ui-types.js";
import { BrandMark } from "../components/BrandMark.js";
import { Dropdown } from "../components/Dropdown.js";
import { Icon } from "../components/Icon.js";
import { SessionTitle } from "../components/SessionTitle.js";

interface HeaderProps {
  view: AppView;
  viewTitle: string;
  activeSession: Session | null;
  isHome: boolean;
  workspaces: Workspace[];
  currentWorkspace: Workspace | null;
  sidebarCollapsed: boolean;
  onSelectWorkspace: (id: string) => void;
  onToggleSidebar: () => void;
  onRename: (title: string) => Promise<boolean>;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onToggleRail: () => void;
  railOpen: boolean;
  railAvailable: boolean;
  railBadge: string | null;
  railUrgent: boolean;
  pendingCount: number;
  onOpenApprovals: () => void;
}

export function Header({
  view,
  viewTitle,
  activeSession,
  isHome,
  workspaces,
  currentWorkspace,
  sidebarCollapsed,
  onSelectWorkspace,
  onToggleSidebar,
  onRename,
  onOpenSearch,
  onOpenSettings,
  onToggleRail,
  railOpen,
  railAvailable,
  railBadge,
  railUrgent,
  pendingCount,
  onOpenApprovals,
}: HeaderProps) {
  const workspaceOptions = workspaces.map((workspace) => ({
    id: workspace.id,
    label: workspace.name,
  }));

  return (
    <header className="pr-header">
      <div className="pr-header-left">
        <button
          type="button"
          className="pr-icon-btn pr-header-side-toggle"
          aria-label="展开或收起侧栏"
          title={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
          onClick={onToggleSidebar}
        >
          <Icon name="sidebar" size={18} />
        </button>
        {sidebarCollapsed && (
          <span className="pr-header-mini-brand" aria-hidden="true">
            <BrandMark size={22} />
          </span>
        )}
        {workspaceOptions.length > 0 ? (
          <Dropdown
            className="pr-workspace-switch"
            ariaLabel="当前文件夹"
            title="选择 Prism 工作的文件夹"
            placement="bottom"
            icon={<Icon name="folder" size={14} />}
            value={currentWorkspace?.id ?? ""}
            options={workspaceOptions}
            onChange={onSelectWorkspace}
            placeholder={currentWorkspace?.name ?? "选择文件夹"}
          />
        ) : (
          <span className="pr-workspace-label">
            <Icon name="folder" size={14} />
            {currentWorkspace?.name ?? "未选择文件夹"}
          </span>
        )}
        <span className="pr-header-divider" aria-hidden="true" />
        <div className="pr-header-heading">
          {view === "chat" ? (
            isHome ? (
              <span className="pr-header-title">新对话</span>
            ) : (
              <SessionTitle session={activeSession} onRename={onRename} />
            )
          ) : (
            <h1 className="pr-header-title">{viewTitle}</h1>
          )}
        </div>
      </div>

      <div className="pr-header-right">
        {pendingCount > 0 && !railAvailable && (
          <button
            type="button"
            className="pr-pending-button"
            onClick={onOpenApprovals}
            title="查看等待你确认的操作"
          >
            <Icon name="shield" size={14} />
            {pendingCount} 项待确认
          </button>
        )}
        {railAvailable && (
          <button
            type="button"
            className={"pr-rail-toggle" + (railOpen ? " is-active" : "")}
            aria-pressed={railOpen}
            onClick={onToggleRail}
            title={railOpen ? "收起执行现场" : "打开执行现场"}
          >
            <Icon name="panel" size={15} />
            <span>执行现场</span>
            {railBadge && (
              <span className={"pr-rail-badge" + (railUrgent ? " is-urgent" : "")}>
                {railBadge}
              </span>
            )}
          </button>
        )}
        <div className="pr-header-tools" role="group" aria-label="界面工具">
          <button
            type="button"
            className="pr-icon-btn"
            aria-label="搜索"
            title="搜索 (Ctrl K)"
            onClick={onOpenSearch}
          >
            <Icon name="search" size={17} />
          </button>
          <button
            type="button"
            className="pr-icon-btn"
            aria-label="设置"
            title="设置"
            onClick={onOpenSettings}
          >
            <Icon name="settings" size={17} />
          </button>
        </div>
      </div>
    </header>
  );
}
