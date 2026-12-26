import { useCallback, useEffect, useMemo, useState } from "react";
import type { Schedule, Session } from "../lib/types.js";
import { errorMessage } from "../lib/errorMessage.js";
import { createSchedule, deleteSchedule, getSchedules, updateSchedule } from "../lib/api.js";
import { cronValidationError, nextCronTime } from "../lib/cron.js";
import { Icon } from "./Icon.js";

interface SchedulesViewProps {
  sessions: Session[];
  activeId: string | null;
}

const CRON_PRESETS = [
  { label: "每分钟", human: "每分钟", detail: "", value: "* * * * *" },
  { label: "每天 09:00 UTC", human: "每天", detail: "09:00 UTC", value: "0 9 * * *" },
  { label: "工作日 09:00 UTC", human: "工作日", detail: "09:00 UTC", value: "0 9 * * 1-5" },
  { label: "每周一 09:00 UTC", human: "每周一", detail: "09:00 UTC", value: "0 9 * * 1" },
] as const;

function stamp(value: number | null): string {
  return value ? new Date(value).toLocaleString("zh-CN") : "尚未触发";
}

/**
 * 定时任务页的权威数据是内核 /api/schedules（ScheduleRunner 到点会在绑定会话
 * 起一个真正的 run）。不再把 tasks.scheduleAt 冒充成可执行的排期。
 */
