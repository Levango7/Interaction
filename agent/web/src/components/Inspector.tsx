import type {
  Approval,
  Health,
  Plan,
  Session,
  Task,
  ToolCatalogEntry,
  ToolModeFacts,
  Workspace,
} from "../lib/types.js";
import { isPermissionMode } from "../lib/types.js";
import { deriveCapabilities } from "../lib/capabilities.js";
import type { AppView } from "../lib/ui-types.js";
import { compactPath, statusLabel } from "../lib/format.js";
import { ApprovalCard } from "./ApprovalCard.js";
import { FunctionPanelContent } from "./FunctionPanel.js";
import { Icon, type IconName } from "./Icon.js";
import { InspectorSection } from "./InspectorSection.js";
import { PlanPanel } from "./PlanPanel.js";

interface InspectorProps {
  session: Session | null;
  plan: Plan | null;
  approvals: Approval[];
  health: Health | null;
  projectName?: string | null;
  workspace: Workspace | null;
  tasks: Task[];
  tools: ToolCatalogEntry[];
  activity: string | null;
  mode: "workbench" | "functions";
  onOpenView: (view: AppView) => void;
  open: boolean;
  onClose: () => void;
  onDecision: (id: string, decision: "approve" | "reject") => void;
  onTaskStatus: (id: string, status: Task["status"]) => void;
}

function EmptyBlock({ icon, text }: { icon: IconName; text: string }) {
  return (
    <div className="inspector-empty-block">
      <Icon name={icon} size={15} />
      <span>{text}</span>
    </div>
  );
}

/**
 * 按工具名查内核发布的四档派生事实；索引键用建卡那次的生效模式，
 * 与 ApprovalCard 的 effectiveMode 同源。查不到 / 老行缺字段 → undefined，
 * ApprovalCard 降级为现状外观，不自行重算策略。
 */
function modeFactsForApproval(
  approval: Approval,
  tools: ToolCatalogEntry[],
): ToolModeFacts | undefined {
  if (!isPermissionMode(approval.permissionMode)) return undefined;
  const tool = tools.find((item) => item.name === approval.toolName);
  return tool?.modes[approval.permissionMode];
}

