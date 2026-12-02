import { useEffect, useState } from "react";
import { Composer } from "./components/Composer.js";
import { ChatTimeline } from "./components/ChatTimeline.js";
import { CommandPalette } from "./components/CommandPalette.js";
import { ExtensionsView } from "./components/ExtensionsView.js";
import { FunctionPanel } from "./components/FunctionPanel.js";
import { Icon } from "./components/Icon.js";
import { Inspector } from "./components/Inspector.js";
import { LibraryView } from "./components/LibraryView.js";
import { ProjectsView } from "./components/ProjectsView.js";
import { RemoteView } from "./components/RemoteView.js";
import { Sidebar } from "./components/Sidebar.js";
import { TasksView } from "./components/TasksView.js";
import { Topbar } from "./components/Topbar.js";
import { UtilityPanel, type UtilityPanelKind } from "./components/UtilityPanel.js";
import type { AppView } from "./lib/ui-types.js";
import { useAgent } from "./lib/useAgent.js";

const viewLabels: Record<Exclude<AppView, "chat">, string> = {
  projects: "项目与工作区",
  tasks: "任务",
  scheduled: "定时任务",
  extensions: "插件 · 技能 · 连接器",
  library: "资料库",
  remote: "远程连接",
};

export default function App() {
  const agent = useAgent();
  const [utility, setUtility] = useState<UtilityPanelKind | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [functionsOpen, setFunctionsOpen] = useState(false);
  const [view, setView] = useState<AppView>("chat");
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        agent.setSessionsOpen(false);
        agent.setInspectorOpen(false);
        setUtility(null);
        setCommandOpen(false);
        setFunctionsOpen(false);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        void agent.createNewSession();
        setView("chat");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [agent.createNewSession]);

  if (agent.booting) {
    return (
      <div className="boot-screen">
        <div className="boot-orbit" />
        <p>正在连接 Prism 内核…</p>
      </div>
    );
  }

  const notificationCount =
    agent.pendingApprovals.length +
    (agent.health?.model.demo ? 1 : 0) +
    (agent.connection === "offline" ? 1 : 0);

  const toggleLeft = () => {
    if (window.innerWidth <= 900) agent.setSessionsOpen(true);
    else setLeftCollapsed((value) => !value);
  };
  const toggleRight = () => {
    if (window.innerWidth <= 1240) {
      agent.setInspectorOpen(!agent.inspectorOpen);
    } else {
      setRightCollapsed((value) => !value);
    }
  };

  return (
    <div
      className={
        "app" +
        (leftCollapsed ? " left-collapsed" : "") +
        (rightCollapsed ? " right-collapsed" : "")
      }
    >
      <Sidebar
        localSessions={agent.localSessions}
        cloudSessions={agent.cloudSessions}
        activeId={agent.activeId}
        projects={agent.projects}
        currentProject={agent.currentProject}
        currentWorkspace={agent.currentWorkspace}
        health={agent.health}
        tasks={agent.tasks}
        open={agent.sessionsOpen}
        view={view}
        notificationCount={notificationCount}
        onSelect={(id) => void agent.selectSession(id)}
        onNew={() => {
          setView("chat");
          void agent.createNewSession();
        }}
        onClose={() => agent.setSessionsOpen(false)}
        onCollapse={() => setLeftCollapsed(true)}
        onSelectProject={(id) => void agent.selectProject(id)}
        onSelectWorkspace={(id) => void agent.selectWorkspace(id)}
        onView={setView}
        onUtility={setUtility}
      />

      <main className="main">
        <Topbar
          session={agent.activeSession}
          pageTitle={view === "chat" ? null : viewLabels[view]}
          health={agent.health}
          connection={agent.connection}
          activity={agent.activity}
          running={Boolean(agent.runId)}
          leftCollapsed={leftCollapsed}
          rightCollapsed={rightCollapsed}
          onToggleLeft={toggleLeft}
          onToggleRight={() => {
            setCommandOpen(false);
            setFunctionsOpen(false);
            toggleRight();
          }}
          onCommand={() => {
            setUtility(null);
            setFunctionsOpen(false);
            setCommandOpen(true);
          }}
          onFunction={() => {
            setUtility(null);
            setCommandOpen(false);
            setFunctionsOpen(true);
          }}
          onRename={agent.rename}
        />

        {agent.health?.model.demo && (
          <div className="demo-banner">
            <Icon name="sparkles" size={14} />
            <span>
              当前是演示内核。设置 <code>AGENT_MODEL_API_KEY</code> 后重启即可接真实模型。
            </span>
          </div>
        )}

        {agent.error && (
          <div className="error-banner" role="alert">
            <Icon name="alert" size={15} />
            <span>{agent.error}</span>
            <button onClick={agent.clearError} aria-label="关闭错误">
              <Icon name="x" size={14} />
            </button>
          </div>
        )}

        {view === "chat" ? (
          <>
            <ChatTimeline
              messages={agent.messages}
              activity={agent.activity}
              running={Boolean(agent.runId)}
              onSuggestion={(prompt) => void agent.send(prompt)}
            />
            <Composer
              disabled={!agent.activeId}
              running={Boolean(agent.runId)}
              models={agent.health?.models ?? []}
              defaultModel={agent.health?.defaultModel ?? null}
              onSend={agent.send}
              onStop={() => void agent.stop()}
            />
          </>
        ) : view === "projects" ? (
          <ProjectsView
            projects={agent.projects}
            currentProject={agent.currentProject}
            currentWorkspace={agent.currentWorkspace}
            sessions={agent.allSessions}
            tasks={agent.tasks}
            onSelectProject={(id) => void agent.selectProject(id)}
            onSelectWorkspace={(id) => void agent.selectWorkspace(id)}
            onCreateProject={agent.createNewProject}
            onCreateWorkspace={agent.createNewWorkspace}
          />
        ) : view === "tasks" || view === "scheduled" ? (
          <TasksView
            tasks={agent.tasks}
            scheduled={view === "scheduled"}
            onAdd={agent.addTask}
            onStatus={(id, status) => void agent.setTaskStatus(id, status)}
            onRemove={(id) => void agent.removeTask(id)}
          />
        ) : view === "extensions" ? (
          <ExtensionsView tools={agent.tools} />
        ) : view === "library" ? (
          <LibraryView workspace={agent.currentWorkspace} />
        ) : (
          <RemoteView />
        )}
      </main>

      <Inspector
        session={agent.activeSession}
        plan={agent.plan}
        approvals={agent.detail?.approvals ?? []}
        health={agent.health}
        projectName={agent.currentProject?.name ?? null}
        workspace={agent.currentWorkspace}
        tasks={agent.tasks}
        tools={agent.tools}
        activity={agent.activity}
        open={agent.inspectorOpen}
        onClose={() => agent.setInspectorOpen(false)}
        onCollapse={() => setRightCollapsed(true)}
        onDecision={(id, decision) => void agent.approve(id, decision)}
        onTaskStatus={(id, status) => void agent.setTaskStatus(id, status)}
      />

      <UtilityPanel
        kind={utility}
        health={agent.health}
        session={agent.activeSession}
        approvals={agent.detail?.approvals ?? []}
        connection={agent.connection}
        onClose={() => setUtility(null)}
        onOpen={setUtility}
        onOpenInspector={() => agent.setInspectorOpen(true)}
        onRefreshSession={() => {
          if (agent.activeId) void agent.selectSession(agent.activeId);
        }}
      />

      <CommandPalette
        open={commandOpen}
        hasSession={Boolean(agent.activeId)}
        projectName={agent.currentProject?.name ?? null}
        workspaceName={agent.currentWorkspace?.name ?? null}
        onClose={() => setCommandOpen(false)}
        onSend={(text) => {
          setView("chat");
          void agent.send(text);
        }}
        onNew={() => {
          setView("chat");
          void agent.createNewSession();
        }}
        onView={setView}
        onUtility={setUtility}
      />

      <FunctionPanel
        open={functionsOpen}
        onClose={() => setFunctionsOpen(false)}
        onOpenView={setView}
      />
    </div>
  );
}
