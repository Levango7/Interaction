export type MessageRole = "system" | "user" | "assistant" | "tool";

/** 用户消息的多模态部件；镜像 server/src/types.ts 的 ContentPart。 */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };
export type SessionStatus =
  | "idle"
  | "running"
  | "waiting_approval"
  | "cancelled"
  | "failed";
export type StepStatus = "pending" | "running" | "done" | "failed";

/** 审批策略四档，按会话持久化；发送时可被本次请求覆盖。 */
export type PermissionMode = "ask" | "read-only" | "plan" | "acceptEdits";

export const PERMISSION_MODES: readonly PermissionMode[] = [
  "ask",
  "read-only",
  "plan",
  "acceptEdits",
];

/** 网络/持久化边界用：只认契约内的四档，其余一律回退到 ask。 */
export function isPermissionMode(value: unknown): value is PermissionMode {
  return (
    typeof value === "string" &&
    (PERMISSION_MODES as readonly string[]).includes(value)
  );
}

/** 四档 mode 的说明文案：唯一出处，Composer 与审批卡共用，避免两处漂移。 */
export const PERMISSION_NOTES: Record<PermissionMode, string> = {
  ask: "除只读工具外均需审批",
  "read-only": "写操作将被拒绝",
  plan: "只出计划，不执行工具",
  acceptEdits: "编辑免批，命令仍审批",
};

/** 工具来源；镜像 server/src/types.ts 的 ToolSource，字段逐一对齐。 */
export type ToolSource = "builtin" | "external" | "scene-pack" | "mcp" | "plugin";

/**
 * 某工具在某一权限模式下的派生事实（由内核 permission-policy 预计算并发布）。
 * 前端只渲染，不自行重算策略；镜像 server/src/types.ts 的 ToolModeFacts。
 */
export interface ToolModeFacts {
  visible: boolean;
  approvalRequired: boolean;
  blocked: boolean;
}

/**
 * GET /api/tools 发布的工具目录条目。镜像 server/src/types.ts 的 ToolCatalogEntry。
 * modes 用 Partial：老内核/半配响应可能缺档，读取方守卫后降级为现状外观。
 */
export interface ToolCatalogEntry {
  name: string;
  description: string;
  requiresApproval: boolean;
  readOnly: boolean;
  parallelSafe: boolean;
  autoApproveInAcceptEdits: boolean;
  source: ToolSource;
  modes: Partial<Record<PermissionMode, ToolModeFacts>>;
}

