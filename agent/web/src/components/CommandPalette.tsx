import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "../lib/useFocusTrap.js";
import { Icon } from "./Icon.js";

interface CommandPaletteProps {
  open: boolean;
  hasSession: boolean;
  workspaceName: string | null;
  shellEnabled: boolean;
  onClose: () => void;
  /** 返回 true = 已接收；false = 发送失败，输入框与面板保持打开。 */
  onSend: (text: string) => boolean | Promise<boolean>;
}

const HISTORY_KEY = "prism.command.history";
const MAX_HISTORY = 50;

function loadHistory(): string[] {
  try {
    const raw = sessionStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
}

function saveHistory(entries: string[]): void {
  try {
    sessionStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, MAX_HISTORY)));
  } catch {
    /* 隐私模式：历史只保留在本次会话内存里 */
  }
}

/**
 * 指令行 —— 终端样式的输入框。
 *
 * 当前版本**不执行本机命令**（安全策略拦截了任意命令执行）：Enter 只是把这一行
 * 发给当前会话，由 Agent 决定怎么处理。历史存 sessionStorage（关标签页即清），
 * 并提供清空入口；这里不再内置任何「页面动作」或自定义快捷命令。
 */
export function CommandPalette({
  open,
  hasSession,
  workspaceName,
  shellEnabled,
  onClose,
  onSend,
}: CommandPaletteProps) {
  const [value, setValue] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [cursor, setCursor] = useState(-1);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setValue("");
    setCursor(-1);
    setHistory(loadHistory());
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);
  useFocusTrap(panelRef, open);

  if (!open) return null;

  const prompt = shellEnabled
    ? typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent)
      ? "PS>"
      : "$"
    : ">";
  const submit = async () => {
    const command = value.trim();
    if (!command || !hasSession || submitting) return;
    setSubmitting(true);
    let accepted: boolean;
    try {
      accepted = await onSend(shellEnabled ? "$ " + command : command);
    } catch {
      accepted = false;
    } finally {
      setSubmitting(false);
    }
    if (!accepted) return;
    const next = [command, ...history.filter((item) => item !== command)].slice(
      0,
      MAX_HISTORY,
    );
    setHistory(next);
    saveHistory(next);
    onClose();
  };

  const recall = (delta: number) => {
    if (history.length === 0) return;
    const next =
      cursor < 0
        ? 0
        : Math.min(history.length - 1, Math.max(0, cursor + delta));
    setCursor(next);
    setValue(history[next] ?? "");
  };

  return (
    <div className="command-overlay" role="presentation" onClick={onClose}>
      <section
        className="command-panel terminal-panel"
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="终端"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="terminal-head">
          <span className="terminal-title">
            <Icon name="terminal" size={15} /> 终端
          </span>
          <span className="terminal-cwd">{workspaceName ?? "工作区"}</span>
          {history.length > 0 && (
            <button
              className="icon-button"
              onClick={() => {
                setHistory([]);
                saveHistory([]);
              }}
              aria-label="清空命令历史"
              title="清空历史"
            >
              <Icon name="trash" size={14} />
            </button>
          )}
          <button className="icon-button" onClick={onClose} aria-label="关闭终端">
            <Icon name="x" size={15} />
          </button>
        </div>
        <div className="terminal-input-row">
          <span className="terminal-prompt">{prompt}</span>
          <input
            ref={inputRef}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setCursor(-1);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                onClose();
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                recall(1);
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                recall(-1);
              } else if (event.key === "Enter") {
                event.preventDefault();
                void submit();
              }
            }}
            placeholder={
              hasSession
                ? shellEnabled
                  ? "输入命令，Enter 交给 Agent 执行"
                  : "输入消息或命令，Enter 发给 Agent"
                : "先新建或选择会话"
            }
            aria-label="命令"
            spellCheck={false}
            autoComplete="off"
          />
        </div>
        {!hasSession && (
          <p className="terminal-note is-warn">
            还没有会话：先在左侧新建或选择一个会话。
          </p>
        )}
        {shellEnabled ? (
          <p className="terminal-note">
            命令通过本机执行器运行；每次执行都会停下来等你审批。历史只存在本标签页。
          </p>
        ) : (
          <p className="terminal-note">
            当前版本<span className="is-warn">不执行本机命令</span>（未配置本机执行器）：
            Enter 只是把这一行发给当前会话，由 Agent 决定怎么处理。历史只存在本标签页。
          </p>
        )}
        {history.length > 0 && (
          <div className="terminal-history" aria-label="命令历史">
            {history.slice(0, 6).map((item) => (
              <button
                key={item}
                type="button"
                className="terminal-history-item"
                onClick={() => {
                  setValue(item);
                  inputRef.current?.focus();
                }}
              >
                <span className="terminal-prompt">{prompt}</span>
                <span>{item}</span>
              </button>
            ))}
          </div>
        )}
        <div className="command-foot">
          <span>Enter 发送 · ↑↓ 历史 · Esc 关闭</span>
          <span>{shellEnabled ? "本机执行器 · 需审批" : "不执行本机命令"}</span>
        </div>
      </section>
    </div>
  );
}
