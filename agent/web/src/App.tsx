import { useEffect, useRef, useState } from "react";
import { Composer } from "./components/Composer.js";
import { ChatTimeline } from "./components/ChatTimeline.js";
import { ApprovalCard } from "./components/ApprovalCard.js";
import { CommandPalette } from "./components/CommandPalette.js";
import { ExtensionsView } from "./components/ExtensionsView.js";
import { Icon } from "./components/Icon.js";
import { Inspector } from "./components/Inspector.js";
import { LibraryView } from "./components/LibraryView.js";
import { MemoryView } from "./components/MemoryView.js";
import { ProjectsView } from "./components/ProjectsView.js";
import { RemoteView } from "./components/RemoteView.js";
import { SchedulesView } from "./components/SchedulesView.js";
import { SearchPalette } from "./components/SearchPalette.js";
import { SessionHistoryView } from "./components/SessionHistoryView.js";
import { SessionMenu } from "./components/SessionMenu.js";
import { SessionTitle } from "./components/SessionTitle.js";
import { SettingsView } from "./components/SettingsView.js";
import { Sidebar } from "./components/Sidebar.js";
import { TasksView } from "./components/TasksView.js";
import { Topbar } from "./components/Topbar.js";
import { UtilityPanel, type UtilityPanelKind } from "./components/UtilityPanel.js";
import { loadMode } from "./lib/mode.js";
import type { PermissionMode } from "./lib/types.js";
import type { AppView } from "./lib/ui-types.js";
import { useAgent } from "./lib/useAgent.js";

