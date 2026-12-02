import { useEffect, useRef, useState } from "react";
import type { AppView } from "../lib/ui-types.js";
import { Icon, type IconName } from "./Icon.js";

interface CommandPaletteProps {
  open: boolean;
  hasSession: boolean;
  projectName: string | null;
  workspaceName: string | null;
  onClose: () => void;
  onSend: (text: string) => void;
  onNew: () => void;
  onView: (view: AppView) => void;
  onUtility: (kind: "user" | "notifications" | "settings") => void;
}

interface PaletteItem {
  id: string;
  label: string;
  hint: string;
  icon: IconName;
  disabled?: boolean;
  run: () => void;
}

export function CommandPalette({
  open,
  hasSession,
  projectName,
  workspaceName,
  onClose,
  onSend,
  onNew,
  onView,
  onUtility,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  if (!open) return null;

  const commands: PaletteItem[] = [
    {
      id: "new",
      label: "新建会话",
      hint: "Ctrl N",
      icon: "plus",
      run: () => {
        onClose();
        onNew();
      },
    },
    {
      id: "projects",
      label: "项目与工作区",
      hint: `${projectName ?? "默认项目"}${workspaceName ? " · " + workspaceName : ""}`,
      icon: "layers",
      run: () => {
        onClose();
        onView("projects");
      },
    },
    {
      id: "tasks",
      label: "任务",
      hint: "进行中与待办",
      icon: "check",
      run: () => {
        onClose();
        onView("tasks");
      },
    },
    {
      id: "scheduled",
      label: "定时任务",
      hint: "计划执行",
      icon: "clock",
      run: () => {
        onClose();
        onView("scheduled");
      },
    },
    {
      id: "extensions",
      label: "插件 · 技能 · 连接器",
      hint: "工具注册表",
      icon: "sparkles",
      run: () => {
        onClose();
        onView("extensions");
      },
    },
    {
      id: "library",
      label: "资料库",
      hint: workspaceName ?? "当前工作区文件",
      icon: "folder",
      run: () => {
        onClose();
        onView("library");
      },
    },
    {
      id: "remote",
      label: "远程连接",
      hint: "云端接入",
      icon: "globe",
      run: () => {
        onClose();
        onView("remote");
      },
    },
    {
      id: "settings",
      label: "打开设置",
      hint: "内核 · 模型 · 工作区",
      icon: "settings",
      run: () => {
        onClose();
        onUtility("settings");
      },
    },
  ];

  const q = query.trim().toLowerCase();
  const matched = q
    ? commands.filter((command) => (command.label + " " + command.hint).toLowerCase().includes(q))
    : commands;
  const items: PaletteItem[] = [];
  if (query.trim()) {
    items.push({
      id: "send",
      label: `发送给 Agent：${query.trim()}`,
      hint: hasSession ? "Enter 发送" : "先新建或选择会话",
      icon: "send",
      disabled: !hasSession,
      run: () => {
        if (!hasSession) return;
        const text = query.trim();
        onClose();
        onSend(text);
      },
    });
  }
  items.push(...matched);

  const run = (item: PaletteItem | undefined) => {
    if (!item || item.disabled) return;
    item.run();
  };

  return (
    <div className="command-overlay" role="presentation" onClick={onClose}>
      <section
        className="command-panel"
        role="dialog"
        aria-modal="true"
        aria-label="命令行"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="command-input-row">
          <Icon name="terminal" size={16} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                onClose();
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                setActive((value) => Math.min(items.length - 1, value + 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive((value) => Math.max(0, value - 1));
              } else if (event.key === "Enter") {
                event.preventDefault();
                run(items[active] ?? items[0]);
              }
            }}
            placeholder="输入命令，或搜索页面与动作…"
            aria-label="指令"
          />
          <button className="icon-button" onClick={onClose} aria-label="关闭命令行">
            <Icon name="x" size={15} />
          </button>
        </div>
        <div className="command-list" role="listbox">
          {items.map((item, index) => (
            <button
              key={item.id}
              role="option"
              aria-selected={index === active}
              className={
                "command-item" +
                (index === active ? " is-active" : "") +
                (item.disabled ? " is-disabled" : "")
              }
              onMouseEnter={() => setActive(index)}
              onClick={() => run(item)}
            >
              <Icon name={item.icon} size={15} />
              <span className="command-label">{item.label}</span>
              <span className="hint">{item.hint}</span>
            </button>
          ))}
          {items.length === 0 && <p className="command-empty">没有匹配的指令。</p>}
        </div>
        <div className="command-foot">
          <span>Enter 执行 · ↑↓ 选择 · Esc 关闭</span>
          <span>命令行只转发给当前会话，不直接执行工具</span>
        </div>
      </section>
    </div>
  );
}
