import type { Health, Session } from "../lib/types.js";
import { Icon } from "./Icon.js";
import { SessionTitle } from "./SessionTitle.js";

interface TopbarProps {
  session: Session | null;
  pageTitle?: string | null;
  health: Health | null;
  connection: "connecting" | "live" | "offline";
  activity: string | null;
  running: boolean;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onCommand: () => void;
  onFunction: () => void;
  onRename: (title: string) => Promise<boolean>;
}

const connectionLabels = {
  connecting: "连接中",
  live: "实时",
  offline: "离线",
};

export function Topbar({
  session,
  pageTitle,
  health,
  connection,
  activity,
  running,
  leftCollapsed,
  rightCollapsed,
  onToggleLeft,
  onToggleRight,
  onCommand,
  onFunction,
  onRename,
}: TopbarProps) {
  return (
    <header className="topbar">
      <button
        className="icon-button sidebar-toggle"
        onClick={onToggleLeft}
        aria-label={leftCollapsed ? "展开侧边栏" : "收起侧边栏"}
      >
        <Icon name="menu" />
      </button>
      <div className="topbar-title">
        {pageTitle ? (
          <span className="topbar-page-title">{pageTitle}</span>
        ) : (
          <SessionTitle session={session} onRename={onRename} />
        )}
      </div>

      <div className="topbar-status">
        <span className={"connection status-" + connection}>
          <span className="pulse-dot" />
          {connectionLabels[connection]}
        </span>
        {running && (
          <span className="running-pill">
            <span className="activity-orbit small" />
            {activity ?? "运行中"}
          </span>
        )}
        <span className="model-pill" title={health?.workspace}>
          <Icon name="zap" size={13} />
          {health?.model.demo ? "demo" : health?.model.name ?? "kernel"}
        </span>
        <div className="topbar-launchers" role="group" aria-label="工作入口">
          <button
            className="topbar-launcher"
            onClick={onCommand}
            title="命令行"
            aria-label="打开命令行"
          >
            <Icon name="terminal" size={15} />
            <span>命令行</span>
          </button>
          <button
            className="topbar-launcher"
            onClick={onToggleRight}
            title={rightCollapsed ? "展开工作面板" : "收起工作面板"}
            aria-label={rightCollapsed ? "展开工作面板" : "收起工作面板"}
            aria-pressed={!rightCollapsed}
          >
            <Icon name="panel" size={15} />
            <span>工作面板</span>
          </button>
          <button
            className="topbar-launcher"
            onClick={onFunction}
            title="功能面板"
            aria-label="打开功能面板"
          >
            <Icon name="grid" size={15} />
            <span>功能面板</span>
          </button>
        </div>
      </div>
    </header>
  );
}
