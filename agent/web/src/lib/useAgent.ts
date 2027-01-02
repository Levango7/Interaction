import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPermissionMode } from "./types.js";
import { loadMode } from "./mode.js";
import {
  ApiError,
  checkoutCloudWorkspace as apiCheckoutCloudWorkspace,
  cloneCloudWorkspace as apiCloneCloudWorkspace,
  createProject,
  createSession,
  createTask,
  createWorkspace,
  deleteCloudWorkspace as apiDeleteCloudWorkspace,
  deleteSession,
  deleteTask,
  getCloudWorkspaceBranches,
  getCloudWorkspaceDiff,
  getCloudWorkspaceStatus,
  getHealth,
  getContextUsage,
  getGitStatus,
  getProjects,
  getSession,
  getTasks,
  getTools,
  getWorkspaceChanges,
  listGitRepos,
  listSessions,
  pullCloudWorkspace as apiPullCloudWorkspace,
  pushCloudWorkspace as apiPushCloudWorkspace,
  resolveApproval,
  resumeSession,
  revertWorkspaceChange,
  sendMessage,
  setAuthToken,
  streamEvents,
  cancelRun,
  renameSession,
  updateSessionArchived,
  updateSessionPermissionMode,
  updateTask,
  type ResumeOptions,
  type SendOptions,
} from "./api.js";
import { desktopApi, type DesktopBootstrap } from "./desktop.js";
import { errorMessage } from "./errorMessage.js";
import type {
  AgentEvent,
  Approval,
  ChatMessage,
  CloudCheckoutOutcome,
  CloudCloneInput,
  CloudDeleteOutcome,
  CloudPullOutcome,
  CloudPushOutcome,
  CloudWorkspaceBranches,
  CloudWorkspaceStatus,
  GitProviderId,
  GitProviderStatus,
  GitRepo,
  Health,
  PermissionMode,
  Plan,
  ProjectWithWorkspaces,
  ResumableRun,
  Session,
  SessionDetail,
  Task,
  ToolCatalogEntry,
  UsageSnapshot,
  Workspace,
  WorkspaceChange,
} from "./types.js";

type Connection = "connecting" | "live" | "offline";

function upsertMessage(messages: ChatMessage[], message: ChatMessage): ChatMessage[] {
  const index = messages.findIndex((item) => item.id === message.id);
  if (index < 0) return [...messages, message];
  const next = messages.slice();
  next[index] = message;
  return next;
}

function upsertApproval(approvals: Approval[], approval: Approval): Approval[] {
  const index = approvals.findIndex((item) => item.id === approval.id);
  if (index < 0) return [...approvals, approval];
  const next = approvals.slice();
  next[index] = approval;
  return next;
}

/**
 * 统一错误出口：把异常经 errorMessage 转成中文再写入 error 状态。
 * 放在模块作用域（而非 hook 内的 useCallback），这样各 catch 处引用它不会触发
 * react-hooks/exhaustive-deps 的新警告（agent lint 的 warning 数有硬上限）。
 */
function reportError(
  setError: (message: string | null) => void,
  cause: unknown,
): void {
  setError(errorMessage(cause));
}

