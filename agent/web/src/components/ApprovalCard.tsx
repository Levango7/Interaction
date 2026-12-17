import { isPermissionMode, PERMISSION_NOTES } from "../lib/types.js";
import type { Approval } from "../lib/types.js";
import { prettyJson } from "../lib/format.js";
import { Icon } from "./Icon.js";

interface ApprovalCardProps {
  approval: Approval;
  onDecision: (id: string, decision: "approve" | "reject") => void;
}

const labels: Record<string, string> = {
  workspace_write: "写入文件",
  workspace_list: "浏览工作区",
  workspace_read: "读取文件",
  plan_set: "更新计划",
};

export function ApprovalCard({ approval, onDecision }: ApprovalCardProps) {
  const args = approval.args as Record<string, unknown>;
  const path = typeof args.path === "string" ? args.path : null;
  /* ask 就是「需要审批」的默认语义，不额外提示；其余三档说明为何仍停在审批。 */
  const effectiveMode = isPermissionMode(approval.permissionMode)
    ? approval.permissionMode
    : null;
  return (
    <section className="approval-card">
      <header>
        <span className="approval-icon">
          <Icon name="shield" size={16} />
        </span>
        <div>
          <div className="approval-heading-row">
            <span className="eyebrow">需要审批</span>
            {effectiveMode && effectiveMode !== "ask" && (
              <span className="approval-mode-note">
                {"本次运行实际生效：" + PERMISSION_NOTES[effectiveMode]}
              </span>
            )}
          </div>
          <h3>{labels[approval.toolName] ?? approval.toolName}</h3>
        </div>
      </header>
      {path && (
        <div className="approval-target">
          <Icon name="file" size={14} />
          <code>{path}</code>
        </div>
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