export function SchedulesView({ sessions, activeId }: SchedulesViewProps) {
  const [schedules, setSchedules] = useState<Schedule[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState(activeId ?? "");
  const [cron, setCron] = useState("");
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);

  const sessionTitles = useMemo(
    () => new Map(sessions.map((session) => [session.id, session.title])),
    [sessions],
  );
  const cronCheck = useMemo(() => {
    const text = cron.trim();
    if (!text) return { kind: "empty" } as const;
    const error = cronValidationError(text);
    if (error) return { kind: "invalid", error } as const;
    const next = nextCronTime(text, Date.now());
    if (next === null) {
      return { kind: "invalid", error: "这个 cron 找不到未来的触发时间。" } as const;
    }
    return { kind: "valid", next } as const;
  }, [cron]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getSchedules();
      setSchedules(data.schedules);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (sessionId && sessions.some((session) => session.id === sessionId)) return;
    const next =
      (activeId && sessions.some((session) => session.id === activeId) ? activeId : null) ??
      sessions[0]?.id ??
      "";
    setSessionId(next);
  }, [activeId, sessions, sessionId]);

  const submit = async () => {
    if (busy) return;
    if (!sessionId || !cron.trim() || !goal.trim()) {
      setError("需要选择会话，并填写 cron 与目标。");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const data = await createSchedule({
        sessionId,
        cron: cron.trim(),
        goal: goal.trim(),
      });
      setSchedules((current) => [...(current ?? []), data.schedule]);
      setCron("");
      setGoal("");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (schedule: Schedule) => {
    setError(null);
    try {
      const data = await updateSchedule(schedule.id, {
        enabled: !schedule.enabled,
      });
      setSchedules((current) =>
        current?.map((item) => (item.id === schedule.id ? data.schedule : item)) ?? current,
      );
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const remove = async (schedule: Schedule) => {
    setError(null);
    try {
      await deleteSchedule(schedule.id);
      setSchedules((current) => current?.filter((item) => item.id !== schedule.id) ?? current);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const nextLabel = (value: string): string | null => {
    const next = nextCronTime(value, Date.now());
    return next === null
      ? null
      : new Date(next).toLocaleString("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  return (
    <section className="content-view schedules-view pr-schedules-view">
      <header className="pr-scheduled-lead">
        <span className="pr-view-eyebrow">
          <Icon name="clock" size={13} /> 自动化
        </span>
        <h1>让 Prism 到点主动开工</h1>
        <p>
          选一个对话，告诉 Prism 什么时候做什么。到点后，它会在该对话里开始一次新的执行，仍遵守那个对话的审批策略。Prism 运行时才会触发；对话正忙时，这一轮会跳过。
        </p>
      </header>

      {error && (
        <div className="error-banner pr-schedule-error" role="alert">
          <Icon name="alert" size={15} />
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="关闭错误">
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      <div className="pr-schedules-grid">
        <section className="pr-schedule-card" aria-label="新建计划">
          <header className="pr-schedule-card-head">
            <span className="pr-schedule-step">01</span>
            <div>
              <h2>新计划</h2>
              <p>一次只安排一件事，写清楚希望得到的结果。</p>
            </div>
          </header>

          <div className="pr-schedule-field">
            <label htmlFor="pr-schedule-session">在哪个对话里开始</label>
            <select
              id="pr-schedule-session"
              value={sessionId}
              onChange={(event) => setSessionId(event.target.value)}
              aria-label="目标会话"
            >
              {sessions.length === 0 && <option value="">还没有会话</option>}
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.title}
                </option>
              ))}
            </select>
            {sessions.length === 0 && (
              <span className="pr-schedule-help">先在对话页新建一个对话，再回来添加计划。</span>
            )}
          </div>

          <div className="pr-schedule-field">
            <span className="pr-schedule-label" id="pr-schedule-when">
              什么时候运行
            </span>
            <div
              className="pr-schedule-presets"
              role="group"
              aria-label="Cron 预设"
              aria-labelledby="pr-schedule-when"
            >
              {CRON_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  className={"pr-schedule-preset" + (cron === preset.value ? " is-active" : "")}
                  aria-label={preset.label}
                  aria-pressed={cron === preset.value}
                  onClick={() => setCron(preset.value)}
                >
                  <strong>{preset.human}</strong>
                  {preset.detail && <span>{preset.detail}</span>}
                </button>
              ))}
            </div>
            <details className="pr-schedule-custom">
              <summary>自定义时间（Cron）</summary>
              <label className="pr-schedule-cron-label">
                自定义 Cron（UTC，分 时 日 月 周）
                <input
                  value={cron}
                  onChange={(event) => setCron(event.target.value)}
                  placeholder="0 9 * * 1-5"
                  aria-label="Cron（UTC）"
                  spellCheck={false}
                />
              </label>
            </details>
            {cronCheck.kind === "empty" ? (
              <p className="schedules-cron-preview">
                选一个常用时间，或展开「自定义时间」。时间以本机时区显示。
              </p>
            ) : cronCheck.kind === "invalid" ? (
              <p className="schedules-cron-error" role="alert">
                {cronCheck.error}
              </p>
            ) : (
              <p className="schedules-cron-preview">
                下次触发：UTC {new Date(cronCheck.next).toLocaleString("zh-CN", { timeZone: "UTC" })}
                {" · "}本地 {new Date(cronCheck.next).toLocaleString("zh-CN")}
              </p>
            )}
          </div>

          <div className="pr-schedule-field">
            <label htmlFor="pr-schedule-goal">让 Prism 做什么</label>
            <textarea
              id="pr-schedule-goal"
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder="例如：检查本周待办，并给我优先级最高的三件事。"
              aria-label="调度目标"
            />
          </div>

          <div className="pr-schedule-actions">
            <button
              type="button"
              className="button primary"
              disabled={busy || !sessionId || loading || cronCheck.kind === "invalid"}
              onClick={() => void submit()}
            >
              {busy ? "提交中…" : "添加计划"}
            </button>
            <button
              type="button"
              className="button subtle"
              disabled={loading}
              onClick={() => void load()}
            >
              刷新
            </button>
          </div>
        </section>

        <section className="pr-schedule-list-card" aria-label="已有计划">
          <header className="pr-schedule-list-head">
            <div>
              <h2>已有计划</h2>
              <p>到点后会在对应对话里留下一次新的执行记录。</p>
            </div>
            <span className="pr-schedule-count">{schedules?.length ?? 0}</span>
          </header>

          {loading && schedules === null ? (
            <p className="pr-schedule-loading">正在读取计划…</p>
          ) : schedules && schedules.length > 0 ? (
            <div className="schedules-list">
              {schedules.map((schedule) => {
                const next = schedule.enabled ? nextLabel(schedule.cron) : null;
                return (
                  <article className="schedules-row" key={schedule.id}>
                    <div className="schedules-copy">
                      <strong>{schedule.goal}</strong>
                      <span className="pr-schedule-meta">
                        <span className={"pr-schedule-status" + (schedule.enabled ? " is-on" : "")}>
                          {schedule.enabled ? "已启用" : "已暂停"}
                        </span>
                        <span>{sessionTitles.get(schedule.sessionId) ?? schedule.sessionId}</span>
                        <code>{schedule.cron}</code>
                      </span>
                      <span className="pr-schedule-times">
                        {schedule.enabled && next ? `下次约 ${next} · ` : ""}
                        上次触发：{stamp(schedule.lastFiredAt)}
                      </span>
                    </div>
                    <div className="schedules-actions">
                      <button
                        type="button"
                        className="button subtle"
                        onClick={() => void toggle(schedule)}
                        aria-label={schedule.enabled ? "暂停计划" : "启用计划"}
                      >
                        {schedule.enabled ? "暂停" : "启用"}
                      </button>
                      <button
                        type="button"
                        className="button subtle"
                        onClick={() => void remove(schedule)}
                        aria-label="删除计划"
                      >
                        删除
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="pr-schedule-empty">
              <Icon name="clock" size={20} />
              <strong>还没有计划</strong>
              <p>在左边选一个常用时间，写下一句话，就可以让 Prism 到点开始工作。</p>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
