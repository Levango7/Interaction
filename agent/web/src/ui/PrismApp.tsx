import { useEffect, useRef, useState } from "react";
import { BrandMark } from "../components/BrandMark.js";
import { Composer } from "../components/Composer.js";
import { ExtensionsView } from "../components/ExtensionsView.js";
import { Icon } from "../components/Icon.js";
import { LibraryView } from "../components/LibraryView.js";
import { MemoryView } from "../components/MemoryView.js";
import { ProjectsView } from "../components/ProjectsView.js";
import { RemoteView } from "../components/RemoteView.js";
import { SchedulesView } from "../components/SchedulesView.js";
import { SessionHistoryView } from "../components/SessionHistoryView.js";
import { SettingsView } from "../components/SettingsView.js";
import { TasksView } from "../components/TasksView.js";
import { UtilityPanel, type UtilityPanelKind } from "../components/UtilityPanel.js";
import type { PermissionMode } from "../lib/types.js";
import type { AppView } from "../lib/ui-types.js";
import { useAgent } from "../lib/useAgent.js";
import { AuthPairing } from "./AuthPairing.js";
import { ChatView } from "./ChatView.js";
import { planProgress } from "./derive.js";
import { Header } from "./Header.js";
import { MobileTabBar } from "./MobileTabBar.js";
import { RightRail } from "./RightRail.js";
import { SearchDialog } from "./SearchDialog.js";
import { Sidebar } from "./Sidebar.js";

const VIEW_TITLES: Record<AppView, string> = {
  chat: "对话",
  history: "全部对话",
  tasks: "任务",
  scheduled: "自动化",
  library: "资料",
  memory: "资料",
  extensions: "扩展与工具",
  projects: "项目与文件夹",
  remote: "远程连接",
  settings: "设置",
};

const ADVANCED_KEY = "prism.advanced.v1";

function loadAdvanced(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(ADVANCED_KEY) === "1";
  } catch {
    return false;
  }
}

