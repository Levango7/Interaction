import { useEffect, useRef, useState } from "react";
import { isDesktop } from "../lib/desktop.js";
import { BrandMark } from "./BrandMark.js";
import { Icon } from "./Icon.js";

interface TopbarProps {
  leftOpen: boolean;
  rightOpen: boolean;
  rightMode?: "workbench" | "functions";
  version?: string | null;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onCommand: () => void;
  onWorkPanel: () => void;
  onFunction: () => void;
  onSearch?: () => void;
  onSettings?: () => void;
  onUser?: () => void;
}

export function Topbar({
  leftOpen,
  rightOpen,
  rightMode = "workbench",
  version,
  onToggleLeft,
  onToggleRight,
  onCommand,
  onWorkPanel,
  onFunction,
  onSearch,
  onSettings,
  onUser,
}: TopbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  /* 桌面版侧栏/设置/用户都有固定入口，顶栏右上角的三条杠菜单是重复入口，直接移除；
     浏览器版仍保留它作为搜索/设置/用户入口。 */
  const showMoreMenu = !isDesktop();

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const closeAndRun = (action?: () => void) => {
    setMenuOpen(false);
    action?.();
  };

  return (
    <header className="topbar">
      <h1 className="sr-only">Prism Agent</h1>
      <div className="topbar-zone topbar-left">
        <div className="topbar-brand">
          <BrandMark size={26} />
          <span>Prism Agent</span>
        </div>
        <button
          className="icon-button topbar-side-toggle"
          onClick={onToggleLeft}
          aria-label={leftOpen ? "收起左侧栏" : "展开左侧栏"}
          title={leftOpen ? "收起左侧栏" : "展开左侧栏"}
        >
          <Icon name="sidebar" size={17} />
        </button>
      </div>

      <div className="topbar-zone topbar-right">
        <div className="topbar-launchers" role="group" aria-label="工作入口">
          <button
            className="topbar-launcher"
            onClick={onCommand}
            title="终端"
            aria-label="打开终端"
          >
            <Icon name="terminal" size={15} />
            <span>终端</span>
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

        {showMoreMenu && (
          <div className="topbar-menu-wrap" ref={menuRef}>
          <button
            className="icon-button topbar-menu-button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="更多选项"
            title="更多选项"
          >
            <Icon name="menu" size={17} />
          </button>
          {menuOpen && (
            <div className="topbar-menu-pop" role="menu" aria-label="更多选项">
              {onSearch && (
                <button
                  role="menuitem"
                  onClick={() => closeAndRun(onSearch)}
                >
                  <Icon name="search" size={15} />
                  <span>搜索</span>
                  <span className="topbar-menu-meta">Ctrl K</span>
                </button>
              )}
              {onSettings && (
                <button
                  role="menuitem"
                  onClick={() => closeAndRun(onSettings)}
                >
                  <Icon name="settings" size={15} />
                  <span>设置</span>
                </button>
              )}
              {onUser && (
                <button role="menuitem" onClick={() => closeAndRun(onUser)}>
                  <Icon name="user" size={15} />
                  <span>用户与账户</span>
                </button>
              )}
              <div className="topbar-menu-foot">
                <span>Prism Agent</span>
                {version && <span>v{version}</span>}
              </div>
            </div>
          )}
          </div>
        )}
      </div>
    </header>
  );
}
