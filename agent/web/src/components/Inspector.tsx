import type {
  Approval,
  Health,
  Plan,
  Session,
  Task,
  Workspace,
} from "../lib/types.js";
import { compactPath, statusLabel } from "../lib/format.js";
import { ApprovalCard } from "./ApprovalCard.js";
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
  open: boolean;
  onClose: () => void;
  onCollapse: () => void;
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
  open,
  onClose,
  onCollapse,
  onDecision,
  onTaskStatus,
}: InspectorProps) {
  const pending = approvals.filter((approval) => approval.status === "pending");
  const todos = tasks.filter((task) => task.status !== "done").slice(0, 6);
  const doing = tasks.filter((task) => task.status === "doing").length;
  const webTool = tools.find((tool) => tool.name.includes("web"));
  const memoryTool = tools.find((tool) => tool.name.includes("remember"));

  return (
    <>
      <aside className={"inspector" + (open ? " is-open" : "")}>
        <div className="inspector-head">
          <div>
            <span className="eyebrow">Workbench</span>
            <h2>工作面板</h2>
          </div>
          <div className="inspector-head-actions">
            <button className="icon-button inspector-collapse" onClick={onCollapse} aria-label="收起工作面板">
              <Icon name="chevron" />
            </button>
            <button className="icon-button inspector-close" onClick={onClose} aria-label="关闭工作面板">
              <Icon name="x" />
            </button>
          </div>
        </div>

        <div className="inspector-scroll">
        {pending.length > 0 && (
          <section className="inspector-card approval-stack">
            <header className="inspector-card-head">
              <div>
                <span className="eyebrow">Waiting</span>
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
              <span className="eyebrow">Todo</span>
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
              <span className="eyebrow">Progress</span>
              <h3>后台进度</h3>
            </div>
            {activity && <span className="activity-orbit small" />}
          </header>
          <div className="progress-line">
            <span className={activity ? "is-live" : ""}>
              {activity ?? (session ? statusLabel(session.status) : "空闲")}
            </span>
          </div>
          <div className="progress-meta">
            <span>{doing} 个进行中</span>
            <span>{plan?.steps.length ?? 0} 个计划步骤</span>
          </div>
        </section>

        <PlanPanel plan={plan} />

        <section className="inspector-card">
          <header className="inspector-card-head">
            <div>
              <span className="eyebrow">Agents</span>
              <h3>子代理</h3>
            </div>
            <span className="plan-count">0</span>
          </header>
          <EmptyBlock icon="layers" text="多代理编排尚未启用。" />
        </section>

        <section className="inspector-card">
          <header className="inspector-card-head">
            <div>
              <span className="eyebrow">Artifacts</span>
              <h3>交付物</h3>
            </div>
            <span className="plan-count">0</span>
          </header>
          <EmptyBlock icon="file" text="暂无产物；工具写入后会出现在这里。" />
        </section>

        <section className="inspector-card compact-card">
          <header className="inspector-card-head">
            <div>
              <span className="eyebrow">Capabilities</span>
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
              <span className="eyebrow">Context</span>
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
        </div>
      </aside>
      {open && <button className="inspector-scrim" onClick={onClose} aria-label="关闭工作面板" />}
    </>
  );
}
