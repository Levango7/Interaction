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
  return (
    <section className="approval-card">
      <header>
        <span className="approval-icon">
          <Icon name="shield" size={16} />
        </span>
        <div>
          <span className="eyebrow">Approval required</span>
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
