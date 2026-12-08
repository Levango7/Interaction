export type MessageRole = "system" | "user" | "assistant" | "tool";
export type SessionStatus =
  | "idle"
  | "running"
  | "waiting_approval"
  | "cancelled"
  | "failed";
export type StepStatus = "pending" | "running" | "done" | "failed";

export interface Health {
  name: string;
  version: string;
  model: { name: string; demo: boolean };
  defaultModel: string;
  models: Array<{ name: string; demo: boolean }>;
  provider?: { id: string; label: string };
  providers?: Array<{ id: string; label: string; active: boolean }>;
  shell?: { enabled: boolean };
  workspace: string;
  workspaceRoot?: string;
  uptimeMs: number;
}

/** 内核估算的上下文占用（不是模型侧真实用量；真实用量看 inputTokens/outputTokens）。 */
export interface UsageBreakdown {
  systemTokens: number;
  messageTokens: number;
  toolResultTokens: number;
  toolDefinitionTokens: number;
}

export interface UsageSnapshot {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimatedContextTokens: number;
  contextTokenBudget: number;
  messagesInContext: number;
  breakdown: UsageBreakdown;
}

export interface Session {
  id: string;
  title: string;
  status: SessionStatus;
  model: string;
  projectId: string;
  workspaceId: string;
  workspace: string;
  scope: "local" | "cloud";
  createdAt: number;
  updatedAt: number;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface Workspace {
  id: string;
  projectId: string;
  name: string;
  root: string;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectWithWorkspaces extends Project {
  workspaces: Workspace[];
}

export interface Task {
  id: string;
  projectId: string;
  workspaceId: string;
  title: string;
  status: "todo" | "doing" | "done";
  scheduleAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceFile {
  name: string;
  path: string;
  type: "file" | "dir";
}

export type GitProviderId = "github" | "gitlab" | "gitee";

export interface GitProviderStatus {
  provider: GitProviderId;
  label: string;
  connected: boolean;
  login?: string;
  name?: string;
}

export interface GitRepo {
  id: string;
  name: string;
  fullName: string;
  private: boolean;
  url: string;
  defaultBranch: string;
  updatedAt: string;
}


export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  seq: number;
  role: MessageRole;
  content: string;
  createdAt: number;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
}

export interface PlanStep {
  id: string;
  title: string;
  status: StepStatus;
  note?: string;
}

export interface Plan {
  sessionId: string;
  steps: PlanStep[];
  updatedAt: number;
}

export interface Approval {
  id: string;
  sessionId: string;
  runId: string;
  toolCallId: string;
  toolName: string;
  args: unknown;
  status: "pending" | "approved" | "rejected";
  createdAt: number;
  resolvedAt?: number;
  reason?: string;
}

export interface SessionDetail {
  session: Session;
  messages: ChatMessage[];
  plan: Plan;
  approvals: Approval[];
  lastSeq: number;
  activeRunId: string | null;
}

export interface AgentEvent {
  seq: number;
  sessionId: string;
  runId?: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: number;
}
