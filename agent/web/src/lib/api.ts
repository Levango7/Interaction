import type {
  AgentEvent,
  Approval,
  BackupSnapshot,
  ContentPart,
  CloudCloneInput,
  CloudWorkspaceStatus,
  GitProviderId,
  GitProviderStatus,
  GitRepo,
  Health,
  McpServerInput,
  McpServerView,
  Memory,
  Note,
  PermissionMode,
  Project,
  ProjectWithWorkspaces,
  Schedule,
  Session,
  SessionDetail,
  Skill,
  SkillDraft,
  Task,
  ToolCatalogEntry,
  UsageSnapshot,
  UsageSummary,
  Workspace,
  WorkspaceChange,
  WorkspaceFile,
} from "./types.js";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * 访问令牌（仅桌面端有）。
 *
 * 桌面宿主给内核配了随机 token，所有 `/api/*`（`/api/health` 除外）都要带
 * `Authorization: Bearer`。浏览器态没有令牌 ⇒ 不带这个头。
 *
 * **令牌只放内存**：不写 localStorage、不进 URL、不进日志。
 */
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token && token.length > 0 ? token : null;
}

export function currentAuthToken(): string | null {
  return authToken;
}

function authHeaders(): Record<string, string> {
  return authToken ? { authorization: "Bearer " + authToken } : {};
}

/**
 * 普通请求的默认超时。SSE 长连接（streamEvents）不套这个上限，
 * 它由调用方自己持有 AbortSignal 管生命周期。
 */
export const REQUEST_TIMEOUT_MS = 20_000;

async function request<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  /* 默认超时：没有外部 signal 时自建 AbortController 到点 abort；
     外部传了 signal（如 getUsageSummary 的切页取消）则把它并进来，两边都能停。 */
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const outerSignal = init?.signal;
  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort();
    else outerSignal.addEventListener("abort", onOuterAbort, { once: true });
  }

  try {
    const response = await fetch(path, {
      ...init,
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        ...authHeaders(),
        ...(init?.headers ?? {}),
      },
      credentials: "same-origin",
    });
    const contentType = response.headers.get("content-type") ?? "";
    const body = contentType.includes("application/json")
      ? ((await response.json()) as Record<string, unknown>)
      : null;
    if (!response.ok || !body || body.ok !== true) {
      const error = (body?.error ?? {}) as Record<string, unknown>;
      throw new ApiError(
        response.status,
        typeof error.code === "string" ? error.code : "request_failed",
        typeof error.message === "string" ? error.message : "request failed",
        error.details,
      );
    }
    return body.data as T;
  } catch (cause) {
    /* 超时与外部取消都会 abort；只有「我们自己的计时器先到」才判超时。 */
    if (timedOut) {
      throw new ApiError(408, "request_timeout", "request timed out");
    }
    throw cause;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}

export function getHealth(): Promise<Health> {
  return request<Health>("/api/health");
}

export function listSessions(): Promise<{ sessions: Session[] }> {
  return request<{ sessions: Session[] }>("/api/sessions");
}

export function createSession(
  title?: string,
  workspaceId?: string,
): Promise<{ session: Session }> {
  return request<{ session: Session }>("/api/sessions", {
    method: "POST",
    body: JSON.stringify({
      ...(title ? { title } : {}),
      ...(workspaceId ? { workspaceId } : {}),
    }),
  });
}

export function getProjects(): Promise<{
  projects: ProjectWithWorkspaces[];
  defaultProjectId: string;
  defaultWorkspaceId: string;
}> {
  return request("/api/projects");
}

export function createProject(
  name: string,
  workspaceRoot?: string,
): Promise<{ project: Project; workspace: Workspace }> {
  return request("/api/projects", {
    method: "POST",
    body: JSON.stringify({
      name,
      ...(workspaceRoot ? { workspaceRoot } : {}),
    }),
  });
}

export function createWorkspace(
  projectId: string,
  name: string,
  root: string,
  isDefault = false,
): Promise<{ workspace: Workspace }> {
  return request(
    "/api/projects/" + encodeURIComponent(projectId) + "/workspaces",
    {
      method: "POST",
      body: JSON.stringify({ name, root, isDefault }),
    },
  );
}