export default function PrismApp() {
  const agent = useAgent();
  const [view, setView] = useState<AppView>("chat");
  const [searchOpen, setSearchOpen] = useState(false);
  const [utility, setUtility] = useState<UtilityPanelKind | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [advanced, setAdvanced] = useState(loadAdvanced);
  const [modelSetupTarget, setModelSetupTarget] = useState<string | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const mainRef = useRef<HTMLElement>(null);
  const createNewSessionRef = useRef(agent.createNewSession);
  createNewSessionRef.current = agent.createNewSession;

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(ADVANCED_KEY, advanced ? "1" : "0");
    } catch {
      /* private mode: the preference only lasts this session */
    }
    document.documentElement.dataset.prismAdvanced = advanced ? "true" : "false";
  }, [advanced]);

  const permissionMode: PermissionMode = agent.activeSession?.permissionMode ?? "ask";
  const effectivePermissionMode = agent.activeRunPermissionMode;
  const narrow = viewportWidth <= 900;
  const sidebarVisible = narrow ? mobileSidebarOpen : !leftCollapsed;
  const needsModelSetup = agent.desktopInfo?.needsModelSetup === true;
  const running = Boolean(agent.runId);
  const isHome =
    !agent.messages.some((message) => message.role !== "system") &&
    (!agent.plan || agent.plan.steps.length === 0) &&
    !agent.resumable &&
    !agent.runId &&
    !agent.activity &&
    !agent.runCost &&
    agent.pendingApprovals.length === 0;
  const progress = planProgress(agent.plan);
  const railBadge =
    agent.pendingApprovals.length > 0
      ? `${agent.pendingApprovals.length} 待确认`
      : running
        ? "运行中"
        : progress.total > 0
          ? `${progress.done}/${progress.total}`
          : null;

  const closeTransient = () => {
    setUtility(null);
    setSearchOpen(false);
    setMobileSidebarOpen(false);
  };
  const goToModelSetup = () => {
    closeTransient();
    setModelSetupTarget("model");
    setView("settings");
  };
  const openView = (next: AppView) => {
    closeTransient();
    setModelSetupTarget(null);
    setView(next);
    if (next !== "chat") setRailOpen(false);
  };
  const openSession = (id: string) => {
    void agent.selectSession(id);
    closeTransient();
    setModelSetupTarget(null);
    setView("chat");
  };
  const newConversation = async () => {
    await agent.createNewSession();
    closeTransient();
    setModelSetupTarget(null);
    setView("chat");
    setRailOpen(false);
  };
  const toggleSidebar = () => {
    if (narrow) setMobileSidebarOpen((open) => !open);
    else setLeftCollapsed((value) => !value);
  };
  const openRail = () => {
    setUtility(null);
    setSearchOpen(false);
    setRailOpen(true);
  };
  const scrollToApprovals = () => {
    window.requestAnimationFrame(() => {
      const zone = document.querySelector<HTMLElement>(".pr-approval-zone");
      const scroller = document.querySelector<HTMLElement>(".pr-chat-scroll");
      if (!zone || !scroller) return;
      const top = Math.max(0, zone.offsetTop - 84);
      if (typeof scroller.scrollTo === "function") {
        scroller.scrollTo({ top, behavior: "smooth" });
      } else {
        scroller.scrollTop = top;
      }
    });
  };
  const revealApprovals = () => {
    closeTransient();
    setView("chat");
    setRailOpen(true);
    scrollToApprovals();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (searchOpen) setSearchOpen(false);
        else if (utility) setUtility(null);
        else if (mobileSidebarOpen) setMobileSidebarOpen(false);
        else if (railOpen && viewportWidth <= 1240) setRailOpen(false);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setUtility(null);
        setSearchOpen(true);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") {
        if (view === "settings") return;
        event.preventDefault();
        setUtility(null);
        setSearchOpen(false);
        setView("chat");
        setRailOpen(false);
        void createNewSessionRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileSidebarOpen, railOpen, searchOpen, utility, view, viewportWidth]);

  if (agent.booting) {
    return (
      <div className="pr-prism-boot">
        <span className="pr-boot-logo">
          <BrandMark size={52} />
        </span>
        <h1>正在打开 Prism</h1>
        <p>连接本地工作区…</p>
        <span className="pr-boot-line" aria-hidden="true" />
      </div>
    );
  }
  if (agent.authRequired) {
    return (
      <AuthPairing error={agent.error} onSubmit={agent.submitAuthToken} />
    );
  }
  if (!agent.health) {
    return (
      <div className="pr-prism-boot" role="alert">
        <span className="pr-boot-logo">
          <BrandMark size={52} />
        </span>
        <h1>没能打开 Prism</h1>
        <p>{agent.error ?? "本地服务还没有响应。请确认 Prism 已在本机启动，然后再试一次。"}</p>
        <button
          type="button"
          className="pr-button pr-button-primary"
          onClick={agent.retryBootstrap}
        >
          再试一次
        </button>
      </div>
    );
  }

  const searchDialog = (
    <SearchDialog
      open={searchOpen}
      sessions={agent.allSessions}
      tasks={agent.tasks}
      projects={agent.projects}
      onClose={() => setSearchOpen(false)}
      onOpenSession={openSession}
      onOpenTasks={() => openView("tasks")}
      onOpenProjects={() => openView("projects")}
      onOpenHistory={() => openView("history")}
      onNewConversation={() => void newConversation()}
      onOpenSettings={() => openView("settings")}
    />
  );

  if (view === "settings") {
    return (
      <>
        <div className="pr-settings-root">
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
            onOpenCommand={() => {
              setUtility(null);
              setSearchOpen(true);
            }}
            onOpenUser={() => setUtility("user")}
            onBack={() => {
              closeTransient();
              setModelSetupTarget(null);
              setView("chat");
            }}
            initialCategoryId={modelSetupTarget ?? undefined}
            modelSetupHint={needsModelSetup}
          />
        </div>
        <UtilityPanel
          kind={utility}
          health={agent.health}
          session={agent.activeSession}
          approvals={agent.pendingApprovals}
          connection={agent.connection}
          onClose={() => setUtility(null)}
          onOpenSettings={() => setUtility(null)}
          onOpenInspector={revealApprovals}
          onRefreshSession={() => {
            if (agent.activeId) void agent.selectSession(agent.activeId);
          }}
        />
        {searchDialog}
        {agent.pendingApprovals.length > 0 && (
          <div className="pr-settings-approval" role="alert">
            <Icon name="shield" size={15} />
            <span>{agent.pendingApprovals.length} 项操作等你确认。</span>
            <button type="button" className="pr-text-btn" onClick={revealApprovals}>
              去处理
            </button>
          </div>
        )}
      </>
    );
  }

  const composer = (
    <Composer
      disabled={!agent.activeId}
      running={running}
      models={agent.health.models ?? []}
      defaultModel={agent.health.defaultModel ?? null}
      providers={agent.health.providers ?? []}
      workspace={agent.currentWorkspace}
      workspaces={agent.currentProject?.workspaces ?? []}
      onSelectWorkspace={(id) => void agent.selectWorkspace(id)}
      onSend={agent.send}
      onStop={() => void agent.stop()}
      permissionMode={permissionMode}
      effectivePermissionMode={effectivePermissionMode}
      modeDiffers={
        running &&
        effectivePermissionMode !== null &&
        effectivePermissionMode !== permissionMode
      }
      onPermissionModeChange={(mode) => void agent.setPermissionMode(mode)}
      onLoadContext={agent.loadContextUsage}
      demo={Boolean(agent.health.model.demo)}
      needsModelSetup={needsModelSetup}
      onOpenModelSetup={goToModelSetup}
    />
  );

  let page: React.ReactNode;
  if (view === "chat") {
    page = (
      <ChatView
        agent={agent}
        composer={composer}
        permissionMode={permissionMode}
        onOpenRail={openRail}
        onOpenSession={openSession}
        railOpen={railOpen}
      />
    );
  } else {
    let content: React.ReactNode;
    if (view === "projects") {
      content = (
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
          cloud={{
            listGitProviders: agent.listCloudGitProviders,
            listGitRepos: agent.listCloudGitRepos,
            cloneCloudWorkspace: agent.cloneCloudWorkspace,
            loadCloudStatus: agent.loadCloudWorkspaceStatus,
            pullCloudWorkspace: agent.pullCloudWorkspace,
            loadCloudDiff: agent.loadCloudWorkspaceDiff,
            pushCloudWorkspace: agent.pushCloudWorkspace,
            loadCloudBranches: agent.loadCloudWorkspaceBranches,
            checkoutCloudWorkspace: agent.checkoutCloudWorkspace,
            deleteCloudWorkspace: agent.deleteCloudWorkspace,
          }}
        />
      );
    } else if (view === "history") {
      content = (
        <SessionHistoryView
          sessions={agent.allSessions}
          projects={agent.projects}
          activeId={agent.activeId}
          onOpen={openSession}
          onArchive={agent.setArchived}
        />
      );
    } else if (view === "tasks") {
      content = (
        <TasksView
          tasks={agent.tasks}
          scheduled={false}
          workspaceName={agent.currentWorkspace?.name ?? null}
          permissionMode={permissionMode}
          models={agent.health.models ?? []}
          defaultModel={agent.health.defaultModel ?? null}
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
          onOpenSession={openSession}
          onAdd={agent.addTask}
          onStatus={(id, status) => void agent.setTaskStatus(id, status)}
          onRemove={(id) => void agent.removeTask(id)}
        />
      );
    } else if (view === "scheduled") {
      content = (
        <SchedulesView
          sessions={agent.allSessions.filter((session) => session.scope !== "cloud")}
          activeId={agent.activeId}
        />
      );
    } else if (view === "extensions") {
      content = <ExtensionsView tools={agent.tools} />;
    } else if (view === "library" || view === "memory") {
      content = (
        <div className="pr-knowledge-page">
          <div className="pr-knowledge-tabs" role="tablist" aria-label="资料类型">
            <button
              type="button"
              role="tab"
              aria-selected={view === "library"}
              className={"pr-knowledge-tab" + (view === "library" ? " is-active" : "")}
              onClick={() => setView("library")}
            >
              <Icon name="folder" size={15} />
              文件
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "memory"}
              className={"pr-knowledge-tab" + (view === "memory" ? " is-active" : "")}
              onClick={() => setView("memory")}
            >
              <Icon name="layers" size={15} />
              记忆与笔记
            </button>
          </div>
          {view === "library" ? (
            <LibraryView workspace={agent.currentWorkspace} />
          ) : (
            <MemoryView />
          )}
        </div>
      );
    } else {
      content = <RemoteView />;
    }
    page = (
      <div className="pr-page-scroll">
        <div className="pr-view-host">{content}</div>
      </div>
    );
  }

  return (
    <div className="pr-app">
      <a className="pr-skip-link" href="#prism-main">
        跳到主要内容
      </a>
      <Sidebar
        projects={agent.projects}
        currentProject={agent.currentProject}
        currentWorkspace={agent.currentWorkspace}
        allSessions={agent.allSessions}
        activeId={agent.activeId}
        tasks={agent.tasks}
        view={view}
        open={sidebarVisible}
        collapsed={!narrow && leftCollapsed}
        advanced={advanced}
        onAdvancedChange={setAdvanced}
        onClose={() => setMobileSidebarOpen(false)}
        onToggleCollapse={toggleSidebar}
        onNewConversation={() => void newConversation()}
        onSearch={() => setSearchOpen(true)}
        onOpenSession={openSession}
        onView={openView}
        onSelectProject={(id) => void agent.selectProject(id)}
        onSelectWorkspace={(id) => void agent.selectWorkspace(id)}
      />
      {narrow && sidebarVisible && (
        <button
          type="button"
          className="pr-sidebar-scrim"
          aria-label="关闭导航"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      <div className="pr-workspace">
        <Header
          view={view}
          viewTitle={VIEW_TITLES[view]}
          activeSession={agent.activeSession}
          isHome={isHome}
          workspaces={agent.currentProject?.workspaces ?? []}
          currentWorkspace={agent.currentWorkspace}
          sidebarCollapsed={narrow || leftCollapsed}
          onSelectWorkspace={(id) => void agent.selectWorkspace(id)}
          onToggleSidebar={toggleSidebar}
          onRename={agent.rename}
          onOpenSearch={() => setSearchOpen(true)}
          onOpenSettings={() => openView("settings")}
          onToggleRail={() => setRailOpen((value) => !value)}
          railOpen={railOpen}
          railAvailable={view === "chat" && !isHome}
          railBadge={railBadge}
          railUrgent={agent.pendingApprovals.length > 0}
          pendingCount={agent.pendingApprovals.length}
          onOpenApprovals={revealApprovals}
        />
        <div className="pr-body">
          <main className="pr-main" id="prism-main" tabIndex={-1} ref={mainRef}>
            {page}
          </main>
          {view === "chat" && railOpen && (
            <>
              {viewportWidth <= 1240 && (
                <button
                  type="button"
                  className="pr-rail-scrim"
                  aria-label="关闭执行现场"
                  onClick={() => setRailOpen(false)}
                />
              )}
              <RightRail
                plan={agent.plan}
                activity={agent.activity}
                running={running}
                approvals={agent.pendingApprovals}
                messages={agent.messages}
                health={agent.health}
                workspace={agent.currentWorkspace}
                permissionMode={permissionMode}
                effectivePermissionMode={effectivePermissionMode}
                onClose={() => setRailOpen(false)}
                onViewApprovals={() => {
                  if (viewportWidth <= 1240) setRailOpen(false);
                  scrollToApprovals();
                }}
              />
            </>
          )}
        </div>
      </div>
      {viewportWidth <= 760 && !sidebarVisible && (
        <MobileTabBar
          view={view}
          onView={openView}
          onNewConversation={() => void newConversation()}
        />
      )}
      {searchDialog}
    </div>
  );
}
