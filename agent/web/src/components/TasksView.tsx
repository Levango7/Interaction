import { useEffect, useRef, useState } from "react";
import type { SendOptions } from "../lib/api.js";
import type { PermissionMode, Task } from "../lib/types.js";
import { Dropdown } from "./Dropdown.js";
import { Icon } from "./Icon.js";

const PERMISSION_LABEL: Record<PermissionMode, string> = {
  ask: "写操作需审批",
  "read-only": "只读",
  plan: "仅规划",
  acceptEdits: "自动接受编辑",
};

interface TasksViewProps {
  tasks: Task[];
  scheduled?: boolean;
  workspaceName?: string | null;
  permissionMode?: PermissionMode;
  models?: Array<{ name: string; demo: boolean }>;
  defaultModel?: string | null;
  onPermissionModeChange?: (mode: PermissionMode) => void;
  /** 启动任务并返回承载它的会话 id；未启动返回 null。 */
  onStartTask?: (prompt: string, options?: SendOptions) => Promise<string | null>;
  /** 任务启动成功后把任务关联到会话 id。 */
  onLinkSession?: (taskId: string, sessionId: string) => Promise<boolean> | void;
  /** 打开任务关联的会话。 */
  onOpenSession?: (sessionId: string) => void;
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

const templates = [
  "梳理当前工作区的结构",
  "生成一份可执行的计划",
  "补一条端到端冒烟测试",
  "检查未提交的改动",
];

/** 760px 以下视为移动端：任务页改成「新建 / 已有」两个标签，而不是 PC 的上下堆叠。 */
function useIsMobile() {
  const [mobile, setMobile] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(max-width: 760px)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(max-width: 760px)");
    const onChange = () => setMobile(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return mobile;
}

export function TasksView({
  tasks,
  scheduled = false,
  workspaceName,
  permissionMode = "ask",
  models = [],
  defaultModel,
  onPermissionModeChange,
  onStartTask,
  onLinkSession,
  onOpenSession,
  onAdd,
  onStatus,
  onRemove,
}: TasksViewProps) {
  const [prompt, setPrompt] = useState("");
  const [when, setWhen] = useState("");
  const [model, setModel] = useState(defaultModel ?? models[0]?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [tab, setTab] = useState<"new" | "existing">("new");
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const mobile = useIsMobile();

  useEffect(() => {
    if (!model && (defaultModel || models[0]?.name)) {
      setModel(defaultModel ?? models[0]?.name ?? "");
    }
  }, [defaultModel, models, model]);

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
    const text = prompt.trim();
    if (!text || busy) return;
    if (scheduled && !when) return;
    setBusy(true);
    if (scheduled) {
      const created = await onAdd(text, new Date(when).getTime());
      if (created) {
        setPrompt("");
        setWhen("");
      }
      setBusy(false);
      return;
    }

    const title = (text.split("\n")[0] ?? text).slice(0, 80);
    const created = await onAdd(title);
    if (!created) {
      setBusy(false);
      return;
    }
    const startedSessionId = onStartTask
      ? await onStartTask(text, model ? { model } : undefined)
      : null;
    if (startedSessionId) {
      onStatus(created.id, "doing");
      if (onLinkSession) await onLinkSession(created.id, startedSessionId);
      setPrompt("");
    }
    setBusy(false);
  };

  const applyTemplate = (template: string) => {
    setPrompt(template);
    promptRef.current?.focus();
  };

  const hero = (
    <div className="task-hero">
      <span className="task-hero-eyebrow">
        <Icon name={scheduled ? "clock" : "sparkles"} size={13} />
        {scheduled ? "定时任务" : "新任务"}
      </span>
      <h1>{scheduled ? "安排一个定时任务" : "今天想让我做什么？"}</h1>
      <p>
        {scheduled
          ? "登记标题与计划时间；当前版本只做任务登记，不自动执行调度。"
          : "说清目标、约束和验收标准。我会先拆步骤，再在当前工作区里执行。"}
      </p>

      <div className="task-launch-card">
        <textarea
          ref={promptRef}
          autoFocus
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder={
            scheduled
              ? "例如：每周一上午整理本周待办"
              : "描述任务，或引用当前工作区文件…"
          }
          aria-label={scheduled ? "定时任务标题" : "任务描述"}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              void submit();
            }
          }}
        />
        <div className="task-launch-meta">
          <span className="task-launch-chip">
            <Icon name="folder" size={13} />
            {workspaceName ?? "默认工作区"}
          </span>
          {!scheduled && models.length > 0 && (
            <Dropdown
              className="task-model-dropdown"
              options={models.map((option) => ({
                id: option.name,
                label: option.name,
                meta: option.demo ? "演示" : undefined,
              }))}
              value={model}
              onChange={setModel}
              ariaLabel="模型"
              title="选择模型"
            />
          )}
          {scheduled ? (
            <label className="task-launch-chip task-launch-when">
              <Icon name="clock" size={13} />
              <input
                type="datetime-local"
                value={when}
                onChange={(event) => setWhen(event.target.value)}
                aria-label="计划时间"
              />
            </label>
          ) : (
            <button
              type="button"
              className="task-launch-chip"
              aria-label={"切换审批策略：" + PERMISSION_LABEL[permissionMode]}
              title="切换审批策略"
              onClick={() =>
                onPermissionModeChange?.(
                  permissionMode === "ask" ? "read-only" : "ask",
                )
              }
            >
              <Icon name="shield" size={13} />
              {PERMISSION_LABEL[permissionMode]}
            </button>
          )}
          <span className="task-launch-spacer" />
          <span className="task-launch-hint">⌘/Ctrl + Enter</span>
        </div>
        <button
          className="task-launch-send"
          onClick={() => void submit()}
          disabled={!prompt.trim() || busy || (scheduled && !when)}
          aria-label={scheduled ? "添加定时任务" : "开始任务"}
          title={scheduled ? "添加定时任务" : "开始任务"}
        >
          <Icon name={scheduled ? "plus" : "send"} size={16} />
        </button>
      </div>