export function getTasks(
  projectId?: string,
  workspaceId?: string,
): Promise<{ tasks: Task[] }> {
  const params = new URLSearchParams();
  if (projectId) params.set("projectId", projectId);
  if (workspaceId) params.set("workspaceId", workspaceId);
  const query = params.toString();
  return request("/api/tasks" + (query ? "?" + query : ""));
}

export function createTask(input: {
  projectId: string;
  workspaceId: string;
  title: string;
  scheduleAt?: number | null;
  sessionId?: string | null;
}): Promise<{ task: Task }> {
  return request("/api/tasks", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateTask(
  taskId: string,
  patch: Partial<Pick<Task, "title" | "status" | "scheduleAt" | "sessionId">>,
): Promise<{ task: Task }> {
  return request("/api/tasks/" + encodeURIComponent(taskId), {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteTask(taskId: string): Promise<{ deleted: true }> {
  return request("/api/tasks/" + encodeURIComponent(taskId), {
    method: "DELETE",
  });
}

export function getSchedules(sessionId?: string): Promise<{ schedules: Schedule[] }> {
  const query = sessionId
    ? "?sessionId=" + encodeURIComponent(sessionId)
    : "";
  return request("/api/schedules" + query);
}

export function getMcpServers(): Promise<{ servers: McpServerView[] }> {
  return request<{ servers: McpServerView[] }>("/api/mcp/servers");
}

export function createMcpServer(
  input: McpServerInput,
): Promise<{ server: McpServerView }> {
  return request<{ server: McpServerView }>("/api/mcp/servers", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateMcpServer(
  name: string,
  patch: Partial<McpServerInput>,
): Promise<{ server: McpServerView }> {
  return request<{ server: McpServerView }>(
    "/api/mcp/servers/" + encodeURIComponent(name),
    { method: "PATCH", body: JSON.stringify(patch) },
  );
}

export function deleteMcpServer(name: string): Promise<{ deleted: true }> {
  return request<{ deleted: true }>(
    "/api/mcp/servers/" + encodeURIComponent(name),
    { method: "DELETE" },
  );
}

export function reconnectMcpServer(
  name: string,
): Promise<{ server: McpServerView }> {
  return request<{ server: McpServerView }>(
    "/api/mcp/servers/" + encodeURIComponent(name) + "/reconnect",
    { method: "POST" },
  );
}

export function createSchedule(input: {
  sessionId: string;
  cron: string;
  goal: string;
  enabled?: boolean;
}): Promise<{ schedule: Schedule }> {
  return request("/api/schedules", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateSchedule(
  scheduleId: string,
  patch: Partial<Pick<Schedule, "cron" | "enabled" | "goal">>,
): Promise<{ schedule: Schedule }> {
  return request("/api/schedules/" + encodeURIComponent(scheduleId), {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteSchedule(scheduleId: string): Promise<{ deleted: true }> {
  return request("/api/schedules/" + encodeURIComponent(scheduleId), {
    method: "DELETE",
  });
}

export function getTools(): Promise<{ tools: ToolCatalogEntry[] }> {
  return request("/api/tools");
}

/** 导出用户数据备份（不含密钥/凭据；服务端有界截断并在 truncated 标记）。 */
export function exportBackupData(): Promise<BackupSnapshot> {
  return request("/api/export");
}

/** 只读查询本机审计事件（最新在前；服务端返回按 seq 升序，由调用方排序）。 */
export function getAuditEvents(
  limit = 100,
): Promise<{ events: AgentEvent[]; total: number }> {
  const capped = Number.isFinite(limit)
    ? Math.max(1, Math.min(500, Math.floor(limit)))
    : 100;
  return request("/api/audit?limit=" + String(capped));
}

export function getMemories(): Promise<{ memories: Memory[] }> {
  return request("/api/memories");
}

export function deleteMemory(memoryId: string): Promise<{ deleted: true }> {
  return request("/api/memories/" + encodeURIComponent(memoryId), {
    method: "DELETE",
  });
}

export function getNotes(): Promise<{ notes: Note[] }> {
  return request("/api/notes");
}

export function deleteNote(noteId: string): Promise<{ deleted: true }> {
  return request("/api/notes/" + encodeURIComponent(noteId), {
    method: "DELETE",
  });
}

export function getGitStatus(): Promise<{ providers: GitProviderStatus[] }> {
  return request("/api/git/status");
}

export function connectGit(
  provider: GitProviderId,
  token: string,
): Promise<{ provider: GitProviderStatus }> {
  return request("/api/git/connect", {
    method: "POST",
    body: JSON.stringify({ provider, token }),
  });
}

export function disconnectGit(
  provider: GitProviderId,
): Promise<{ providers: GitProviderStatus[] }> {
  return request("/api/git/disconnect", {
    method: "POST",
    body: JSON.stringify({ provider }),
  });
}

export function listGitRepos(
  provider: GitProviderId,
): Promise<{ provider: GitProviderId; repos: GitRepo[] }> {
  return request("/api/git/repos?provider=" + encodeURIComponent(provider));
}

export function cloneCloudWorkspace(
  projectId: string,
  input: CloudCloneInput,
): Promise<{ workspace: Workspace }> {
  return request(
    "/api/projects/" + encodeURIComponent(projectId) + "/workspaces/cloud",
    { method: "POST", body: JSON.stringify(input) },
    11 * 60 * 1000,
  );
}

export function getCloudWorkspaceStatus(
  workspaceId: string,
): Promise<{ workspace: Workspace; status: CloudWorkspaceStatus }> {
  return request(
    "/api/workspaces/" + encodeURIComponent(workspaceId) + "/cloud/status",
  );
}

export function pullCloudWorkspace(
  workspaceId: string,
): Promise<{ workspace: Workspace; status: CloudWorkspaceStatus | null }> {
  return request(
    "/api/workspaces/" + encodeURIComponent(workspaceId) + "/cloud/pull",
    { method: "POST" },
    130 * 1000,
  );
}

export function getCloudWorkspaceDiff(
  workspaceId: string,
): Promise<{ workspace: Workspace; diff: { stat: string } }> {
  return request(
    "/api/workspaces/" + encodeURIComponent(workspaceId) + "/cloud/diff",
  );
}

export function pushCloudWorkspace(
  workspaceId: string,
  message: string,
): Promise<{
  workspace: Workspace;
  status: CloudWorkspaceStatus | null;
  committed: boolean;
}> {
  return request(
    "/api/workspaces/" + encodeURIComponent(workspaceId) + "/cloud/push",
    { method: "POST", body: JSON.stringify({ message, confirm: true }) },
    6 * 60 * 1000,
  );
}

export function getCloudWorkspaceBranches(workspaceId: string): Promise<{
  workspace: Workspace;
  branches: { local: string[]; remote: string[] };
}> {
  return request(
    "/api/workspaces/" + encodeURIComponent(workspaceId) + "/cloud/branches",
  );
}

export function checkoutCloudWorkspace(
  workspaceId: string,
  branch: string,
): Promise<{ workspace: Workspace; status: CloudWorkspaceStatus | null }> {
  return request(
    "/api/workspaces/" + encodeURIComponent(workspaceId) + "/cloud/checkout",
    { method: "POST", body: JSON.stringify({ branch }) },
    90 * 1000,
  );
}

export function deleteCloudWorkspace(
  workspaceId: string,
): Promise<{ deleted: true; workspaceId: string }> {
  return request(
    "/api/workspaces/" + encodeURIComponent(workspaceId) + "?confirm=true",
    { method: "DELETE" },
    60 * 1000,
  );
}

export function getWorkspaceFiles(
  workspaceId: string,
  path = ".",
): Promise<{ path: string; files: WorkspaceFile[] }> {
  return request(
    "/api/workspaces/" +
      encodeURIComponent(workspaceId) +
      "/files?path=" +
      encodeURIComponent(path),
  );
}

/** 只读文件预览：与 Agent 的 workspace_read 共用 200 KB 上限与敏感路径边界。 */
export function previewWorkspaceFile(
  workspaceId: string,
  path: string,
): Promise<{ path: string; size: number; content: string }> {
  return request(
    "/api/workspaces/" +
      encodeURIComponent(workspaceId) +
      "/file?path=" +
      encodeURIComponent(path),
  );
}

export function getSession(id: string): Promise<SessionDetail> {
  return request<SessionDetail>("/api/sessions/" + encodeURIComponent(id));
}

/** 上下文占用快照（按 contextLimit 条消息装配后的估算）。 */
export function getContextUsage(
  id: string,
  limit: number,
): Promise<{ context: UsageSnapshot }> {
  return request<{ context: UsageSnapshot }>(
    "/api/sessions/" +
      encodeURIComponent(id) +
      "/context?limit=" +
      String(Math.max(1, Math.floor(limit))),
  );
}

/**
 * 跨会话累计的真实模型用量。与 getContextUsage（按会话的上下文字符估算）口径不同，
 * 不要复用后者；signal 由调用方持有以便切页/卸载时取消。
 */
export function getUsageSummary(
  signal?: AbortSignal,
): Promise<{ summary: UsageSummary }> {
  return request("/api/usage/summary", { signal });
}

/** 会话的写工具变更账本（最新在前；含 before/after 文本供 diff 展示）。 */
export function getWorkspaceChanges(
  sessionId: string,
  limit?: number,
): Promise<{ changes: WorkspaceChange[] }> {
  const query = limit && limit > 0 ? "?limit=" + String(Math.floor(limit)) : "";
  return request<{ changes: WorkspaceChange[] }>(
    "/api/sessions/" + encodeURIComponent(sessionId) + "/changes" + query,
  );
}

/** 撤销一条已记录的写工具变更（内核做冲突检查；运行中不可撤销）。 */
export function revertWorkspaceChange(
  sessionId: string,
  changeId: string,
): Promise<{ change: WorkspaceChange }> {
  return request<{ change: WorkspaceChange }>(
    "/api/sessions/" +
      encodeURIComponent(sessionId) +
      "/changes/" +
      encodeURIComponent(changeId) +
      "/revert",
    { method: "POST" },
  );
}

export function deleteSession(id: string): Promise<{ deleted: true }> {
  return request<{ deleted: true }>(
    "/api/sessions/" + encodeURIComponent(id),
    { method: "DELETE" },
  );
}

export interface SendOptions {
  model?: string;
  reasoningEffort?: "low" | "medium" | "high";
  contextLimit?: number;
  /** 本次发送的覆盖值；不传则由内核按会话的 permissionMode 处理。 */
  permissionMode?: PermissionMode;
  mode?: "code" | "work" | "design";
  /** 多模态/文本 parts；有 parts 时 content 可为空字符串。 */
  parts?: ContentPart[];
}

export function sendMessage(
  sessionId: string,
  content: string,
  options: SendOptions = {},
): Promise<{ runId: string }> {
  return request<{ runId: string }>(
    "/api/sessions/" + encodeURIComponent(sessionId) + "/messages",
    {
      method: "POST",
      body: JSON.stringify({ content, ...options }),
    },
  );
}

export interface ResumeOptions {
  model?: string;
  reasoningEffort?: "low" | "medium" | "high";
  contextLimit?: number;
  permissionMode?: PermissionMode;
  mode?: "code" | "work" | "design";
}

/** 从最新 checkpoint 显式续跑；不追加用户消息。 */
export function resumeSession(
  sessionId: string,
  options: ResumeOptions = {},
): Promise<{ runId: string }> {
  return request<{ runId: string }>(
    "/api/sessions/" + encodeURIComponent(sessionId) + "/resume",
    {
      method: "POST",
      body: JSON.stringify(options),
    },
  );
}

export function renameSession(
  sessionId: string,
  title: string,
): Promise<{ session: Session }> {
  return request<{ session: Session }>(
    "/api/sessions/" + encodeURIComponent(sessionId),
    {
      method: "PATCH",
      body: JSON.stringify({ title }),
    },
  );
}

/** 按会话持久化审批策略；非法值由内核返回 400（此处不重复校验内部调用）。 */
export function updateSessionPermissionMode(
  sessionId: string,
  permissionMode: PermissionMode,
): Promise<{ session: Session }> {
  return request<{ session: Session }>(
    "/api/sessions/" + encodeURIComponent(sessionId),
    {
      method: "PATCH",
      body: JSON.stringify({ permissionMode }),
    },
  );
}

export function updateSessionArchived(
  sessionId: string,
  archived: boolean,
): Promise<{ session: Session }> {
  return request<{ session: Session }>(
    "/api/sessions/" + encodeURIComponent(sessionId),
    {
      method: "PATCH",
      body: JSON.stringify({ archived }),
    },
  );
}

export function resolveApproval(
  approvalId: string,
  decision: "approve" | "reject",
  reason?: string,
): Promise<{ runId: string }> {
  return request<{ runId: string }>(
    "/api/approvals/" + encodeURIComponent(approvalId),
    {
      method: "POST",
      body: JSON.stringify(reason ? { decision, reason } : { decision }),
    },
  );
}

export function cancelRun(runId: string): Promise<{ cancelled: true }> {
  return request<{ cancelled: true }>(
    "/api/runs/" + encodeURIComponent(runId) + "/cancel",
    { method: "POST", body: "{}" },
  );
}

function parseEventBlock(block: string): AgentEvent | null {
  const data = block
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  if (!data) return null;
  try {
    return JSON.parse(data) as AgentEvent;
  } catch {
    return null;
  }
}

export async function streamEvents(
  sessionId: string,
  after: number,
  signal: AbortSignal,
  onEvent: (event: AgentEvent) => void,
  onOpen?: () => void,
): Promise<void> {
  const response = await fetch(
    "/api/sessions/" +
      encodeURIComponent(sessionId) +
      "/events?after=" +
      encodeURIComponent(String(after)),
    {
      signal,
      credentials: "same-origin",
      headers: authHeaders(),
    },
  );
  if (!response.ok) {
    throw new ApiError(response.status, "stream_failed", "event stream failed");
  }
  if (!response.body) throw new Error("event stream had no body");
  onOpen?.();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const read = await reader.read();
    if (read.done) return;
    buffer += decoder.decode(read.value, { stream: true });
    buffer = buffer.replace(/\r\n/g, "\n");
    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = parseEventBlock(block);
      if (event) onEvent(event);
      boundary = buffer.indexOf("\n\n");
    }
  }
}

export function listSkillDrafts(
  status?: "pending" | "approved" | "rejected",
): Promise<{ drafts: SkillDraft[] }> {
  const query = status ? "?status=" + encodeURIComponent(status) : "";
  return request("/api/skill-drafts" + query);
}

export function proposeSkillDrafts(
  sessionId?: string,
): Promise<{ drafts: SkillDraft[] }> {
  return request("/api/skill-drafts/propose", {
    method: "POST",
    body: JSON.stringify(sessionId ? { sessionId } : {}),
  });
}

export function proposeClusterSkillDrafts(
  sessionId?: string,
): Promise<{ drafts: SkillDraft[] }> {
  return request("/api/skill-drafts/propose-clusters", {
    method: "POST",
    body: JSON.stringify(sessionId ? { sessionId } : {}),
  });
}

export function approveSkillDraft(
  name: string,
): Promise<{ skill: Skill; draft: SkillDraft }> {
  return request(
    "/api/skill-drafts/" + encodeURIComponent(name) + "/approve",
    { method: "POST" },
  );
}

export function rejectSkillDraft(name: string): Promise<{ draft: SkillDraft }> {
  return request(
    "/api/skill-drafts/" + encodeURIComponent(name) + "/reject",
    { method: "POST" },
  );
}

export function deleteSkillDraft(name: string): Promise<{ deleted: true }> {
  return request("/api/skill-drafts/" + encodeURIComponent(name), {
    method: "DELETE",
  });
}

export function compactApproval(approval: Approval): string {
  try {
    return JSON.stringify(approval.args, null, 2);
  } catch {
    return String(approval.args);
  }
}
