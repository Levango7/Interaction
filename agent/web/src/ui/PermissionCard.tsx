import { useState } from "react";
import { riskTierOf, toolLabel } from "../components/ApprovalCard.js";
import { Icon } from "../components/Icon.js";
import { prettyJson } from "../lib/format.js";
import {
  isPermissionMode,
  PERMISSION_NOTES,
  type Approval,
  type ToolCatalogEntry,
  type ToolModeFacts,
} from "../lib/types.js";

interface PermissionCardProps {
  approval: Approval;
  tools: ToolCatalogEntry[];
  onDecision: (id: string, decision: "approve" | "reject") => Promise<unknown> | unknown;
}

function headlineFor(toolName: string): string {
  switch (toolName) {
    case "workspace_write":
      return "Prism 想写入一个文件";
    case "workspace_edit":
      return "Prism 想修改一个文件";
    case "workspace_move":
      return "Prism 想移动或重命名文件";
    case "workspace_delete":
      return "Prism 想删除文件";
    case "shell_run":
      return "Prism 想在这台电脑上运行命令";
    case "remember":
      return "Prism 想记住一条信息";
    case "forget":
      return "Prism 想删除一条长期记忆";
    case "note_add":
      return "Prism 想保存一条笔记";
    case "spawn_agent":
      return "Prism 想派一个只读辅助代理";
    default:
      return `Prism 想使用「${toolLabel(toolName)}」`;
  }
}

function factsFor(approval: Approval, tools: ToolCatalogEntry[]): ToolModeFacts | undefined {
  if (!isPermissionMode(approval.permissionMode)) return undefined;
  return tools.find((tool) => tool.name === approval.toolName)?.modes[approval.permissionMode];
}

function clipped(text: string, max = 700): string {
  return text.length > max ? text.slice(0, max) + "…" : text;
}

/**
 * Permission is explained in the user's terms first; raw tool names and args stay in details.
 * Risk stays backend-authoritative through the catalog `modes` projection.
 */
export function PermissionCard({ approval, tools, onDecision }: PermissionCardProps) {
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const args =
    approval.args && typeof approval.args === "object" && !Array.isArray(approval.args)
      ? (approval.args as Record<string, unknown>)
      : {};
  const path = typeof args.path === "string" ? args.path : null;
  const command = typeof args.command === "string" ? args.command : null;
  const from = typeof args.from === "string" ? args.from : null;
  const to = typeof args.to === "string" ? args.to : null;
  const memoryText = typeof args.text === "string" ? args.text : null;
  const memoryId = typeof args.id === "string" ? args.id : null;
  const noteTitle = typeof args.title === "string" ? args.title : null;
  const noteContent = typeof args.content === "string" ? args.content : null;
  const facts = factsFor(approval, tools);
  const risk = riskTierOf(facts);
  const effectiveMode = isPermissionMode(approval.permissionMode)
    ? approval.permissionMode
    : null;
  const isDelete = approval.toolName === "workspace_delete";
  const isForget = approval.toolName === "forget";
  const isSpawn = approval.toolName === "spawn_agent";

  const decide = async (decision: "approve" | "reject") => {
    if (busy) return;
    setBusy(decision);
    try {
      await Promise.resolve(onDecision(approval.id, decision));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      className={`pr-permission${risk === "high" ? " is-high" : ""}`}
      aria-label="需要你的许可"
      data-approval-id={approval.id}
    >
      <div className="pr-permission-head">
        <span className="pr-permission-icon" aria-hidden="true">
          <Icon name="shield" size={17} />
        </span>
        <div className="pr-permission-heading">
          <span className="pr-kicker">需要你的许可</span>
          <h3>{headlineFor(approval.toolName)}</h3>
        </div>
        {risk === "high" && (
          <span className="pr-risk-pill" data-risk="high">
            {facts?.blocked ? "当前模式不允许" : "需要确认"}
          </span>
        )}
        {risk === "low" && <span className="pr-risk-pill">该模式免审批</span>}
      </div>

      {path && (
        <div className="pr-target-line">
          <Icon name="file" size={14} />
          <code>{path}</code>
        </div>
      )}
      {from && to && (
        <div className="pr-target-line">
          <Icon name="folder" size={14} />
          <code>{from}</code>
          <span aria-hidden="true">→</span>
          <code>{to}</code>
        </div>
      )}
      {noteTitle && (
        <div className="pr-target-line">
          <Icon name="file" size={14} />
          <span>{noteTitle}</span>
        </div>
      )}
      {command && (
        <div className="pr-command-block">
          <span>要运行的命令</span>
          <pre>{command}</pre>
        </div>
      )}
      {noteContent && <pre className="pr-approval-preview">{clipped(noteContent)}</pre>}
      {memoryText && (
        <div className="pr-memory-block">
          {isForget && <span>将删除这条记忆</span>}
          <p>{clipped(memoryText)}</p>
        </div>
      )}
      {isDelete && (
        <p className="pr-warning" role="note">
          删除后不会进入回收站；文件夹里的内容也会一起删除。
        </p>
      )}
      {isForget && !memoryText && memoryId && (
        <p className="pr-warning" role="note">
          Prism 没有拿到这条记忆的内容，无法在这里预览。拒绝会更安全。
        </p>
      )}
      {isSpawn && (
        <p className="pr-warning subtle" role="note">
          这个辅助代理只能读取文件，不能修改文件或运行命令。
        </p>
      )}
      {effectiveMode && effectiveMode !== "ask" && (
        <p className="pr-mode-note">
          本次运行实际生效：{PERMISSION_NOTES[effectiveMode]}
        </p>
      )}

      <details className="pr-approval-details">
        <summary>查看技术细节</summary>
        <div className="pr-approval-details-body">
          <span>
            工具：<code>{approval.toolName}</code>
          </span>
          <pre>{prettyJson(approval.args)}</pre>
        </div>
      </details>

      <div className="pr-permission-actions">
        <button
          type="button"
          className="pr-button pr-button-quiet"
          disabled={busy !== null}
          onClick={() => void decide("reject")}
        >
          {busy === "reject" ? "正在拒绝…" : "拒绝"}
        </button>
        <button
          type="button"
          className="pr-button pr-button-primary"
          disabled={busy !== null}
          onClick={() => void decide("approve")}
        >
          <Icon name="check" size={15} />
          {busy === "approve" ? "正在允许…" : "允许执行"}
        </button>
      </div>
    </section>
  );
}
