import { useState } from "react";
import { Icon } from "../components/Icon.js";
import type { WorkspaceChange, WorkspaceChangeTool } from "../lib/types.js";

const MAX_DIFF_LINES = 300;

const TOOL_LABELS: Record<WorkspaceChangeTool, string> = {
  workspace_write: "写入",
  workspace_edit: "编辑",
  workspace_move: "移动",
  workspace_delete: "删除",
};

export interface DiffLine {
  kind: "add" | "del" | "ctx";
  text: string;
}

export interface ChangeDiff {
  lines: DiffLine[];
  note: string | null;
  truncated: boolean;
}

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  return text.split(/\r?\n/);
}

function capLines(lines: DiffLine[]): ChangeDiff {
  if (lines.length <= MAX_DIFF_LINES) {
    return { lines, note: null, truncated: false };
  }
  return {
    lines: lines.slice(0, MAX_DIFF_LINES),
    note: null,
    truncated: true,
  };
}

/**
 * 把一条变更转成可渲染的行级差异：先去掉公共前后缀，中间按「删旧行 → 加新行」
 * 展示（等价于单块 unified diff，不引入额外依赖）。move/delete 只给说明。
 */
export function buildChangeDiff(change: WorkspaceChange): ChangeDiff {
  if (change.tool === "workspace_move") {
    return {
      lines: [],
      note:
        "已从 " +
        (change.fromPath ?? "?") +
        " 移动到 " +
        change.path +
        (change.existedBefore
          ? "（覆盖了原目标；撤销会同时恢复被覆盖的内容）"
          : ""),
      truncated: false,
    };
  }
  if (change.tool === "workspace_delete") {
    if (change.beforeText === null) {
      return {
        lines: [],
        note: "目录或非文本文件：已移入回收站，可撤销恢复。",
        truncated: false,
      };
    }
    return capLines(
      splitLines(change.beforeText).map((text) => ({ kind: "del", text })),
    );
  }
  if (change.afterText === null) {
    return {
      lines: [],
      note: "无法显示差异（当前内容不是文本或超过大小上限）。",
      truncated: false,
    };
  }
  if (!change.existedBefore && change.beforeText === null) {
    return capLines(
      splitLines(change.afterText).map((text) => ({ kind: "add", text })),
    );
  }
  if (change.beforeText === null) {
    return {
      lines: [],
      note: "无法显示差异（修改前的内容不是文本或超过大小上限）。",
      truncated: false,
    };
  }
  const before = splitLines(change.beforeText);
  const after = splitLines(change.afterText);
  let prefix = 0;
  while (
    prefix < before.length &&
    prefix < after.length &&
    before[prefix] === after[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const lines: DiffLine[] = [];
  for (let i = 0; i < prefix; i += 1) {
    lines.push({ kind: "ctx", text: before[i] ?? "" });
  }
  for (let i = prefix; i < before.length - suffix; i += 1) {
    lines.push({ kind: "del", text: before[i] ?? "" });
  }
  for (let i = prefix; i < after.length - suffix; i += 1) {
    lines.push({ kind: "add", text: after[i] ?? "" });
  }
  for (let i = before.length - suffix; i < before.length; i += 1) {
    lines.push({ kind: "ctx", text: before[i] ?? "" });
  }
  const capped = capLines(lines);
  if (!capped.note && lines.every((line) => line.kind === "ctx")) {
    capped.note = "文件内容没有变化。";
  }
  return capped;
}

export interface ChangesPanelProps {
  changes: WorkspaceChange[];
  running: boolean;
  onRevert: (changeId: string) => Promise<boolean>;
}

export function ChangesPanel({ changes, running, onRevert }: ChangesPanelProps) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  if (changes.length === 0) return null;
  const revertedCount = changes.filter((change) => change.revertedAt !== null).length;
  const activeCount = changes.length - revertedCount;

  async function handleRevert(changeId: string): Promise<void> {
    setPendingId(changeId);
    try {
      await onRevert(changeId);
    } finally {
      setPendingId(null);
    }
  }

  return (
    <section
      className="pr-changes"
      data-testid="workspace-changes"
      aria-label="文件变更"
    >
      <header className="pr-changes-head">
        <div className="pr-changes-heading">
          <span className="pr-changes-title">
            <Icon name="file" size={14} />
            文件变更
          </span>
          <span className="pr-changes-count">
            {changes.length} 项{revertedCount > 0 ? ` · 已撤销 ${revertedCount}` : ""}
          </span>
        </div>
        <span className="pr-changes-hint">
          {activeCount > 0
            ? "Prism 写入的修改可在此查看差异并撤销"
            : "本会话的修改均已撤销"}
        </span>
      </header>
      <div className="pr-changes-list">
        {changes.map((change) => {
          const reverted = change.revertedAt !== null;
          const diff = buildChangeDiff(change);
          const label = TOOL_LABELS[change.tool] ?? change.tool;
          const displayPath =
            change.tool === "workspace_move" && change.fromPath
              ? change.fromPath + " → " + change.path
              : change.path;
          return (
            <details
              key={change.id}
              className={"pr-change" + (reverted ? " is-reverted" : "")}
              data-testid="workspace-change"
            >
              <summary>
                <span className={"pr-change-kind kind-" + change.tool}>{label}</span>
                <code className="pr-change-path">{displayPath}</code>
                {reverted && <span className="pr-change-reverted">已撤销</span>}
                <span className="pr-change-chevron" aria-hidden="true">
                  <Icon name="chevron" size={12} />
                </span>
              </summary>
              <div className="pr-change-body">
                {diff.lines.length > 0 && (
                  <pre className="pr-change-diff" aria-label="变更差异">
                    {diff.lines.map((line, index) => (
                      <span key={index} className={"pr-diff-" + line.kind}>
                        {line.kind === "add" ? "+ " : line.kind === "del" ? "- " : "  "}
                        {line.text}
                        {"\n"}
                      </span>
                    ))}
                  </pre>
                )}
                {diff.note && <p className="pr-change-note">{diff.note}</p>}
                {diff.truncated && (
                  <p className="pr-change-note">
                    差异较大，仅显示前 {MAX_DIFF_LINES} 行。
                  </p>
                )}
                <div className="pr-change-actions">
                  {reverted ? (
                    <span className="pr-change-done">已恢复到此修改之前的状态</span>
                  ) : (
                    <button
                      type="button"
                      className="pr-button pr-button-small"
                      disabled={running || pendingId !== null}
                      title={running ? "运行中不可撤销" : undefined}
                      onClick={() => void handleRevert(change.id)}
                    >
                      {pendingId === change.id
                        ? "正在撤销…"
                        : running
                          ? "运行中不可撤销"
                          : "撤销此修改"}
                    </button>
                  )}
                </div>
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}
