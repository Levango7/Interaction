import { useState } from "react";
import { Icon } from "../components/Icon.js";
import { compactPath } from "../lib/format.js";
import type {
  Approval,
  ChatMessage,
  Health,
  Plan,
  Workspace,
} from "../lib/types.js";
import { deriveFileTouches, planProgress, PERMISSION_LABELS } from "./derive.js";
import { FilePreviewDialog } from "./FilePreview.js";

interface RightRailProps {
  plan: Plan | null;
  activity: string | null;
  running: boolean;
  approvals: Approval[];
  messages: ChatMessage[];
  health: Health | null;
  workspace: Workspace | null;
  permissionMode: keyof typeof PERMISSION_LABELS;
  effectivePermissionMode: keyof typeof PERMISSION_LABELS | null;
  onClose: () => void;
  onViewApprovals: () => void;
}

function stepText(status: string): string {
  if (status === "done") return "已完成";
  if (status === "running") return "进行中";
  if (status === "failed") return "未完成";
  return "等待中";
}

export function RightRail({
  plan,
  activity,
  running,
  approvals,
  messages,
  health,
  workspace,
  permissionMode,
  effectivePermissionMode,
  onClose,
  onViewApprovals,
}: RightRailProps) {
  const progress = planProgress(plan);
  const touches = deriveFileTouches(messages);
  const pending = approvals.filter((approval) => approval.status === "pending");
  const [previewPath, setPreviewPath] = useState<string | null>(null);

  return (
    <aside className="pr-rail" aria-label="执行现场">
      <header className="pr-rail-head">
        <div>
          <span className="pr-kicker">执行现场</span>
          <h2>进度与产出</h2>
        </div>
        <button
          type="button"
          className="pr-icon-btn"
          aria-label="关闭执行现场"
          title="关闭执行现场"
          onClick={onClose}
        >
          <Icon name="x" size={17} />
        </button>
      </header>

      <div className="pr-rail-scroll">
        {(running || activity) && (
          <section className="pr-rail-live" aria-live="polite">
            <span className="pr-live-dot" aria-hidden="true" />
            <div>
              <strong>{running ? "Prism 正在处理" : "最近的状态"}</strong>
              <span>{activity ?? "正在整理下一步…"}</span>
            </div>
          </section>
        )}

        {pending.length > 0 && (
          <section className="pr-rail-callout">
            <span className="pr-rail-callout-icon">
              <Icon name="shield" size={16} />
            </span>
            <div>
              <strong>{pending.length} 项操作等你确认</strong>
              <p>Prism 会停在这里，直到你允许或拒绝。</p>
            </div>
            <button type="button" className="pr-text-btn" onClick={onViewApprovals}>
              查看
            </button>
          </section>
        )}

        <section className="pr-rail-section">
          <div className="pr-rail-section-head">
            <h3>计划</h3>
            {progress.total > 0 && (
              <span className="pr-rail-section-meta">
                {progress.done}/{progress.total} 步
              </span>
            )}
          </div>
          {progress.total > 0 && (
            <div className="pr-progress" aria-hidden="true">
              <span style={{ width: `${progress.percent}%` }} />
            </div>
          )}
          {plan && plan.steps.length > 0 ? (
            <ol className="pr-plan-list">
              {plan.steps.map((step) => (
                <li key={step.id} className={"pr-plan-step is-" + step.status}>
                  <span className="pr-plan-step-marker" aria-hidden="true">
                    {step.status === "done" ? (
                      <Icon name="check" size={12} />
                    ) : step.status === "failed" ? (
                      <Icon name="x" size={12} />
                    ) : step.status === "running" ? (
                      <span className="pr-step-pulse" />
                    ) : (
                      <span className="pr-step-dot" />
                    )}
                  </span>
                  <span className="pr-plan-step-body">
                    <strong>{step.title}</strong>
                    {step.note && <span>{step.note}</span>}
                    {step.doneWhen && <span>完成条件：{step.doneWhen}</span>}
                    {step.status === "done" && !step.doneWhen && (
                      <span>未声明完成条件</span>
                    )}
                    {step.status === "done" &&
                      step.evidence &&
                      step.evidence.length > 0 && (
                        <span>
                          证据：
                          {step.evidence
                            .map((item) =>
                              item.detail
                                ? item.tool + "(" + item.detail + ")"
                                : item.tool,
                            )
                            .join(" · ")}
                        </span>
                      )}
                    {step.status === "done" && step.evidenceMissing && (
                      <span>无工具证据（模型自称完成）</span>
                    )}
                  </span>
                  <span className="pr-plan-step-state">{stepText(step.status)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="pr-rail-empty">
              还没有形成计划。你也可以直接让 Prism 先拆步骤，再开始动手。
            </p>
          )}
        </section>

        <section className="pr-rail-section">
          <div className="pr-rail-section-head">
            <h3>本对话的文件改动</h3>
            {touches.length > 0 && (
              <span className="pr-rail-section-meta">{touches.length} 个</span>
            )}
          </div>
          {touches.length > 0 ? (
            <ul className="pr-touch-list">
              {touches.map((touch) => {
                const body = (
                  <>
                    <span className="pr-touch-icon">
                      <Icon name="file" size={14} />
                    </span>
                    <code title={touch.path}>{compactPath(touch.path, 34)}</code>
                    <span className={"pr-touch-action is-" + touch.action}>{touch.action}</span>
                  </>
                );
                return (
                  <li key={touch.path}>
                    {touch.action === "删除" ? (
                      <div className="pr-touch-row is-static">{body}</div>
                    ) : (
                      <button
                        type="button"
                        className="pr-touch-row"
                        aria-label={"预览 " + touch.path}
                        title="打开只读预览"
                        onClick={() => setPreviewPath(touch.path)}
                      >
                        {body}
                        <Icon name="chevron" size={12} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="pr-rail-empty">还没有改动任何文件。写入或修改前都会先征求你的同意。</p>
          )}
        </section>

        <details className="pr-rail-advanced">
          <summary>技术与运行信息</summary>
          <dl>
            <div>
              <dt>当前模型</dt>
              <dd>{health?.model.name ?? "未连接"}</dd>
            </div>
            <div>
              <dt>许可方式</dt>
              <dd>
                {PERMISSION_LABELS[effectivePermissionMode ?? permissionMode]}
                {effectivePermissionMode && effectivePermissionMode !== permissionMode
                  ? "（本次运行）"
                  : ""}
              </dd>
            </div>
            <div>
              <dt>工作文件夹</dt>
              <dd title={workspace?.root}>{workspace?.name ?? workspace?.root ?? "未选择"}</dd>
            </div>
            <div>
              <dt>本地内核</dt>
              <dd>v{health?.version ?? "—"} · 运行在本机</dd>
            </div>
            {effectivePermissionMode && effectivePermissionMode !== permissionMode && (
              <div>
                <dt>会话默认许可</dt>
                <dd>{PERMISSION_LABELS[permissionMode]}</dd>
              </div>
            )}
          </dl>
        </details>
      </div>

      <footer className="pr-rail-foot">
        <Icon name="shield" size={13} />
        <span>写操作默认需要你确认；拒绝后不会执行。</span>
      </footer>
      <FilePreviewDialog
        workspace={workspace}
        path={previewPath}
        onClose={() => setPreviewPath(null)}
      />
    </aside>
  );
}
