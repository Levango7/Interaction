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
  { label: "每分钟", value: "* * * * *" },
  { label: "每天 09:00 UTC", value: "0 9 * * *" },
  { label: "工作日 09:00 UTC", value: "0 9 * * 1-5" },
  { label: "每周一 09:00 UTC", value: "0 9 * * 1" },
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

  return (
    <section className="content-view schedules-view">
      <header className="view-head">
        <div>
          <span className="eyebrow">
            <Icon name="clock" size={13} />
            定时任务
          </span>
          <h1>内核调度</h1>
          <p>
            到点由内核在绑定的会话里发起一次 run。cron 为 5 字段 UTC（分 时 日 月 周），例如
            <code> 0 9 * * 1-5 </code>
            是 UTC 工作日 09:00（北京时间 17:00）；会话正忙时本轮跳过，审批与普通对话一致。
          </p>
        </div>
        <div className="view-stat">
          <strong>{schedules?.length ?? 0}</strong>
          <span>计划</span>
        </div>
      </header>

      {error && (
        <div className="error-banner" role="alert">
          <Icon name="alert" size={15} />
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="关闭错误">
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      <div className="task-launch-card schedules-form">
        <label>
          目标会话
          <select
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
        </label>
        <label>
          Cron（UTC，分 时 日 月 周）
          <input
            value={cron}
            onChange={(event) => setCron(event.target.value)}
            placeholder="0 9 * * 1-5"
            aria-label="Cron（UTC）"
            spellCheck={false}
          />
        </label>
        <div className="schedules-presets" role="group" aria-label="Cron 预设">
          {CRON_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              className="button subtle"
              onClick={() => setCron(preset.value)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        {cronCheck.kind === "empty" ? (
          <p className="schedules-cron-preview">
            示例：<code>0 9 * * 1-5</code> 表示 UTC 工作日 09:00（北京时间 17:00）。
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
        <label>
          到点后发给会话的目标
          <textarea
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            placeholder="例如：检查本周待办，并给我优先级最高的三件事。"
            aria-label="调度目标"
          />
        </label>
        <div className="schedules-actions">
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
      </div>

      {loading && schedules === null ? (
        <p>读取内核计划中…</p>
      ) : schedules && schedules.length > 0 ? (
        <div className="schedules-list">
          {schedules.map((schedule) => (
            <article className="schedules-row" key={schedule.id}>
              <div className="schedules-copy">
                <strong>{schedule.goal}</strong>
                <span>
                  会话：{sessionTitles.get(schedule.sessionId) ?? schedule.sessionId} ·{" "}
                  <code>{schedule.cron}</code> ·{" "}
                  {schedule.enabled ? "已启用" : "已暂停"} · 上次触发：{" "}
                  {stamp(schedule.lastFiredAt)}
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
          ))}
        </div>
      ) : (
        <p>还没有计划。选一个会话，填好 cron 与目标，就会由内核到点触发。</p>
      )}
    </section>
  );
}
