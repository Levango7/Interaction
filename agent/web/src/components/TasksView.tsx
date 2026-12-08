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

const filterKeys = ["all", "todo", "doing", "done"] as const;
type FilterKey = (typeof filterKeys)[number];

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
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<FilterKey>("all");
  const visible = scheduled
    ? tasks.filter((task) => task.scheduleAt !== null)
    : tasks;
  const filtered = visible.filter(
    (task) => filter === "all" || task.status === filter,
  );
  const countFor = (key: FilterKey) =>
    key === "all"
      ? visible.length
      : visible.filter((task) => task.status === key).length;

  const submit = async () => {
    if (!title.trim() || busy) return;
    if (scheduled && !when) return;
    setBusy(true);
    const scheduleAt = scheduled ? new Date(when).getTime() : null;
    const created = await onAdd(title.trim(), scheduleAt);
    if (created) {
      setTitle("");
      setWhen("");
      setCreating(false);
    }
    setBusy(false);
  };

  return (
    <section className="content-view">
      <header className="view-head">
        <div>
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

      <div className="task-toolbar">
        <div className="task-filters" role="group" aria-label="任务筛选">
          {filterKeys.map((key) => (
            <button
              key={key}
              type="button"
              className={"task-filter" + (filter === key ? " is-active" : "")}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {key === "all" ? "全部" : statusLabels[key]}
              <em>{countFor(key)}</em>
            </button>
          ))}
        </div>
        <button
          className="button primary"
          onClick={() => setCreating((value) => !value)}
        >
          <Icon name={creating ? "x" : "plus"} size={14} />
          {creating ? "取消" : "新建任务"}
        </button>
      </div>

      {creating && (
        <div className="task-composer">
          <input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={scheduled ? "定时任务标题" : "任务标题"}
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
          <button
            className="button primary"
            onClick={() => void submit()}
            disabled={busy}
          >
            <Icon name="plus" size={14} />
            添加
          </button>
        </div>
      )}

      <div className="task-list">
        {filtered.map((task) => (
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
        {filtered.length === 0 && (
          <div className="task-empty">
            <span className="task-empty-icon">
              <Icon name={scheduled ? "clock" : "check"} size={16} />
            </span>
            <div className="task-empty-copy">
              <strong>
                {filter === "all"
                  ? scheduled
                    ? "还没有定时任务"
                    : "还没有任务"
                  : "这个筛选下没有任务"}
              </strong>
              <p>
                {scheduled
                  ? "点「新建任务」并选择计划时间，任务会按时间排列。"
                  : "点「新建任务」，或从下面挑一个模板开始。"}
              </p>
              {!scheduled && filter === "all" && (
                <div className="task-templates">
                  {[
                    "梳理当前工作区",
                    "生成一份执行计划",
                    "补一条端到端冒烟测试",
                  ].map((template) => (
                    <button
                      key={template}
                      type="button"
                      className="task-template"
                      onClick={() => {
                        setTitle(template);
                        setCreating(true);
                      }}
                    >
                      <Icon name="plus" size={12} />
                      {template}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