export default function App() {
  const agent = useAgent();
  const [utility, setUtility] = useState<UtilityPanelKind | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [rightMode, setRightMode] = useState<"workbench" | "functions">("workbench");
  const [searchOpen, setSearchOpen] = useState(false);
  const [view, setView] = useState<AppView>("chat");
  /* 「去模型设置」带入的分类；只在本次引导条跳转时有效，内存态、不落盘。 */
  const [modelSetupTarget, setModelSetupTarget] = useState<string | null>(null);
  const [modelSetupDismissed, setModelSetupDismissed] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  /* 断点跟随窗口缩放：只在事件处理里读 innerWidth 会在缩放后留下旧布局。 */
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  /* 审批策略按会话设定：下拉显示当前会话的值，切换会话自动跟随，不沿用上一个会话。 */
  const permissionMode: PermissionMode = agent.activeSession?.permissionMode ?? "ask";
  /* 本次 run 的生效值只来自后端；与持久值不同时由 Composer 如实提示，不改写下拉。 */
  const effectivePermissionMode = agent.activeRunPermissionMode;
  const modeDiffers =
    Boolean(agent.runId) &&
    effectivePermissionMode !== null &&
    effectivePermissionMode !== permissionMode;

  const createNewSessionRef = useRef(agent.createNewSession);
  createNewSessionRef.current = agent.createNewSession;
  const setSessionsOpen = agent.setSessionsOpen;
  const setInspectorOpen = agent.setInspectorOpen;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSessionsOpen(false);
        setInspectorOpen(false);
        setUtility(null);
        setCommandOpen(false);
        setSearchOpen(false);
      }
      /* 设置页也挂载搜索/命令浮层，Cmd+K 可用；Cmd+N 仍避开设置页，避免丢掉未保存表单。 */
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setUtility(null);
        setCommandOpen(false);
        setSearchOpen(true);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") {
        if (view === "settings") return;
        event.preventDefault();
        void createNewSessionRef.current();
        setView("chat");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, setSessionsOpen, setInspectorOpen]);

  if (agent.booting) {
    return (
      <div className="boot-screen">
        <div className="boot-orbit" />
        <p>正在连接 Prism 内核…</p>
      </div>
    );
  }

  /* 首次 bootstrap 失败（网络抖动/内核还没起来）：给一条可重试的路。
     旧实现只 setConnection("offline")，页面上没有任何重连入口，只能刷新。 */
  if (!agent.health) {
    return (
      <div className="boot-screen boot-failed" role="alert">
        <h1>无法连接 Prism 内核</h1>
        <p>{agent.error ?? "内核没有响应。请确认本地服务已启动，然后重试。"}</p>
        <button
          type="button"
          className="button primary"
          onClick={agent.retryBootstrap}
        >
          重试连接
        </button>
      </div>
    );
  }

  /* needsModelSetup 由桌面宿主 bootstrap 给出；浏览器态没有该字段即不显示引导。 */
  const needsModelSetup = agent.desktopInfo?.needsModelSetup === true;
  const showModelSetupHint = needsModelSetup && !modelSetupDismissed;
  const closeOverlays = () => {
    setUtility(null);
    setCommandOpen(false);
    setSearchOpen(false);
  };
  const goToModelSetup = () => {
    closeOverlays();
    setModelSetupTarget("model");
    setView("settings");
  };
  const openView = (next: AppView) => {
    closeOverlays();
    setModelSetupTarget(null);
    setView(next);
  };
  /* 通知里的审批入口必须真的把用户带到审批卡：
     桌面展开右栏，窄屏回到 chat 并把内联审批卡滚进视野。 */
  const revealApprovals = () => {
    closeOverlays();
    setModelSetupTarget(null);
    setView("chat");
    setRightMode("workbench");
    setRightCollapsed(false);
    agent.setInspectorOpen(true);
    window.requestAnimationFrame(() => {
      if (window.innerWidth <= 760) {
        document
          .querySelector(".inline-approvals")
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  };

  const notificationCount =
    agent.pendingApprovals.length +
    (agent.health?.model.demo ? 1 : 0) +
    (agent.connection === "offline" ? 1 : 0);

  const toggleLeft = () => {
    if (window.innerWidth <= 900) agent.setSessionsOpen(!agent.sessionsOpen);
    else setLeftCollapsed((value) => !value);
  };
  const toggleRight = () => {
    if (window.innerWidth <= 1240) {
      agent.setInspectorOpen(!agent.inspectorOpen);
    } else {
      setRightCollapsed((value) => !value);
    }
  };
  const showWorkPanel = () => {
    setRightMode("workbench");
    if (window.innerWidth <= 1240) agent.setInspectorOpen(true);
    else setRightCollapsed(false);
    window.requestAnimationFrame(() =>
      document
        .querySelector(".inspector-scroll")
        ?.scrollTo({ top: 0, behavior: "smooth" }),
    );
  };
  const showFunctions = () => {
    setRightMode("functions");
    if (window.innerWidth <= 1240) agent.setInspectorOpen(true);
    else setRightCollapsed(false);
  };
  const leftOpen =
    viewportWidth <= 900 ? agent.sessionsOpen : !leftCollapsed;
  const rightOpen =
    viewportWidth <= 1240 ? agent.inspectorOpen : !rightCollapsed;

  /* 浮层只声明一次：设置页与工作区共用，避免两套 wiring 漂移。 */
  const utilityPanelNode = (
    <UtilityPanel
      kind={utility}
      health={agent.health}
      session={agent.activeSession}
      approvals={agent.pendingApprovals}
      connection={agent.connection}
      onClose={() => setUtility(null)}
      onOpenSettings={() => openView("settings")}
      onOpenInspector={revealApprovals}
      onRefreshSession={() => {
        if (agent.activeId) void agent.selectSession(agent.activeId);
      }}
    />
  );
  const searchPaletteNode = (
    <SearchPalette
      open={searchOpen}
      projects={agent.projects}
      sessions={agent.allSessions}
      tasks={agent.tasks}
      onClose={() => setSearchOpen(false)}
      onProject={(id) => {
        openView("chat");
        void agent.selectProject(id);
      }}
      onSession={(id) => {
        openView("chat");
        void agent.selectSession(id);
      }}
      onTask={() => openView("tasks")}
    />
  );
  const commandPaletteNode = (
    <CommandPalette
      open={commandOpen}
      hasSession={Boolean(agent.activeId)}
      workspaceName={agent.currentWorkspace?.name ?? null}
      shellEnabled={Boolean(agent.health?.shell?.enabled)}
      onClose={() => setCommandOpen(false)}
      onSend={async (text) => {
        openView("chat");
        return agent.send(text, { permissionMode });
      }}
    />
  );

  /* 设置是独立全屏页：不渲染顶栏/侧栏/右栏，避免「设置页里还有会话名」。 */
  if (view === "settings") {
    return (
      <>
        <SettingsView
          health={agent.health}
          tools={agent.tools}
          projects={agent.projects}
          currentProject={agent.currentProject}
          currentWorkspace={agent.currentWorkspace}
          onSelectWorkspace={(workspaceId) => void agent.selectWorkspace(workspaceId)}
          onCreateWorkspace={(name, root, isDefault) =>
            agent.createNewWorkspace(name, root, isDefault)
          }
          onCreateProject={(name, root) => agent.createNewProject(name, root)}
          onOpenView={openView}
          onOpenCommand={() => setCommandOpen(true)}
          onOpenUser={() => setUtility("user")}
          onBack={() => {
            closeOverlays();
            setModelSetupTarget(null);
            setView("chat");
          }}
          initialCategoryId={modelSetupTarget ?? undefined}
          modelSetupHint={showModelSetupHint}
        />
        {/* 设置是全屏页，但用户/通知/指令入口不能在页面里变成死按钮：浮层仍挂在这里。 */}
        {utilityPanelNode}
        {searchPaletteNode}
        {commandPaletteNode}
        {agent.pendingApprovals.length > 0 && (
          <div className="settings-approval-banner" role="alert">
            <Icon name="shield" size={15} />
            <span>
              {agent.pendingApprovals.length} 项审批待处理。
            </span>
            <button className="button subtle" onClick={revealApprovals}>
              去处理
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <div
      className={
        "app" +
        (leftCollapsed ? " left-collapsed" : "") +
        (rightCollapsed ? " right-collapsed" : "")
      }
    >
      <a className="skip-link" href="#prism-main">
        跳到主要内容
      </a>
      <Topbar
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        rightMode={rightMode}
        version={agent.health?.version ?? null}
        onToggleLeft={toggleLeft}
        onToggleRight={() => {
          setCommandOpen(false);
          setSearchOpen(false);
          toggleRight();
        }}
        onCommand={() => {
          setUtility(null);
          setSearchOpen(false);
          setCommandOpen(true);
        }}
        onWorkPanel={showWorkPanel}
        onFunction={() => {
          setUtility(null);
          setCommandOpen(false);
          setSearchOpen(false);
          showFunctions();
        }}
        onSearch={() => {
          setCommandOpen(false);
          setUtility(null);
          setSearchOpen(true);
        }}
        onSettings={() => {
          closeOverlays();
          setModelSetupTarget(null);
          setView("settings");
        }}
        onUser={() => setUtility("user")}
      />
      <Sidebar
        projects={agent.projects}
        currentProject={agent.currentProject}
        currentWorkspace={agent.currentWorkspace}
        tasks={agent.tasks}
        open={agent.sessionsOpen}
        view={view}
        notificationCount={notificationCount}
        onNewTask={() => {
          setView("tasks");
          window.requestAnimationFrame(() =>
            document
              .querySelector<HTMLInputElement>(".task-composer input")
              ?.focus(),
          );
        }}
        onSearch={() => {
          setCommandOpen(false);
          setUtility(null);
          setSearchOpen(true);
        }}
        onClose={() => agent.setSessionsOpen(false)}
        onSelectProject={(id) => void agent.selectProject(id)}
        onSelectWorkspace={(id) => void agent.selectWorkspace(id)}
        onView={openView}
        onUtility={setUtility}
      />

      <main className="main" id="prism-main" tabIndex={-1}>
        {showModelSetupHint ? (
          <div className="demo-banner model-setup-banner">
            <Icon name="sparkles" size={14} />
            <span>
              当前尚未配置模型 Key，先用演示内核试试。要接自己的模型，去 设置 → Agent → 大模型 填一下。
            </span>
            <button
              type="button"
              className="model-setup-action"
              onClick={goToModelSetup}
            >
              去配置模型
            </button>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setModelSetupDismissed(true)}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ) : (
          agent.health?.model.demo && (
            <div className="demo-banner">
              <Icon name="sparkles" size={14} />
              <span>
                当前是演示内核。设置 <code>AGENT_MODEL_API_KEY</code> 后重启即可接真实模型。
              </span>
              <button type="button" className="model-setup-action" onClick={goToModelSetup}>
                去配置模型
              </button>
            </div>
          )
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

        {view === "chat" && agent.resumable && !agent.runId && (
          <div className="resume-banner" role="status" data-testid="resume-banner">
            <Icon name="refresh" size={14} />
            <span>
              {agent.resumable.status === "cancelled"
                ? "上次运行已取消，可从断点继续。"
                : agent.resumable.status === "interrupted"
                  ? "上次运行被中断，可从断点继续。"
                  : "上次运行未完成，可从断点继续。"}
            </span>
            <button
              type="button"
              className="model-setup-action"
              disabled={agent.resuming}
              onClick={() =>
                void agent.resume({ permissionMode, mode: loadMode() })
              }
            >
              {agent.resuming ? "继续中…" : "继续运行"}
            </button>
          </div>
        )}

        {view === "chat" ? (
          <>
            <div className="chat-session-head">
              <SessionTitle session={agent.activeSession} onRename={agent.rename} />
              <SessionMenu
                sessions={agent.sessions}
                activeId={agent.activeId}
                onSelect={(id) => void agent.selectSession(id)}
                onNew={() => void agent.createNewSession()}
                onHistory={() => setView("history")}
                onDelete={(id) => {
                  const target = agent.sessions.find((item) => item.id === id);
                  if (
                    !target ||
                    !window.confirm(
                      "删除会话「" + target.title + "」？此操作不可恢复。",
                    )
                  ) {
                    return;
                  }
                  void agent.removeSession(id);
                }}
              />
            </div>
            <ChatTimeline
              messages={agent.messages}
              activity={agent.activity}
              running={Boolean(agent.runId)}
              workspaceName={agent.currentWorkspace?.name ?? null}
              projectName={agent.currentProject?.name ?? null}
              taskCount={agent.tasks.length}
              runCost={agent.runCost}
              onSuggestion={(prompt) => void agent.send(prompt, { permissionMode })}
            />
            {agent.pendingApprovals.length > 0 && (
              <div className="inline-approvals" aria-label="待审批">
                {agent.pendingApprovals.map((approval) => (
                  <ApprovalCard
                    key={approval.id}
                    approval={approval}
                    onDecision={(id, decision) => void agent.approve(id, decision)}
                  />
                ))}
              </div>
            )}
            <Composer
              disabled={!agent.activeId}
              running={Boolean(agent.runId)}
              models={agent.health?.models ?? []}
              defaultModel={agent.health?.defaultModel ?? null}
              providers={agent.health?.providers ?? []}
              workspace={agent.currentWorkspace}
              workspaces={agent.currentProject?.workspaces ?? []}
              onSelectWorkspace={(id) => void agent.selectWorkspace(id)}
              onSend={agent.send}
              onStop={() => void agent.stop()}
              permissionMode={permissionMode}
              effectivePermissionMode={effectivePermissionMode}
              modeDiffers={modeDiffers}
              onPermissionModeChange={(mode) => void agent.setPermissionMode(mode)}
              onLoadContext={agent.loadContextUsage}
              demo={Boolean(agent.health?.model.demo)}
              needsModelSetup={needsModelSetup}
              onOpenModelSetup={goToModelSetup}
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
        ) : view === "history" ? (
          <SessionHistoryView
            sessions={agent.allSessions}
            projects={agent.projects}
            activeId={agent.activeId}
            onOpen={(id) => {
              void agent.selectSession(id);
              setView("chat");
            }}
            onArchive={agent.setArchived}
          />
        ) : view === "memory" ? (
          <MemoryView />
        ) : view === "tasks" ? (
          <TasksView
            tasks={agent.tasks}
            scheduled={false}
            workspaceName={agent.currentWorkspace?.name ?? null}
            permissionMode={permissionMode}
            models={agent.health?.models ?? []}
            defaultModel={agent.health?.defaultModel ?? null}
            onPermissionModeChange={(mode) => void agent.setPermissionMode(mode)}
            onStartTask={async (prompt, options) => {
              const sessionId = await agent.startTask(prompt, {
                permissionMode,
                ...options,
              });
              if (sessionId) setView("chat");
              return sessionId;
            }}
            onLinkSession={agent.linkTaskSession}
            onOpenSession={(sessionId) => {
              void agent.selectSession(sessionId);
              setView("chat");
            }}
            onAdd={agent.addTask}
            onStatus={(id, status) => void agent.setTaskStatus(id, status)}
            onRemove={(id) => void agent.removeTask(id)}
          />
        ) : view === "scheduled" ? (
          <SchedulesView
            sessions={agent.allSessions.filter((session) => session.scope !== "cloud")}
            activeId={agent.activeId}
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
        approvals={agent.pendingApprovals}
        health={agent.health}
        projectName={agent.currentProject?.name ?? null}
        workspace={agent.currentWorkspace}
        tasks={agent.tasks}
        tools={agent.tools}
        activity={agent.activity}
        mode={rightMode}
        onOpenView={openView}
        open={agent.inspectorOpen}
        onClose={() => agent.setInspectorOpen(false)}
        onDecision={(id, decision) => void agent.approve(id, decision)}
        onTaskStatus={(id, status) => void agent.setTaskStatus(id, status)}
      />

      {utilityPanelNode}
      {searchPaletteNode}
      {commandPaletteNode}
    </div>
  );
}
