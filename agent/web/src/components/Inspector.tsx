import type {
  Approval,
  Health,
  Plan,
  Session,
  Task,
  Workspace,
} from "../lib/types.js";
import type { AppView } from "../lib/ui-types.js";
import { compactPath, statusLabel } from "../lib/format.js";
import { ApprovalCard } from "./ApprovalCard.js";
import { FunctionPanelContent } from "./FunctionPanel.js";
import { Icon, type IconName } from "./Icon.js";
import { PlanPanel } from "./PlanPanel.js";

interface InspectorProps {
  session: Session | null;
  plan: Plan | null;
  approvals: Approval[];
  health: Health | null;
  projectName?: string | null;
  workspace: Workspace | null;
  tasks: Task[];
  tools: Array<{ name: string; description: string; requiresApproval: boolean }>;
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
  const webTool = tools.find((tool) => tool.name.includes("web"));
  const memoryTool = tools.find((tool) => tool.name.includes("remember"));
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
      <aside className={"inspector" + (open ? " is-open" : "")}>
        <div className="inspector-scroll">
        {mode === "functions" ? (
          <FunctionPanelContent onOpenView={onOpenView} />
        ) : (
          <>
        {pending.length > 0 && (
          <section className="inspector-card approval-stack">
            <header className="inspector-card-head">
              <div>
                <span className="eyebrow">待处理</span>
                <h3>需要你确认</h3>
              </div>
              <span className="attention-dot" />
            </header>
            {pending.map((approval) => (
              <ApprovalCard
                key={approval.id}
                approval={approval}
                onDecision={onDecision}
              />
            ))}
          </section>
        )}

        <section className="inspector-card">
          <header className="inspector-card-head">
            <div>
              <span className="eyebrow">待办</span>
              <h3>Todo 列表</h3>
            </div>
            <span className="plan-count">{todos.length}</span>
          </header>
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
        </section>

        <section className="inspector-card">
          <header className="inspector-card-head">
            <div>
              <span className="eyebrow">进程</span>
              <h3>后台进程</h3>
            </div>
            <span className="plan-count">{processes.length}</span>
          </header>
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
        </section>

        <PlanPanel plan={plan} />

        <section className="inspector-card">
          <header className="inspector-card-head">
            <div>
              <span className="eyebrow">代理</span>
              <h3>子代理</h3>
            </div>
            <span className="plan-count">0</span>
          </header>
          <EmptyBlock icon="layers" text="多代理编排尚未启用。" />
        </section>

        <section className="inspector-card">
          <header className="inspector-card-head">
            <div>
              <span className="eyebrow">产物</span>
              <h3>交付物</h3>
            </div>
            <span className="plan-count">0</span>
          </header>
          <EmptyBlock icon="file" text="暂无产物；工具写入后会出现在这里。" />
        </section>

        <section className="inspector-card compact-card">
          <header className="inspector-card-head">
            <div>
              <span className="eyebrow">能力</span>
              <h3>检索 · 记忆 · Skill · MCP</h3>
            </div>
          </header>
          <div className="capability-list">
            <div>
              <Icon name="search" size={14} />
              <span>检索网页</span>
              <em>{webTool ? "可用" : "未启用"}</em>
            </div>
            <div>
              <Icon name="layers" size={14} />
              <span>记忆系统</span>
              <em>{memoryTool ? "可用" : "未启用"}</em>
            </div>
            <div>
              <Icon name="sparkles" size={14} />
              <span>Skill</span>
              <em>{tools.length} 个内置工具</em>
            </div>
            <div>
              <Icon name="terminal" size={14} />
              <span>MCP</span>
              <em>未配置</em>
            </div>
          </div>
        </section>

        <section className="inspector-card">
          <header className="inspector-card-head">
            <div>
              <span className="eyebrow">上下文</span>
              <h3>运行上下文</h3>
            </div>
          </header>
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
            <div>
              <dt>审批</dt>
              <dd>{pending.length === 0 ? "无待处理" : pending.length + " 项待处理"}</dd>
            </div>
          </dl>
        </section>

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
