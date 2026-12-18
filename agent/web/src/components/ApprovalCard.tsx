import { isPermissionMode, PERMISSION_NOTES } from "../lib/types.js";
import type { Approval, ToolModeFacts } from "../lib/types.js";
import { prettyJson } from "../lib/format.js";
import { Icon } from "./Icon.js";

interface ApprovalCardProps {
  approval: Approval;
  /** 内核发布的四档派生事实（按建卡模式索引）；缺省时降级为现状外观。 */
  modeFacts?: ToolModeFacts;
  onDecision: (id: string, decision: "approve" | "reject") => void;
}

const labels: Record<string, string> = {
  workspace_write: "写入文件",
  workspace_edit: "精确编辑文件",
  workspace_move: "移动或重命名",
  workspace_delete: "删除文件或目录",
  workspace_list: "浏览工作区",
  workspace_read: "读取文件",
  plan_set: "更新计划",
  shell_run: "运行本机命令",
  remember: "写入长期记忆",
  forget: "删除长期记忆",
  note_add: "保存笔记",
  git_worktree_add: "创建工作树",
  git_worktree_remove: "移除工作树",
  spawn_agent: "派生只读子代理",
};

export function toolLabel(name: string): string {
  if (name.startsWith("mcp_")) return "MCP 外部工具";
  return labels[name] ?? name;
}

/**
 * 风险档由内核发布的 modes 派生事实决定，前端不维护工具名白名单、不重算策略。
 * - 高风险：该模式下被禁止执行（blocked）或仍需审批（approvalRequired）；
 *   blocked 更醒目——它表示该模式根本不允许执行却仍出现待审批卡。
 * - 低风险：该模式下免审批且对模型可见（approvalRequired===false && visible）。
 * - 其余（含 modeFacts 缺失）：不定档，降级为现状外观。
 */
export type RiskTier = "high" | "low" | null;

export function riskTierOf(modeFacts: ToolModeFacts | undefined): RiskTier {
  if (!modeFacts) return null;
  if (modeFacts.blocked || modeFacts.approvalRequired) return "high";
  if (!modeFacts.approvalRequired && modeFacts.visible) return "low";
  return null;
}

export function ApprovalCard({ approval, onDecision, modeFacts }: ApprovalCardProps) {
  const args =
    approval.args && typeof approval.args === "object" && !Array.isArray(approval.args)
      ? (approval.args as Record<string, unknown>)
      : {};
  const path = typeof args.path === "string" ? args.path : null;
  const command = typeof args.command === "string" ? args.command : null;
  const memoryId = typeof args.id === "string" ? args.id : null;
  const from = typeof args.from === "string" ? args.from : null;
  const to = typeof args.to === "string" ? args.to : null;
  const worktreeName = typeof args.name === "string" ? args.name : null;
  const noteTitle = typeof args.title === "string" ? args.title : null;
  const noteContent = typeof args.content === "string" ? args.content : null;
  const memoryText = typeof args.text === "string" ? args.text : null;
  const isForget = approval.toolName === "forget";
  const isSpawnAgent = approval.toolName === "spawn_agent";
  const isDelete = approval.toolName === "workspace_delete";
  const previewText = (text: string) =>
    text.length > 600 ? text.slice(0, 600) + "…" : text;
  /* ask 就是「需要审批」的默认语义，不额外提示；其余三档说明为何仍停在审批。 */
  const effectiveMode = isPermissionMode(approval.permissionMode)
    ? approval.permissionMode
    : null;
  const riskTier = riskTierOf(modeFacts);
  const riskClass =
    riskTier === "high"
      ? " approval-risk-high"
      : riskTier === "low"
        ? " approval-risk-low"
        : "";
  return (
    <section className={"approval-card" + riskClass}>
      <header>
        <span className="approval-icon">
          <Icon name="shield" size={16} />
        </span>
        <div>
          <div className="approval-heading-row">
            <span className="eyebrow">需要审批</span>
            {riskTier === "high" && (
              <span className="approval-risk-badge" data-risk="high">
                {modeFacts?.blocked ? "该模式禁止执行" : "该模式需审批"}
              </span>
            )}
            {riskTier === "low" && (
              <span className="approval-risk-badge" data-risk="low">
                该模式免审批
              </span>
            )}
            {effectiveMode && effectiveMode !== "ask" && (
              <span className="approval-mode-note">
                {"本次运行实际生效：" + PERMISSION_NOTES[effectiveMode]}
              </span>
            )}
          </div>
          <h3>{toolLabel(approval.toolName)}</h3>
          <span className="approval-tool-name">{approval.toolName}</span>
        </div>
      </header>
      {path && (
        <div className="approval-target">
          <Icon name="file" size={14} />
          <code>{path}</code>
        </div>
      )}
      {from && to && (
        <div className="approval-target">
          <Icon name="file" size={14} />
          <code>{from} → {to}</code>
        </div>
      )}
      {worktreeName && (
        <div className="approval-target">
          <Icon name="layers" size={14} />
          <code>{worktreeName}</code>
        </div>
      )}
      {noteTitle && (
        <div className="approval-target">
          <Icon name="file" size={14} />
          <code>{noteTitle}</code>
        </div>
      )}
      {command && (
        <div className="approval-command">
          <span>将运行</span>
          <pre>{command}</pre>
        </div>
      )}
      {noteContent && <pre className="approval-preview">{previewText(noteContent)}</pre>}
      {isForget && memoryText && (
        <div className="approval-target">
          <Icon name="trash" size={14} />
          <span>将删除这条记忆{memoryId ? "（" + memoryId + "）" : ""}</span>
        </div>
      )}
      {memoryText && <pre className="approval-preview">{previewText(memoryText)}</pre>}
      {isDelete && (
        <div className="approval-warning" role="note">
          删除不可撤销，且没有回收站；目录删除会连同其内容一起删除。
        </div>
      )}
      {isForget && !memoryText && memoryId && (
        <div className="approval-warning" role="note">
          当前审批只拿到记忆 ID，无法预览将删除的内容。拒绝是更安全的默认操作。
        </div>
      )}
      {isSpawnAgent && (
        <p className="approval-note">
          会派生一个只读子代理：只能读文件，不能修改文件，也不能运行命令。
        </p>
      )}
      <details className="approval-args">
        <summary>查看参数</summary>
        <pre>{prettyJson(approval.args)}</pre>
      </details>
      <div className="approval-actions">
        <button
          className="button subtle"
          onClick={() => onDecision(approval.id, "reject")}
        >
          拒绝
        </button>
        <button
          className="button primary"
          onClick={() => onDecision(approval.id, "approve")}
        >
          <Icon name="check" size={15} />
          允许执行
        </button>
      </div>
    </section>
  );
}
