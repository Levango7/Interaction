import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Icon } from "../components/Icon.js";
import { loadMode } from "../lib/mode.js";
import type { AgentController } from "../lib/useAgent.js";
import type { PermissionMode } from "../lib/types.js";
import { ChangesPanel } from "./ChangesPanel.js";
import { ConversationStream } from "./Conversation.js";
import { DeliverableStrip } from "./Deliverables.js";
import { Home } from "./Home.js";
import { PermissionCard } from "./PermissionCard.js";

interface ChatViewProps {
  agent: AgentController;
  composer: ReactNode;
  permissionMode: PermissionMode;
  onOpenRail: () => void;
  onOpenSession: (id: string) => void;
  railOpen: boolean;
}

export function ChatView({
  agent,
  composer,
  permissionMode,
  onOpenRail,
  onOpenSession,
  railOpen,
}: ChatViewProps) {
  const running = Boolean(agent.runId);
  const isHome =
    !agent.messages.some((message) => message.role !== "system") &&
    (!agent.plan || agent.plan.steps.length === 0) &&
    !agent.resumable &&
    !agent.runId &&
    !agent.activity &&
    !agent.runCost &&
    agent.pendingApprovals.length === 0;
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    stickRef.current = true;
  }, [agent.activeId]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || !stickRef.current) return;
    element.scrollTop = element.scrollHeight;
  }, [
    agent.activeId,
    agent.activity,
    agent.messages,
    agent.pendingApprovals.length,
    agent.plan,
    agent.runId,
  ]);

  if (isHome) {
    return (
      <Home
        composer={composer}
        onSuggestion={(prompt) => void agent.send(prompt, { permissionMode })}
        suggestionsDisabled={Boolean(agent.health?.model.demo) || !agent.activeId}
        recentSessions={[...agent.allSessions]
          .filter(
            (session) =>
              !session.archived &&
              session.scope !== "cloud" &&
              session.id !== agent.activeId,
          )
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 3)}
        onOpenSession={onOpenSession}
      />
    );
  }

  const onChange = (event: React.UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 180;
  };

  return (
    <div className="pr-chat-page">
      <div className="pr-chat-scroll" ref={scrollRef} onScroll={onChange}>
        <div className="pr-chat-column">
          {agent.error && (
            <div className="pr-notice is-error" role="alert">
              <Icon name="alert" size={15} />
              <span>{agent.error}</span>
              <button type="button" onClick={agent.clearError} aria-label="关闭错误">
                <Icon name="x" size={14} />
              </button>
            </div>
          )}
          {agent.resumable && !agent.runId && (
            <div className="pr-notice is-resume" role="status" data-testid="resume-banner">
              <Icon name="refresh" size={15} />
              <span>
                {agent.resumable.status === "cancelled"
                  ? "上次运行已取消，可以从停下的地方继续。"
                  : agent.resumable.status === "interrupted"
                    ? "上次运行被中断，可以从停下的地方继续。"
                    : "上次运行未完成，可以从停下的地方继续。"}
              </span>
              <button
                type="button"
                className="pr-button pr-button-small pr-button-primary"
                disabled={agent.resuming}
                onClick={() => void agent.resume({ permissionMode, mode: loadMode() })}
              >
                {agent.resuming ? "正在继续…" : "继续运行"}
              </button>
            </div>
          )}

          <ConversationStream
            messages={agent.messages}
            plan={agent.plan}
            activity={agent.activity}
            running={running}
            runCost={agent.runCost}
            onOpenRail={onOpenRail}
          />

          <DeliverableStrip messages={agent.messages} workspace={agent.currentWorkspace} />

          <ChangesPanel
            changes={agent.changes}
            running={running}
            onRevert={agent.revertChange}
          />

          {agent.pendingApprovals.length > 0 && (
            <div className="pr-approval-zone" aria-label="待审批">
              {agent.pendingApprovals.map((approval) => (
                <PermissionCard
                  key={approval.id}
                  approval={approval}
                  tools={agent.tools}
                  onDecision={(id, decision) => agent.approve(id, decision)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
      <div className={"pr-composer-dock" + (railOpen ? " has-rail" : "")}>{composer}</div>
    </div>
  );
}
