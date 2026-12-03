import type { Session } from "../lib/types.js";
import { BrandMark } from "./BrandMark.js";
import { Icon } from "./Icon.js";
import { SessionTitle } from "./SessionTitle.js";

interface TopbarProps {
  session: Session | null;
  leftOpen: boolean;
  rightOpen: boolean;
  rightMode?: "workbench" | "functions";
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onNew: () => void;
  onCommand: () => void;
  onWorkPanel: () => void;
  onFunction: () => void;
  onRename: (title: string) => Promise<boolean>;
}

export function Topbar({
  session,
  leftOpen,
  rightOpen,
  rightMode = "workbench",
  onToggleLeft,
  onToggleRight,
  onNew,
  onCommand,
  onWorkPanel,
  onFunction,
  onRename,
}: TopbarProps) {
  return (
    <header className="topbar">
      <div className="topbar-zone topbar-left">
        <div className="topbar-brand">
          <BrandMark size={26} />
          <span>Prism Agent</span>
        </div>
        <button
          className="icon-button topbar-new"
          onClick={onNew}
          aria-label="新建对话"
          title="新建对话"
        >
          <Icon name="plus" size={16} />
        </button>
        <button
          className="icon-button topbar-side-toggle"
          onClick={onToggleLeft}
          aria-label={leftOpen ? "收起左侧栏" : "展开左侧栏"}
          title={leftOpen ? "收起左侧栏" : "展开左侧栏"}
        >
          <Icon name="chevron" className={leftOpen ? "flip-x" : ""} />
        </button>
      </div>

      <div className="topbar-center">
        <SessionTitle session={session} onRename={onRename} />
      </div>

      <div className="topbar-zone topbar-right">
        <div className="topbar-launchers" role="group" aria-label="工作入口">
          <button
            className="topbar-launcher"
            onClick={onCommand}
            title="指令行"
            aria-label="打开指令行"
          >
            <Icon name="terminal" size={15} />
            <span>指令行</span>
          </button>
          <button
            className="topbar-launcher"
            onClick={onWorkPanel}
            title="工作面板"
            aria-label="打开工作面板"
            aria-pressed={rightOpen && rightMode === "workbench"}
          >
            <Icon name="panel" size={15} />
            <span>工作面板</span>
          </button>
          <button
            className="topbar-launcher"
            onClick={onFunction}
            title="功能面板"
            aria-label="打开功能面板"
            aria-pressed={rightOpen && rightMode === "functions"}
          >
            <Icon name="grid" size={15} />
            <span>功能面板</span>
          </button>
        </div>
        <button
          className="icon-button topbar-side-toggle"
          onClick={onToggleRight}
          aria-label={rightOpen ? "收起右侧栏" : "展开右侧栏"}
          title={rightOpen ? "收起右侧栏" : "展开右侧栏"}
        >
          <Icon name="chevron" className={rightOpen ? "" : "flip-x"} />
        </button>
      </div>
    </header>
  );
}
