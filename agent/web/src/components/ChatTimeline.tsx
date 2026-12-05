import { useEffect, useRef } from "react";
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
  onSuggestion: (prompt: string) => void;
}

export function ChatTimeline({
  messages,
  activity,
  running,
  workspaceName,
  projectName,
  taskCount,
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
        <div ref={endRef} />
      </div>
    </div>
  );
}
