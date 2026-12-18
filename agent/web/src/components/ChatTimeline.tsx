import { useEffect, useRef } from "react";
import { formatCost } from "../lib/format.js";
import type { ChatMessage } from "../lib/types.js";
import { EmptyState } from "./EmptyState.js";
import { MessageView } from "./MessageView.js";

interface ChatTimelineProps {
  messages: ChatMessage[];
  activity: string | null;
  running: boolean;
  workspaceName: string | null;
  projectName: string | null;
  taskCount: number;
  /** 本次 run 的估算花费；结束后定格保留，与 token 预算估算语义不同。 */
  runCost?: { total: number; currency: string } | null;
  onSuggestion: (prompt: string) => void;
}

/** 花费落点独立于 agent-activity：run 结束后 activity 清空，但花费要留在界面上。 */
function RunCostLine({ runCost }: { runCost: { total: number; currency: string } | null }) {
  if (!runCost) return null;
  return (
    <div className="permission-effective-note run-cost-line" data-testid="run-cost">
      <span>本次花费（估算，以账单为准）</span>
      <strong>{formatCost(runCost.total, runCost.currency)}</strong>
    </div>
  );
}

export function ChatTimeline({
  messages,
  activity,
  running,
  workspaceName,
  projectName,
  taskCount,
  runCost = null,
  onSuggestion,
}: ChatTimelineProps) {
  const endRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const nearBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight < 160;
    if (nearBottom) {
      endRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
    }
  }, [messages, activity, running]);

  if (messages.length === 0) {
    return (
      <div className="timeline" ref={scrollRef}>
        <EmptyState
          workspaceName={workspaceName}
          projectName={projectName}
          taskCount={taskCount}
          onPick={onSuggestion}
        />
        <RunCostLine runCost={runCost} />
      </div>
    );
  }

  return (
    <div className="timeline" ref={scrollRef}>
      <div className="timeline-inner" role="log" aria-live="polite" aria-relevant="additions text">
        {messages.map((message) => (
          <MessageView key={message.id} message={message} />
        ))}
        {running && (
          <div className="agent-activity">
            <span className="activity-orbit" />
            <span>{activity ?? "Agent 正在处理"}</span>
          </div>
        )}
        <RunCostLine runCost={runCost} />
        <div ref={endRef} />
      </div>
    </div>
  );
}
