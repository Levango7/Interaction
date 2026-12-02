import { useState } from "react";
import type { Task } from "../lib/types.js";
import { Icon } from "./Icon.js";

interface TasksViewProps {
  tasks: Task[];
  scheduled?: boolean;
  onAdd: (title: string, scheduleAt?: number | null) => Promise<Task | null>;
  onStatus: (id: string, status: Task["status"]) => void;
  onRemove: (id: string) => void;
}

const statusLabels: Record<Task["status"], string> = {
  todo: "待办",
  doing: "进行中",
  done: "完成",
};

export function TasksView({
  tasks,
  scheduled = false,
  onAdd,
  onStatus,
  onRemove,
}: TasksViewProps) {
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const visible = scheduled
    ? tasks.filter((task) => task.scheduleAt !== null)
    : tasks;

  const submit = async () => {
    if (!title.trim() || busy) return;
    if (scheduled && !when) return;
    setBusy(true);
    const scheduleAt = scheduled ? new Date(when).getTime() : null;
    const created = await onAdd(title.trim(), scheduleAt);
    if (created) {
      setTitle("");
      setWhen("");
    }
    setBusy(false);
  };

  return (
    <section className="content-view">
      <header className="view-head">
        <div>
          <span className="eyebrow">{scheduled ? "计划任务" : "任务账本"}</span>
          <h1>{scheduled ? "定时任务" : "任务"}</h1>
          <p>
            {scheduled
              ? "按计划时间排列；当前版本只做任务登记，不自动执行调度。"
              : "当前项目的待办与进行中事项；完成状态会同步到任务控制台。"}
          </p>
        </div>
        <div className="view-stat">
          <strong>{visible.length}</strong>
          <span>{scheduled ? "已排期" : "全部任务"}</span>
        </div>
      </header>

      <div className="task-composer">
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={scheduled ? "定时任务标题" : "新任务标题"}
          onKeyDown={(event) => {
            if (event.key === "Enter") void submit();
          }}
        />
        {scheduled && (
          <input
            type="datetime-local"
            value={when}
            onChange={(event) => setWhen(event.target.value)}
            aria-label="计划时间"
          />
        )}
        <button className="button primary" onClick={() => void submit()} disabled={busy}>
          <Icon name="plus" size={14} />
          添加
        </button>
      </div>

      <div className="task-list">
        {visible.map((task) => (
          <article key={task.id} className={"task-row status-" + task.status}>
            <button
              className="task-check"
              onClick={() =>
                onStatus(task.id, task.status === "done" ? "todo" : "done")
              }
              aria-label={task.status === "done" ? "标记未完成" : "标记完成"}
            >
              {task.status === "done" ? <Icon name="check" size={13} /> : null}
            </button>
            <div className="task-copy">
              <strong>{task.title}</strong>
              <span>
                {statusLabels[task.status]}
                {task.scheduleAt
                  ? " · " + new Date(task.scheduleAt).toLocaleString("zh-CN")
                  : ""}
              </span>
            </div>
            <select
              className="task-status-select"
              value={task.status}
              onChange={(event) =>
                onStatus(task.id, event.target.value as Task["status"])
              }
              aria-label="任务状态"
            >
              <option value="todo">待办</option>
              <option value="doing">进行中</option>
              <option value="done">完成</option>
            </select>
            <button
              className="icon-button task-delete"
              onClick={() => onRemove(task.id)}
              aria-label="删除任务"
            >
              <Icon name="trash" size={14} />
            </button>
          </article>
        ))}
        {visible.length === 0 && (
          <div className="view-empty">
            <Icon name={scheduled ? "clock" : "check"} size={22} />
            <p>
              {scheduled
                ? "还没有定时任务。先添加一个。"
                : "还没有任务。可以从下面的模板开始。"}
            </p>
            {!scheduled && (
              <div className="task-templates">
                {[
                  "梳理当前工作区",
                  "生成一份执行计划",
                  "补一条端到端冒烟测试",
                ].map((template) => (
                  <button
                    key={template}
                    className="task-template"
                    onClick={() => setTitle(template)}
                  >
                    <Icon name="plus" size={12} />
                    {template}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