export function useAgent() {
  const [health, setHealth] = useState<Health | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [projects, setProjects] = useState<ProjectWithWorkspaces[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const [currentWorkspaceId, setCurrentWorkspaceId] = useState<string | null>(
    null,
  );
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tasksFor, setTasksFor] = useState<string | null>(null);
  const [tools, setTools] = useState<ToolCatalogEntry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  /* 当前会话的写工具变更账本（GET /api/sessions/:id/changes），供 diff 面板与撤销。 */
  const [changes, setChanges] = useState<WorkspaceChange[]>([]);
  const [streaming, setStreaming] = useState<Record<string, string>>({});
  const [runId, setRunId] = useState<string | null>(null);
  /* 本次 run 实际生效的审批策略：只来自后端发布的事件/详情，绝不由前端推断。 */
  const [activeRunPermissionMode, setActiveRunPermissionMode] =
    useState<PermissionMode | null>(null);
  /* 可续跑快照：来自会话详情或 run 终态事件；只在无活动 run 时提供「继续」入口。 */
  const [resumable, setResumable] = useState<ResumableRun | null>(null);
  /* 本次 run 的估算花费：累计 usage.updated（主模型）与 usage.side（子代理/验证器/摘要）
     载荷里的 cost.total；新 run 重置、run 结束定格；token 统计仍只走 /api/usage/summary。 */
  const [runCost, setRunCost] = useState<{ total: number; currency: string } | null>(
    null,
  );
  const [connection, setConnection] = useState<Connection>("connecting");
  const [activity, setActivity] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const resumingRef = useRef(false);
  const [booting, setBooting] = useState(true);
  const [bootEpoch, setBootEpoch] = useState(0);
  const [authRequired, setAuthRequired] = useState(false);
  const pairingAttemptRef = useRef(false);
  const [desktopInfo, setDesktopInfo] = useState<DesktopBootstrap | null>(null);
  const lastSeqRef = useRef(0);
  const activeIdRef = useRef<string | null>(null);
  const creatingRef = useRef(false);
  /* 每个会话的 permission PATCH 最新请求序号：快速切换时旧响应/旧失败不能覆盖新状态。 */
  const permissionSeqRef = useRef(new Map<string, number>());
  const [streamEpoch, setStreamEpoch] = useState(0);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const selectSession = useCallback(async (id: string) => {
    activeIdRef.current = id;
    lastSeqRef.current = 0;
    setActiveId(id);
    setDetail(null);
    setChanges([]);
    setStreaming({});
    setRunId(null);
    setActiveRunPermissionMode(null);
    setResumable(null);
    setError(null);
    setActivity(null);
    try {
      const [data, changeResult] = await Promise.all([
        getSession(id),
        getWorkspaceChanges(id).catch(() => ({ changes: [] as WorkspaceChange[] })),
      ]);
      if (activeIdRef.current !== id) return;
      lastSeqRef.current = data.lastSeq;
      setDetail(data);
      setChanges(changeResult.changes);
      setRunId(data.activeRunId ?? null);
      setResumable(data.resumable ?? null);
      setActiveRunPermissionMode(
        isPermissionMode(data.activeRunPermissionMode)
          ? data.activeRunPermissionMode
          : null,
      );
      if (data.session.projectId) setCurrentProjectId(data.session.projectId);
      if (data.session.workspaceId) {
        setCurrentWorkspaceId(data.session.workspaceId);
      }
      if (data.approvals.some((approval) => approval.status === "pending")) {
        setInspectorOpen(true);
      }
      setStreamEpoch((value) => value + 1);
      setSessions((current) =>
        current.map((session) =>
          session.id === data.session.id ? data.session : session,
        ),
      );
    } catch (cause) {
      if (activeIdRef.current !== id) return;
      reportError(setError, cause);
    }
  }, []);

  const createNewSession = useCallback(async () => {
    if (creatingRef.current) return null;
    creatingRef.current = true;
    setError(null);
    const reusable = sessions.find(
      (session) =>
        session.status === "idle" &&
        session.title === "新会话" &&
        (!currentWorkspaceId || session.workspaceId === currentWorkspaceId),
    );
    if (reusable) {
      setSessionsOpen(false);
      await selectSession(reusable.id);
      creatingRef.current = false;
      return reusable;
    }
    try {
      const { session } = await createSession(
        undefined,
        currentWorkspaceId ?? undefined,
      );
      setSessions((current) => [session, ...current]);
      setSessionsOpen(false);
      await selectSession(session.id);
      return session;
    } catch (cause) {
      reportError(setError, cause);
      return null;
    } finally {
      creatingRef.current = false;
    }
  }, [sessions, selectSession, currentWorkspaceId]);

  const refreshTasks = useCallback(async (projectId: string) => {
    const data = await getTasks(projectId).catch(() => ({ tasks: [] }));
    setTasks(data.tasks);
    setTasksFor(projectId);
  }, []);

  const selectProject = useCallback(
    async (projectId: string) => {
      const project = projects.find((item) => item.id === projectId);
      if (!project) return;
      const workspace =
        project.workspaces.find((item) => item.isDefault) ??
        project.workspaces[0];
      setCurrentProjectId(project.id);
      setCurrentWorkspaceId(workspace?.id ?? null);
      await refreshTasks(project.id);
      const target =
        sessions.find(
          (session) =>
            session.projectId === project.id &&
            (!workspace || session.workspaceId === workspace.id),
        ) ?? sessions.find((session) => session.projectId === project.id);
      if (target) {
        await selectSession(target.id);
      } else if (workspace) {
        const created = await createSession(undefined, workspace.id);
        setSessions((current) => [created.session, ...current]);
        await selectSession(created.session.id);
      }
    },
    [projects, refreshTasks, selectSession, sessions],
  );

  const selectWorkspace = useCallback(
    async (workspaceId: string) => {
      /* 不能只看 currentProjectId：ProjectsView 里点某个项目的 workspace 时，
         project 的 state 更新还没发生；跨项目的 workspace 选择会静默返回，
         或先被 selectProject 的默认 workspace/会话覆盖。直接按 workspace 归属定位项目。 */
      const project = projects.find((item) =>
        item.workspaces.some((workspace) => workspace.id === workspaceId),
      );
      const workspace = project?.workspaces.find((item) => item.id === workspaceId);
      if (!workspace || !project) return;
      setCurrentProjectId(project.id);
      setCurrentWorkspaceId(workspace.id);
      await refreshTasks(project.id);
      const target = sessions.find(
        (session) => session.workspaceId === workspace.id,
      );
      if (target) {
        await selectSession(target.id);
      } else {
        const created = await createSession(undefined, workspace.id);
        setSessions((current) => [created.session, ...current]);
        await selectSession(created.session.id);
      }
    },
    [projects, refreshTasks, selectSession, sessions],
  );

  const createNewProject = useCallback(
    async (name: string, root?: string) => {
      try {
        const created = await createProject(name, root);
        const projectData = await getProjects();
        setProjects(projectData.projects);
        setCurrentProjectId(created.project.id);
        setCurrentWorkspaceId(created.workspace.id);
        await refreshTasks(created.project.id);
        const session = await createSession(undefined, created.workspace.id);
        setSessions((current) => [session.session, ...current]);
        await selectSession(session.session.id);
        return created.project;
      } catch (cause) {
        reportError(setError, cause);
        return null;
      }
    },
    [refreshTasks, selectSession],
  );

  const createNewWorkspace = useCallback(
    async (name: string, root: string, isDefault = false) => {
      if (!currentProjectId) return null;
      try {
        const created = await createWorkspace(
          currentProjectId,
          name,
          root,
          isDefault,
        );
        const projectData = await getProjects();
        setProjects(projectData.projects);
        setCurrentWorkspaceId(created.workspace.id);
        await refreshTasks(currentProjectId);
        return created.workspace;
      } catch (cause) {
        reportError(setError, cause);
        return null;
      }
    },
    [currentProjectId, refreshTasks],
  );

  const listCloudGitProviders = useCallback(async (): Promise<GitProviderStatus[]> => {
    try {
      return (await getGitStatus()).providers;
    } catch (cause) {
      reportError(setError, cause);
      return [];
    }
  }, []);

  const listCloudGitRepos = useCallback(
    async (provider: GitProviderId): Promise<GitRepo[]> => {
      try {
        return (await listGitRepos(provider)).repos;
      } catch (cause) {
        reportError(setError, cause);
        return [];
      }
    },
    [],
  );

  const cloneCloudWorkspace = useCallback(
    async (input: CloudCloneInput): Promise<Workspace | null> => {
      if (!currentProjectId) return null;
      try {
        const created = await apiCloneCloudWorkspace(currentProjectId, input);
        const projectData = await getProjects();
        setProjects(projectData.projects);
        setCurrentWorkspaceId(created.workspace.id);
        await refreshTasks(currentProjectId);
        return created.workspace;
      } catch (cause) {
        reportError(setError, cause);
        throw cause;
      }
    },
    [currentProjectId, refreshTasks],
  );

  const loadCloudWorkspaceStatus = useCallback(
    async (workspaceId: string): Promise<CloudWorkspaceStatus | null> => {
      try {
        return (await getCloudWorkspaceStatus(workspaceId)).status;
      } catch (cause) {
        reportError(setError, cause);
        throw cause;
      }
    },
    [],
  );

  const pullCloudWorkspace = useCallback(
    async (workspaceId: string): Promise<CloudPullOutcome> => {
      try {
        const result = await apiPullCloudWorkspace(workspaceId);
        const projectData = await getProjects();
        setProjects(projectData.projects);
        return { ok: true, workspace: result.workspace, status: result.status };
      } catch (cause) {
        const code = cause instanceof ApiError ? cause.code : "pull_failed";
        const message = cause instanceof Error ? cause.message : String(cause);
        if (
          code !== "git_pull_not_fast_forward" &&
          code !== "git_pull_dirty_worktree"
        ) {
          reportError(setError, cause);
        }
        let status: CloudWorkspaceStatus | null = null;
        if (
          cause instanceof ApiError &&
          cause.details &&
          typeof cause.details === "object"
        ) {
          const maybe = (cause.details as { status?: CloudWorkspaceStatus }).status;
          if (maybe && typeof maybe === "object") status = maybe;
        }
        if (!status) {
          try {
            status = (await getCloudWorkspaceStatus(workspaceId)).status;
          } catch {
            status = null;
          }
        }
        return { ok: false, code, message, status };
      }
    },
    [],
  );

  const loadCloudWorkspaceDiff = useCallback(
    async (workspaceId: string): Promise<string | null> => {
      try {
        return (await getCloudWorkspaceDiff(workspaceId)).diff.stat;
      } catch (cause) {
        reportError(setError, cause);
        throw cause;
      }
    },
    [],
  );

  const pushCloudWorkspace = useCallback(
    async (workspaceId: string, message: string): Promise<CloudPushOutcome> => {
      try {
        const result = await apiPushCloudWorkspace(workspaceId, message);
        const projectData = await getProjects();
        setProjects(projectData.projects);
        return {
          ok: true,
          workspace: result.workspace,
          status: result.status,
          committed: result.committed,
        };
      } catch (cause) {
        const code = cause instanceof ApiError ? cause.code : "push_failed";
        const detail = cause instanceof Error ? cause.message : String(cause);
        if (
          code !== "git_push_rejected" &&
          code !== "git_nothing_to_commit" &&
          code !== "confirmation_required" &&
          code !== "invalid_commit_message"
        ) {
          reportError(setError, cause);
        }
        let status: CloudWorkspaceStatus | null = null;
        if (
          cause instanceof ApiError &&
          cause.details &&
          typeof cause.details === "object"
        ) {
          const maybe = (cause.details as { status?: CloudWorkspaceStatus }).status;
          if (maybe && typeof maybe === "object") status = maybe;
        }
        if (!status) {
          try {
            status = (await getCloudWorkspaceStatus(workspaceId)).status;
          } catch {
            status = null;
          }
        }
        return { ok: false, code, message: detail, status };
      }
    },
    [],
  );

  const loadCloudWorkspaceBranches = useCallback(
    async (workspaceId: string): Promise<CloudWorkspaceBranches | null> => {
      try {
        return (await getCloudWorkspaceBranches(workspaceId)).branches;
      } catch (cause) {
        reportError(setError, cause);
        throw cause;
      }
    },
    [],
  );

  const checkoutCloudWorkspace = useCallback(
    async (
      workspaceId: string,
      branch: string,
    ): Promise<CloudCheckoutOutcome> => {
      try {
        const result = await apiCheckoutCloudWorkspace(workspaceId, branch);
        const projectData = await getProjects();
        setProjects(projectData.projects);
        return { ok: true, workspace: result.workspace, status: result.status };
      } catch (cause) {
        const code = cause instanceof ApiError ? cause.code : "checkout_failed";
        const message = cause instanceof Error ? cause.message : String(cause);
        if (
          code !== "git_checkout_dirty" &&
          code !== "git_branch_not_found" &&
          code !== "invalid_branch"
        ) {
          reportError(setError, cause);
        }
        let status: CloudWorkspaceStatus | null = null;
        if (
          cause instanceof ApiError &&
          cause.details &&
          typeof cause.details === "object"
        ) {
          const maybe = (cause.details as { status?: CloudWorkspaceStatus }).status;
          if (maybe && typeof maybe === "object") status = maybe;
        }
        if (!status) {
          try {
            status = (await getCloudWorkspaceStatus(workspaceId)).status;
          } catch {
            status = null;
          }
        }
        return { ok: false, code, message, status };
      }
    },
    [],
  );

  const deleteCloudWorkspace = useCallback(
    async (workspaceId: string): Promise<CloudDeleteOutcome> => {
      try {
        await apiDeleteCloudWorkspace(workspaceId);
        const projectData = await getProjects();
        setProjects(projectData.projects);
        if (currentWorkspaceId === workspaceId) {
          const project =
            projectData.projects.find((item) => item.id === currentProjectId) ??
            projectData.projects[0];
          const fallback =
            project?.workspaces.find((item) => item.id !== workspaceId) ??
            project?.workspaces[0];
          setCurrentWorkspaceId(fallback?.id ?? projectData.defaultWorkspaceId);
        }
        return { ok: true };
      } catch (cause) {
        const code = cause instanceof ApiError ? cause.code : "delete_failed";
        const message = cause instanceof Error ? cause.message : String(cause);
        reportError(setError, cause);
        return { ok: false, code, message };
      }
    },
    [currentProjectId, currentWorkspaceId],
  );

  const addTask = useCallback(
    async (title: string, scheduleAt?: number | null) => {
      if (!currentProjectId || !currentWorkspaceId) return null;
      try {
        const created = await createTask({
          projectId: currentProjectId,
          workspaceId: currentWorkspaceId,
          title,
          scheduleAt: scheduleAt ?? null,
        });
        setTasks((current) => [created.task, ...current]);
        return created.task;
      } catch (cause) {
        reportError(setError, cause);
        return null;
      }
    },
    [currentProjectId, currentWorkspaceId],
  );

  const setTaskStatus = useCallback(
    async (taskId: string, status: Task["status"]) => {
      try {
        const updated = await updateTask(taskId, { status });
        setTasks((current) =>
          current.map((task) => (task.id === taskId ? updated.task : task)),
        );
      } catch (cause) {
        reportError(setError, cause);
      }
    },
    [],
  );

  /** 把任务关联到启动它的会话（供任务列表跳回对应对话）。 */
  const linkTaskSession = useCallback(
    async (taskId: string, sessionId: string): Promise<boolean> => {
      try {
        const updated = await updateTask(taskId, { sessionId });
        setTasks((current) =>
          current.map((task) => (task.id === taskId ? updated.task : task)),
        );
        return true;
      } catch (cause) {
        reportError(setError, cause);
        return false;
      }
    },
    [],
  );

  const removeTask = useCallback(async (taskId: string) => {
    try {
      await deleteTask(taskId);
      setTasks((current) => current.filter((task) => task.id !== taskId));
    } catch (cause) {
      reportError(setError, cause);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setBooting(true);
      setConnection("connecting");
      setError(null);
      try {
        // 桌面端先握手：拿到 API 基址与一次性令牌，**之后**才能发任何 /api 请求
        // （除 /api/health 外都要带 Bearer）。浏览器态这段直接跳过。
        const desktop = desktopApi();
        if (desktop) {
          const boot = await desktop.bootstrap();
          if (cancelled) return;
          setAuthToken(boot.token);
          setDesktopInfo(boot);
        }
        const [healthData, sessionData, projectData, toolData] =
          await Promise.all([
            getHealth(),
            listSessions(),
            getProjects(),
            getTools().catch(() => ({ tools: [] })),
          ]);
        if (cancelled) return;
        setHealth(healthData);
        setProjects(projectData.projects);
        setTools(toolData.tools);
        const project =
          projectData.projects.find(
            (item) => item.id === projectData.defaultProjectId,
          ) ?? projectData.projects[0];
        const workspace =
          project?.workspaces.find(
            (item) => item.id === projectData.defaultWorkspaceId,
          ) ??
          project?.workspaces.find((item) => item.isDefault) ??
          project?.workspaces[0];
        if (project) setCurrentProjectId(project.id);
        if (workspace) setCurrentWorkspaceId(workspace.id);
        if (project) {
          const taskData = await getTasks(project.id).catch(() => ({ tasks: [] }));
          if (!cancelled) {
            setTasks(taskData.tasks);
            setTasksFor(project.id);
          }
        }
        const existing = sessionData.sessions;
        const first =
          existing.find(
            (session) =>
              (!workspace || session.workspaceId === workspace.id) &&
              (!project || session.projectId === project.id),
          ) ?? existing[0];
        if (first) {
          setSessions(existing);
          await selectSession(first.id);
        } else {
          const created = await createSession(
            undefined,
            workspace?.id ?? projectData.defaultWorkspaceId,
          );
          if (cancelled) return;
          setSessions([created.session]);
          await selectSession(created.session.id);
        }
        if (!cancelled) {
          pairingAttemptRef.current = false;
          setAuthRequired(false);
        }
      } catch (cause) {
        if (!cancelled) {
          if (cause instanceof ApiError && cause.status === 401) {
            /* 浏览器态没有桌面宿主的自动令牌：显示配对页，让用户粘贴
               AGENT_AUTH_TOKEN；输入后再带 Bearer 重试整个 bootstrap。 */
            setAuthRequired(true);
            setError(
              pairingAttemptRef.current
                ? "令牌不正确或已失效，请重新输入。"
                : null,
            );
            pairingAttemptRef.current = false;
          } else {
            pairingAttemptRef.current = false;
            reportError(setError, cause);
          }
          setConnection("offline");
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectSession, bootEpoch]);

  const handleEvent = useCallback((event: AgentEvent) => {
    if (event.sessionId !== activeIdRef.current) return;
    lastSeqRef.current = Math.max(lastSeqRef.current, event.seq);
    setConnection("live");
    const payload = event.payload;

    if (event.type === "session.updated") {
      const session = payload.session as Session | undefined;
      if (!session) return;
      setSessions((current) =>
        current.map((item) => (item.id === session.id ? session : item)),
      );
      setDetail((current) =>
        current && current.session.id === session.id
          ? { ...current, session }
          : current,
      );
      return;
    }

    if (event.type === "message.created" || event.type === "message.completed") {
      const message = payload.message as ChatMessage | undefined;
      if (!message) return;
      setDetail((current) =>
        current
          ? { ...current, messages: upsertMessage(current.messages, message) }
          : current,
      );
      setStreaming((current) => {
        if (!(message.id in current)) return current;
        const next = { ...current };
        delete next[message.id];
        return next;
      });
      if (message.role === "tool") setActivity(null);
      return;
    }

    if (event.type === "message.delta") {
      const messageId = String(payload.messageId ?? "");
      const delta = String(payload.delta ?? "");
      if (!messageId || !delta) return;
      setStreaming((current) => ({
        ...current,
        [messageId]: (current[messageId] ?? "") + delta,
      }));
      setActivity(null);
      return;
    }

    if (event.type === "approval.requested") {
      const approval = payload.approval as Approval | undefined;
      if (!approval) return;
      setDetail((current) =>
        current
          ? { ...current, approvals: upsertApproval(current.approvals, approval) }
          : current,
      );
      setInspectorOpen(true);
      return;
    }

    if (event.type === "approval.resolved") {
      const approval = payload.approval as Approval | undefined;
      if (!approval) return;
      setDetail((current) =>
        current
          ? { ...current, approvals: upsertApproval(current.approvals, approval) }
          : current,
      );
      return;
    }

    if (event.type === "plan.updated") {
      const plan = payload.plan as Plan | undefined;
      if (!plan) return;
      setDetail((current) => (current ? { ...current, plan } : current));
      return;
    }

    if (event.type === "workspace.changed") {
      const change = payload.change as WorkspaceChange | undefined;
      if (!change) return;
      setChanges((current) => [
        change,
        ...current.filter((item) => item.id !== change.id),
      ]);
      return;
    }

    if (event.type === "tool.started") {
      setActivity("正在执行 " + String(payload.name ?? "工具"));
      return;
    }
    if (event.type === "tool.completed") {
      setActivity("工具 " + String(payload.name ?? "") + " 已完成");
      return;
    }
    /* usage.updated = 主循环模型回报；usage.side = 子代理/验证器/滚动摘要的 side-call。
       两者都只累计金额（成本货币主单位）作为本次 run 的花费落点；token 统计仍只走
       /api/usage/summary，不在事件里重建第二套口径。 */
    if (event.type === "usage.updated" || event.type === "usage.side") {
      const usage = payload.usage;
      const cost =
        usage && typeof usage === "object"
          ? (usage as Record<string, unknown>).cost
          : null;
      if (cost && typeof cost === "object") {
        const record = cost as Record<string, unknown>;
        const total = typeof record.total === "number" ? record.total : null;
        const currency = typeof record.currency === "string" ? record.currency : null;
        if (total !== null && currency !== null) {
          setRunCost((previous) => ({
            total: (previous?.total ?? 0) + total,
            currency,
          }));
        }
      }
      return;
    }
    if (event.type === "run.started") {
      const id = typeof payload.runId === "string" ? payload.runId : null;
      if (id) setRunId(id);
      /* 生效值只认后端发布的 payload；单次覆盖/自动续跑/宿主重算都由后端定。 */
      setActiveRunPermissionMode(
        isPermissionMode(payload.permissionMode) ? payload.permissionMode : null,
      );
      /* 新 run 从零累计花费；run 结束不清零，让结束后的花费落点留在界面上。 */
      setRunCost(null);
      setResumable(null);
      setActivity("Agent 正在思考");
      return;
    }
    if (
      event.type === "run.completed" ||
      event.type === "run.cancelled" ||
      event.type === "run.failed"
    ) {
      setRunId(null);
      setActiveRunPermissionMode(null);
      setActivity(null);
      setStreaming({});
      if (event.type === "run.completed") {
        setResumable(null);
      } else if (
        event.type === "run.failed" &&
        payload.autoResume &&
        typeof payload.autoResume === "object"
      ) {
        /* 已安排自动续跑：等待窗口内不显示手动「继续运行」横幅，避免闪烁。 */
        setResumable(null);
      } else {
        /* failed / cancelled 都会落 checkpoint；run.started 时再清空。 */
        setResumable({
          status: event.type === "run.cancelled" ? "cancelled" : "failed",
          goal: "",
          lastError:
            typeof payload.message === "string" ? payload.message : null,
          mode: null,
          updatedAt: Date.now(),
        });
      }
      if (event.type === "run.failed") {
        setError(errorMessage(payload.message ?? "Agent run failed"));
      }
      return;
    }
  }, []);

  /** 浏览器配对：令牌只交给 API 客户端内存；下一次 boot 用 Bearer 重试。 */
  const submitAuthToken = useCallback((raw: string) => {
    const token = raw.trim();
    if (!token) return;
    pairingAttemptRef.current = true;
    setAuthToken(token);
    setAuthRequired(false);
    setError(null);
    setBootEpoch((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!activeId || streamEpoch === 0) return;
    if (!detail || detail.session.id !== activeId) return;
    const controller = new AbortController();
    let closed = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    setConnection("connecting");

    const connect = async () => {
      if (closed) return;
      try {
        await streamEvents(
          activeId,
          lastSeqRef.current,
          controller.signal,
          handleEvent,
          () => setConnection("live"),
        );
        if (!closed) {
          setConnection("offline");
          retryTimer = setTimeout(connect, 1200);
        }
      } catch (cause) {
        if (closed || controller.signal.aborted) return;
        setConnection("offline");
        if (cause instanceof ApiError) setError(errorMessage(cause));
        retryTimer = setTimeout(connect, 1800);
      }
    };
    void connect();

    return () => {
      closed = true;
      controller.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [activeId, streamEpoch, detail?.session.id, handleEvent]);

  /**
   * 按会话持久化审批策略：先乐观更新当前会话再发 PATCH；失败只回滚目标会话，
   * 绝不覆盖用户已经切到的另一个会话。网络响应在边界处校验四档值。
   */
  const setPermissionMode = useCallback(
    async (mode: PermissionMode): Promise<boolean> => {
      if (!activeId) return false;
      const targetId = activeId;
      const requestSeq = (permissionSeqRef.current.get(targetId) ?? 0) + 1;
      permissionSeqRef.current.set(targetId, requestSeq);
      const previous =
        (detail?.session?.id === targetId
          ? detail.session.permissionMode
          : sessions.find((item) => item.id === targetId)?.permissionMode) ??
        "ask";
      setError(null);
      const apply = (session: Session): Session =>
        session.id === targetId ? { ...session, permissionMode: mode } : session;
      setSessions((current) => current.map(apply));
      setDetail((current) =>
        current && current.session.id === targetId
          ? { ...current, session: apply(current.session) }
          : current,
      );
      try {
        const { session } = await updateSessionPermissionMode(targetId, mode);
        if (permissionSeqRef.current.get(targetId) !== requestSeq) return false;
        if (isPermissionMode(session?.permissionMode)) {
          setSessions((current) =>
            current.map((item) => (item.id === session.id ? session : item)),
          );
          setDetail((current) =>
            current && current.session.id === session.id
              ? { ...current, session }
              : current,
          );
        }
        return true;
      } catch (cause) {
        if (permissionSeqRef.current.get(targetId) !== requestSeq) return false;
        const revert = (session: Session): Session =>
          session.id === targetId
            ? { ...session, permissionMode: previous }
            : session;
        setSessions((current) => current.map(revert));
        setDetail((current) =>
          current && current.session.id === targetId
            ? { ...current, session: revert(current.session) }
            : current,
        );
        reportError(setError, cause);
        return false;
      }
    },
    [activeId, detail, sessions],
  );

  const send = useCallback(
    async (content: string, options: SendOptions = {}): Promise<boolean> => {
      if (!activeId || runId) return false;
      const text = content.trim();
      const hasParts = (options.parts?.length ?? 0) > 0;
      if (!text && !hasParts) return false;
      setError(null);
      setActivity("Agent 正在思考");
      /* 新 run 的生效值要等后端 run.started 发布，先清掉上一次的残留。 */
      setActiveRunPermissionMode(null);
      /* 花费同样从零开始；run.started 到达前先清掉上一次 run 的定格值。 */
      setRunCost(null);
      try {
        const requestedSession = activeId;
        const result = await sendMessage(activeId, text, {
          mode: loadMode(),
          ...options,
        });
        if (activeIdRef.current === requestedSession) {
          setRunId(result.runId);
        }
        return true;
      } catch (cause) {
        reportError(setError, cause);
        setActivity(null);
        return false;
      }
    },
    [activeId, runId],
  );

  /**
   * 从任务页直接发起一个新任务：复用/新建一个空会话，选中后立即发送。
   *
   * 不能写成 `createNewSession()` 再 `send()`：`send` 捕获的是旧的 `activeId`，
   * 两步之间 React 状态还没提交，第二次调用会因「没有活动会话」直接返回 false。
   */
  const startTask = useCallback(
    async (content: string, options: SendOptions = {}): Promise<string | null> => {
      if (creatingRef.current) return null;
      if (runId) {
        setError("当前已有任务在运行，请先停止或等待完成。");
        return null;
      }
      const text = content.trim();
      if (!text) return null;
      setError(null);
      creatingRef.current = true;
      try {
        const reusable = sessions.find(
          (session) =>
            session.status === "idle" &&
            session.title === "新会话" &&
            (!currentWorkspaceId || session.workspaceId === currentWorkspaceId),
        );
        let target = reusable ?? null;
        if (!target) {
          const { session } = await createSession(
            undefined,
            currentWorkspaceId ?? undefined,
          );
          setSessions((current) => [session, ...current]);
          target = session;
        }
        await selectSession(target.id);
        setActivity("Agent 正在思考");
        setActiveRunPermissionMode(null);
        const result = await sendMessage(target.id, text, {
          mode: loadMode(),
          ...options,
        });
        if (activeIdRef.current === target.id) {
          setRunId(result.runId);
        }
        return target.id;
      } catch (cause) {
        reportError(setError, cause);
        setActivity(null);
        return null;
      } finally {
        creatingRef.current = false;
      }
    },
    [sessions, selectSession, currentWorkspaceId, runId],
  );

  /** 读取上下文占用快照（设置页/Composer 的上下文面板用）。 */
  const loadContextUsage = useCallback(
    async (limit: number): Promise<UsageSnapshot | null> => {
      if (!activeId) return null;
      try {
        const result = await getContextUsage(activeId, limit);
        return result.context;
      } catch {
        return null;
      }
    },
    [activeId],
  );

  const rename = useCallback(    async (title: string): Promise<boolean> => {
      if (!activeId) return false;
      const trimmed = title.trim();
      if (!trimmed) return false;
      try {
        const { session } = await renameSession(activeId, trimmed);
        setSessions((current) =>
          current.map((item) => (item.id === session.id ? session : item)),
        );
        setDetail((current) =>
          current && current.session.id === session.id
            ? { ...current, session }
            : current,
        );
        return true;
      } catch (cause) {
        reportError(setError, cause);
        return false;
      }
    },
    [activeId],
  );

  const setArchived = useCallback(
    async (id: string, archived: boolean): Promise<boolean> => {
      setError(null);
      try {
        const { session } = await updateSessionArchived(id, archived);
        setSessions((current) =>
          current.map((item) => (item.id === id ? session : item)),
        );
        setDetail((current) =>
          current && current.session.id === id
            ? { ...current, session }
            : current,
        );
        return true;
      } catch (cause) {
        reportError(setError, cause);
        return false;
      }
    },
    [],
  );

  const removeSession = useCallback(
    async (id: string): Promise<boolean> => {
      setError(null);
      try {
        await deleteSession(id);
        const remaining = sessions.filter((session) => session.id !== id);
        setSessions(remaining);
        /* 服务端已解除任务的会话关联；本地同步清掉，避免留下悬空入口。 */
        setTasks((current) =>
          current.map((task) =>
            task.sessionId === id ? { ...task, sessionId: null } : task,
          ),
        );
        if (activeIdRef.current === id) {
          const next = [...remaining].sort(
            (a, b) => b.updatedAt - a.updatedAt,
          )[0];
          if (next) {
            await selectSession(next.id);
          } else {
            activeIdRef.current = null;
            lastSeqRef.current = 0;
            setActiveId(null);
            setDetail(null);
            setStreaming({});
            setRunId(null);
            setActiveRunPermissionMode(null);
            setResumable(null);
            setActivity(null);
          }
        }
        return true;
      } catch (cause) {
        reportError(setError, cause);
        return false;
      }
    },
    [sessions, selectSession],
  );

  const approve = useCallback(
    async (approvalId: string, decision: "approve" | "reject") => {
      setError(null);
      /* SSE 断流时也要立刻从待审批列表里移除：服务端已处理后再点一次只会 409。
         失败则把原状态放回去，不把网络错误伪装成已处理。 */
      const previous =
        detail?.approvals.find((item) => item.id === approvalId)?.status ?? null;
      setDetail((current) =>
        current
          ? {
              ...current,
              approvals: current.approvals.map((item) =>
                item.id === approvalId
                  ? {
                      ...item,
                      status: decision === "approve" ? "approved" : "rejected",
                      resolvedAt: Date.now(),
                    }
                  : item,
              ),
            }
          : current,
      );
      try {
        const owner = activeIdRef.current;
        const result = await resolveApproval(approvalId, decision);
        if (owner === activeIdRef.current) {
          setRunId(result.runId);
        }
      } catch (cause) {
        if (previous) {
          setDetail((current) =>
            current
              ? {
                  ...current,
                  approvals: current.approvals.map((item) =>
                    item.id === approvalId
                      ? { ...item, status: previous as Approval["status"] }
                      : item,
                  ),
                }
              : current,
          );
        }
        reportError(setError, cause);
      }
    },
    [detail],
  );

  const revertChange = useCallback(
    async (changeId: string): Promise<boolean> => {
      const sessionId = activeIdRef.current;
      if (!sessionId) return false;
      setError(null);
      try {
        const result = await revertWorkspaceChange(sessionId, changeId);
        if (activeIdRef.current === sessionId) {
          setChanges((current) =>
            current.map((item) => (item.id === changeId ? result.change : item)),
          );
        }
        return true;
      } catch (cause) {
        reportError(setError, cause);
        return false;
      }
    },
    [],
  );

  const stop = useCallback(async () => {
    if (!runId) return;
    try {
      await cancelRun(runId);
      setRunId(null);
      setActiveRunPermissionMode(null);
      setActivity(null);
    } catch (cause) {
      reportError(setError, cause);
    }
  }, [runId]);

  /** 显式从 checkpoint 续跑：不追加用户消息，由服务端重建运行上下文。
      调用方传入当前界面选中的审批策略/mode 时优先于 checkpoint 快照。 */
  const resume = useCallback(
    async (options: ResumeOptions = {}): Promise<boolean> => {
      if (!activeId || runId || resumingRef.current) return false;
      resumingRef.current = true;
      setResuming(true);
      setError(null);
      try {
        const result = await resumeSession(activeId, options);
        if (activeIdRef.current !== activeId) return false;
        setRunId(result.runId);
        setResumable(null);
        return true;
      } catch (cause) {
        reportError(setError, cause);
        return false;
      } finally {
        resumingRef.current = false;
        setResuming(false);
      }
    },
    [activeId, runId],
  );

  const messages = useMemo(() => {
    const base = detail?.messages ?? [];
    const extra: ChatMessage[] = [];
    for (const [id, content] of Object.entries(streaming)) {
      if (base.some((message) => message.id === id)) continue;
      if (!content) continue;
      extra.push({
        id,
        sessionId: activeId ?? "",
        seq: Number.MAX_SAFE_INTEGER,
        role: "assistant",
        content,
        createdAt: Date.now(),
      });
    }
    return [...base, ...extra];
  }, [detail?.messages, streaming, activeId]);

  const activeSession =
    detail?.session ??
    sessions.find((session) => session.id === activeId) ??
    null;
  const pendingApprovals = (detail?.approvals ?? []).filter(
    (approval) => approval.status === "pending",
  );
  const currentProject =
    projects.find((project) => project.id === currentProjectId) ?? null;
  const currentWorkspace =
    currentProject?.workspaces.find(
      (workspace) => workspace.id === currentWorkspaceId,
    ) ?? null;
  const scopedSessions = sessions.filter((session) => {
    if (currentProject && session.projectId !== currentProject.id) return false;
    if (currentWorkspace && session.workspaceId !== currentWorkspace.id) {
      return false;
    }
    return true;
  });
  const localSessions = scopedSessions.filter(
    (session) => session.scope !== "cloud",
  );
  const cloudSessions = scopedSessions.filter(
    (session) => session.scope === "cloud",
  );

  return {
    health,
    desktopInfo,
    projects,
    currentProject,
    currentWorkspace,
    sessions: scopedSessions,
    allSessions: sessions,
    localSessions,
    cloudSessions,
    tasks,
    tasksFor,
    tools,
    activeId,
    activeSession,
    detail,
    messages,
    changes,
    pendingApprovals,
    plan: detail?.plan ?? null,
    runId,
    activeRunPermissionMode,
    runCost,
    connection,
    activity,
    error,
    resumable,
    resuming,
    booting,
    authRequired,
    loadContextUsage,
    sessionsOpen,
    inspectorOpen,
    setSessionsOpen,
    setInspectorOpen,
    createNewSession,
    selectSession,
    selectProject,
    selectWorkspace,
    createNewProject,
    createNewWorkspace,
    listCloudGitProviders,
    listCloudGitRepos,
    cloneCloudWorkspace,
    loadCloudWorkspaceStatus,
    pullCloudWorkspace,
    loadCloudWorkspaceDiff,
    pushCloudWorkspace,
    loadCloudWorkspaceBranches,
    checkoutCloudWorkspace,
    deleteCloudWorkspace,
    addTask,
    setTaskStatus,
    linkTaskSession,
    removeTask,
    startTask,
    send,
    setPermissionMode,
    approve,
    revertChange,
    stop,
    resume,
    rename,
    setArchived,
    removeSession,
    clearError: () => setError(null),
    retryBootstrap: () => setBootEpoch((value) => value + 1),
    submitAuthToken,
  };
}

export type AgentController = ReturnType<typeof useAgent>;