      {!scheduled && (
        <div className="task-suggestions" role="group" aria-label="任务模板">
          {templates.map((template) => (
            <button
              key={template}
              type="button"
              className="task-suggestion"
              onClick={() => applyTemplate(template)}
            >
              {template}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const existing = (
    <section className="task-existing" aria-label="已有任务">
      <header className="task-existing-head">
        <div className="task-existing-title">
          <h2>{scheduled ? "已排期任务" : "已有任务"}</h2>
          <span className="task-existing-count">{visible.length}</span>
        </div>
        {visible.length > 0 && (
          <div className="task-filters" role="group" aria-label="任务筛选">
            {filterKeys.map((key) => (
              <button
                key={key}
                type="button"
                className={
                  "task-filter" + (filter === key ? " is-active" : "")
                }
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {key === "all" ? "全部" : statusLabels[key]}
                <em>{countFor(key)}</em>
              </button>
            ))}
          </div>
        )}
      </header>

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
            {task.sessionId && onOpenSession && (
              <button
                type="button"
                className="icon-button task-open-session"
                onClick={() => onOpenSession(task.sessionId as string)}
                aria-label={"打开任务会话 " + task.title}
                title="打开关联会话"
              >
                <Icon name="chat" size={14} />
              </button>
            )}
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
          <p className="task-empty-line">
            {visible.length === 0
              ? scheduled
                ? "还没有已排期的任务。在上面填标题和时间，就会出现在这里。"
                : "还没有任务。上面输入一句，就会成为第一条。"
              : "这个筛选下没有任务。"}
          </p>
        )}
      </div>
    </section>
  );

  if (mobile) {
    return (
      <section className="content-view tasks-view tasks-view-mobile">
        <div className="task-mobile-tabs" role="tablist" aria-label="任务视图">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "new"}
            onClick={() => setTab("new")}
          >
            {scheduled ? "新建排期" : "新建任务"}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "existing"}
            onClick={() => setTab("existing")}
          >
            {scheduled ? "已排期" : "已有任务"}
            <em>{visible.length}</em>
          </button>
        </div>
        {tab === "new" ? hero : existing}
      </section>
    );
  }

  return (
    <section className="content-view tasks-view">
      {hero}
      {existing}
    </section>
  );
}