export interface Health {
  name: string;
  version: string;
  model: { name: string; demo: boolean };
  defaultModel: string;
  models: Array<{ name: string; demo: boolean }>;
  provider?: { id: string; label: string };
  providers?: Array<{ id: string; label: string; active: boolean }>;
  shell?: { enabled: boolean };
  /** 生命周期钩子（AGENT_HOOKS）；enabled=已配置 hook，count=条数。 */
  hooks?: { enabled: boolean; count?: number };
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

/** 估算金额：真实 token × 用户配置单价；未配单价时整个字段不出现。 */
export interface UsageCost {
  currency: string;
  input: number;
  output: number;
  total: number;
  priceInputPerMillion: number;
  priceOutputPerMillion: number;
  estimated: true;
}

export interface UsageSnapshot {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimatedContextTokens: number;
  contextTokenBudget: number;
  messagesInContext: number;
  breakdown: UsageBreakdown;
  cost?: UsageCost;
  /** 会话已保存的模型滚动摘要（仅超预算压缩时生成/注入）。 */
  summary?: {
    text: string;
    throughSeq: number;
    updatedAt: number;
  };
}

/**
 * 跨会话累计的真实模型用量（GET /api/usage/summary，唯一完整统计载体）。
 * 只来自模型回报的 usage；totalTokens = input + output，UI 标 ≈。
 * 未配或半配单价时 cost 字段整体不存在，不显示金额行、也不提示缺配置。
 */
export interface UsageSummary {
  hasUsage: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  modelCalls: number;
  cost?: UsageCost;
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
  /** 内核默认 ask；旧会话/旧缓存可能没有此字段，读取方需回退。 */
  permissionMode?: PermissionMode;
  /** 归档只隐藏会话，不删除消息；旧内核缺省视为未归档。 */
  archived?: boolean;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export type CloudGitProvider = "github" | "gitlab" | "gitee";

export interface CloudWorkspaceSource {
  kind: "cloud";
  provider: GitProviderId;
  owner: string;
  repo: string;
  branch: string;
  url: string;
  clonedAt: number;
  lastPulledAt: number | null;
}

export type WorkspaceSource = { kind: "local" } | CloudWorkspaceSource;

export interface Workspace {
  id: string;
  projectId: string;
  name: string;
  root: string;
  isDefault: boolean;
  /** 云端镜像工作区来源；本地工作区省略（等价 local）。 */
  source?: WorkspaceSource;
  createdAt: number;
  updatedAt: number;
}

export interface CloudWorkspaceStatusEntry {
  status: string;
  path: string;
}

export interface CloudWorkspaceStatus {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  clean: boolean;
  entries: CloudWorkspaceStatusEntry[];
  raw: string;
}

export interface CloudCloneInput {
  provider: GitProviderId;
  owner: string;
  repo: string;
  branch: string;
}

export type CloudPullOutcome =
  | { ok: true; workspace: Workspace; status: CloudWorkspaceStatus | null }
  | {
      ok: false;
      code: string;
      message: string;
      status: CloudWorkspaceStatus | null;
    };

export type CloudPushOutcome =
  | {
      ok: true;
      workspace: Workspace;
      status: CloudWorkspaceStatus | null;
      committed: boolean;
    }
  | {
      ok: false;
      code: string;
      message: string;
      status: CloudWorkspaceStatus | null;
    };

export interface CloudWorkspaceBranches {
  local: string[];
  remote: string[];
}

export type CloudCheckoutOutcome = CloudPullOutcome;

export type CloudDeleteOutcome =
  | { ok: true }
  | { ok: false; code: string; message: string };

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
  /** 启动该任务时创建的会话 id；未启动或定时登记为 null。 */
  sessionId?: string | null;
  createdAt: number;
  updatedAt: number;
}

/** 长期记忆条目（/api/memories）；scope 为 global / project:<id> / session:<id>。 */
export interface Memory {
  id: string;
  scope: string;
  text: string;
  createdAt: number;
  updatedAt: number;
}

/** 知识库笔记（/api/notes）。 */
export interface Note {
  id: string;
  title: string;
  content: string;
  tags: string[];
  category?: string | null;
  createdAt: number;
  updatedAt: number;
}

/** 内核定时计划（/api/schedules）；cron 为 5 字段 UTC 表达式。 */
export interface Schedule {
  id: string;
  sessionId: string;
  cron: string;
  enabled: boolean;
  goal: string;
  lastFiredAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export type McpTransport = "stdio" | "http";

/** MCP 服务器视图（/api/mcp/servers）：env 配置只读（source=env），持久化配置可编辑（source=store）。 */
export interface McpServerView {
  name: string;
  transport: McpTransport;
  source: "env" | "store";
  command?: string;
  args?: string[];
  url?: string;
  tokenSet: boolean;
  timeoutMs?: number;
  enabled: boolean;
  connected: boolean;
  tools: string[];
  error?: string;
}

export interface McpServerInput {
  name?: string;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  token?: string | null;
  timeoutMs?: number | null;
  enabled?: boolean;
}

export type WorkspaceChangeTool =
  | "workspace_write"
  | "workspace_edit"
  | "workspace_move"
  | "workspace_delete";

/**
 * 一次写类工具调用留下的可撤销变更（镜像 server/src/types.ts 的 WorkspaceChange）。
 * beforeText / afterText 只对文本文件捕获；move 记 fromPath，delete 记 trashedTo。
 */
export interface WorkspaceChange {
  id: string;
  sessionId: string;
  runId: string;
  toolCallId?: string;
  tool: WorkspaceChangeTool;
  path: string;
  fromPath?: string;
  beforeText: string | null;
  afterText: string | null;
  existedBefore: boolean;
  trashedTo: string | null;
  workspaceRoot: string;
  gitDir: string | null;
  createdAt: number;
  revertedAt: number | null;
}

export interface WorkspaceFile {
  name: string;
  path: string;
  type: "file" | "dir";
}

/** GET /api/export 返回的数据备份快照（不含密钥/凭据；其余字段结构随版本演进）。 */
export interface BackupSnapshot {
  schemaVersion: number;
  exportedAt: number;
  sessions?: unknown[];
  messages?: unknown[];
  tasks?: unknown[];
  memories?: unknown[];
  notes?: unknown[];
  [key: string]: unknown;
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
  parts?: ContentPart[];
  createdAt: number;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
}

export interface PlanStepEvidence {
  toolCallId: string;
  tool: string;
  detail?: string;
}

export interface PlanStep {
  id: string;
  title: string;
  status: StepStatus;
  note?: string;
  dependsOn?: string[];
  doneWhen?: string;
  evidence?: PlanStepEvidence[];
  evidenceMissing?: boolean;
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
  /** 建卡那次 run 的生效模式；老库/老行没有该字段，读取方需守卫。 */
  permissionMode?: PermissionMode;
}

/** 服务端给出的可续跑快照摘要（对应最新一条未完成 checkpoint）。 */
export interface ResumableRun {
  status: "interrupted" | "failed" | "cancelled";
  goal: string;
  lastError: string | null;
  mode: "code" | "work" | "design" | null;
  updatedAt: number;
}

export interface SessionDetail {
  session: Session;
  messages: ChatMessage[];
  plan: Plan;
  approvals: Approval[];
  lastSeq: number;
  activeRunId: string | null;
  /** 活动 run 的生效权限模式（含单次覆盖）；无活动 run 为 null。 */
  activeRunPermissionMode: PermissionMode | null;
  /** 有未完成 checkpoint 且当前无活动 run 时非 null；老内核缺省视为 null。 */
  resumable?: ResumableRun | null;
}

/** 技能草稿（镜像 server/src/types.ts 的 SkillDraft）；批准后落 skills 表生效。 */
export interface SkillDraft {
  name: string;
  description: string;
  prompt: string;
  tools: string[];
  triggers: string[];
  status: "pending" | "approved" | "rejected";
  sourceFailures: Array<{ toolName: string; errorCode: string }>;
  createdAt: number;
  updatedAt: number;
}

export interface Skill {
  name: string;
  description: string;
  prompt: string;
  tools: string[];
  triggers: string[];
  createdAt: number;
  updatedAt: number;
}

export interface AgentEvent {
  seq: number;
  sessionId: string;
  runId?: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: number;
}