export function Inspector({
  session,
  plan,
  approvals,
  health,
  projectName,
  workspace,
  tasks,
  tools,
  activity,
  mode,
  onOpenView,
  open,
  onClose,
  onDecision,
  onTaskStatus,
}: InspectorProps) {
  const pending = approvals.filter((approval) => approval.status === "pending");
  const todos = tasks.filter((task) => task.status !== "done").slice(0, 6);
  const doing = tasks.filter((task) => task.status === "doing").length;
  const capabilities = deriveCapabilities(health, tools);
  const runningSteps = (plan?.steps ?? [])
    .filter((step) => step.status === "running")
    .slice(0, 4);
  const processes = [
    ...(session?.status === "running"
      ? [
          {
            id: "agent-loop",
            title: "Agent 主循环",
            detail: activity ?? "运行中",
            live: true,
          },
        ]
      : []),
    ...(session?.status === "waiting_approval" || pending.length > 0
      ? [
          {
            id: "approval",
            title: "等待审批",
            detail: pending.length + " 项待处理",
            live: true,
          },
        ]
      : []),
    ...runningSteps.map((step) => ({
      id: "step-" + step.id,
      title: step.title,
      detail: step.note ?? "计划步骤",
      live: true,
    })),
    ...(doing > 0
      ? [
          {
            id: "tasks",
            title: "任务账本",
            detail: doing + " 个进行中",
            live: false,
          },
        ]
      : []),
  ];

  return (
    <>
      <aside
        className={"inspector" + (open ? " is-open" : "")}
        aria-label={mode === "functions" ? "功能面板" : "工作面板"}
      >
        <div className="inspector-scroll">
        <button
          type="button"
          className="icon-button inspector-close"
          onClick={onClose}
          aria-label="关闭工作面板"
          title="关闭工作面板"
        >
          <Icon name="x" size={16} />
        </button>
        {mode === "functions" ? (
          <FunctionPanelContent
            onOpenView={onOpenView}
            capabilities={capabilities}
          />
        ) : (
          <>
        {pending.length > 0 && (
          <InspectorSection
            id="approvals"
            title="需要你确认"
            className="approval-stack"
            trailing={<span className="attention-dot" />}
          >
            {pending.map((approval) => (
              <ApprovalCard
                key={approval.id}
                approval={approval}
                modeFacts={modeFactsForApproval(approval, tools)}
                onDecision={onDecision}
              />
            ))}
          </InspectorSection>
        )}

        <InspectorSection id="todos" title="Todo 列表" count={todos.length}>
          {todos.length === 0 ? (
            <EmptyBlock icon="check" text="当前项目没有待办任务。" />
          ) : (
            <div className="inspector-todos">
              {todos.map((task) => (
                <div key={task.id} className={"inspector-todo status-" + task.status}>
                  <button
                    className="task-check"
                    onClick={() => onTaskStatus(task.id, "done")}
                    aria-label="标记完成"
                  />
                  <span>{task.title}</span>
                  <em>{task.status === "doing" ? "进行中" : "待办"}</em>
                </div>
              ))}
            </div>
          )}
        </InspectorSection>

        <InspectorSection
          id="processes"
          title="后台进程"
          count={processes.length}
        >
          {processes.length === 0 ? (
            <EmptyBlock icon="clock" text="当前没有后台进程。" />
          ) : (
            <div className="process-list">
              {processes.map((process) => (
                <div className="process-row" key={process.id}>
                  <span className={process.live ? "process-dot is-live" : "process-dot"} />
                  <span className="process-copy">
                    <strong>{process.title}</strong>
                    <span>{process.detail}</span>
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="progress-meta">
            <span>{doing} 个进行中任务</span>
            <span>{plan?.steps.length ?? 0} 个计划步骤</span>
          </div>
        </InspectorSection>

        <PlanPanel plan={plan} />

        {/* 子代理与交付物尚无内核事件接线：不在这里渲染固定 0 的假空态。
            等 /api 事件提供可消费的列表后再恢复这两组卡片。 */}

        <InspectorSection
          id="capabilities"
          title="能力状态"
          className="compact-card"
        >
          <div className="capability-list">
            <div>
              <Icon name="search" size={14} />
              <span>联网检索</span>
              <em>{capabilities.webSearch ? "可用" : "未启用"}</em>
            </div>
            <div>
              <Icon name="layers" size={14} />
              <span>记忆系统</span>
              <em>{capabilities.memory ? "可用" : "未启用"}</em>
            </div>
            <div>
              <Icon name="terminal" size={14} />
              <span>本机命令</span>
              <em>{capabilities.shell ? "可用" : "未启用"}</em>
            </div>
            <div>
              <Icon name="user" size={14} />
              <span>子代理</span>
              <em>{capabilities.subagent ? "可用" : "未启用"}</em>
            </div>
            <div>
              <Icon name="layers" size={14} />
              <span>Worktree</span>
              <em>{capabilities.worktree ? "可用" : "未启用"}</em>
            </div>
            <div>
              <Icon name="sparkles" size={14} />
              <span>Skill · 内置工具</span>
              <em>{tools.length} 个工具</em>
            </div>
            <div>
              <Icon name="globe" size={14} />
              <span>MCP</span>
              <em>
                {capabilities.mcpTools.length > 0
                  ? capabilities.mcpTools.length + " 个工具"
                  : "未配置"}
              </em>
            </div>
          </div>
        </InspectorSection>

        <InspectorSection id="context" title="运行上下文">
          <dl className="context-list">
            <div>
              <dt>状态</dt>
              <dd>{session ? statusLabel(session.status) : "未连接"}</dd>
            </div>
            <div>
              <dt>项目</dt>
              <dd>{projectName ?? "—"}</dd>
            </div>
            <div>
              <dt>工作区</dt>
              <dd title={workspace?.root ?? health?.workspace}>
                {workspace?.name ?? compactPath(health?.workspace ?? "—", 26)}
              </dd>
            </div>
            <div>
              <dt>模型</dt>
              <dd>{health?.model.name ?? "—"}</dd>
            </div>
            {pending.length > 0 && (
              <div>
                <dt>审批</dt>
                <dd>{pending.length + " 项待处理"}</dd>
              </div>
            )}
          </dl>
        </InspectorSection>

        <div className="inspector-foot">
          <Icon name="shield" size={14} />
          <span>工具在本地内核执行；写操作默认需要审批。</span>
        </div>
          </>
        )}
        </div>
      </aside>
      {open && <button className="inspector-scrim" onClick={onClose} aria-label="关闭工作面板" />}
    </>
  );
}
