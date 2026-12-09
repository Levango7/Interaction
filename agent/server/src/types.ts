export type MessageRole = "system" | "user" | "assistant" | "tool";

export type SessionStatus =
  | "idle"
  | "running"
  | "waiting_approval"
  | "cancelled"
  | "failed";

export type RunStatus =
  | "running"
  | "waiting_approval"
  | "completed"
  | "cancelled"
  | "failed";

export type StepStatus = "pending" | "running" | "done" | "failed";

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
  dependsOn?: string[];
}

export interface Plan {
  sessionId: string;
  steps: PlanStep[];
  updatedAt: number;
}

/** 跨 run / 跨重启的控制面快照：目标、计划、已核实变更、最后错误。 */
export interface RunCheckpoint {
  runId: string;
  sessionId: string;
  status: "interrupted" | "failed" | "cancelled";
  goal: string;
  planSteps: PlanStep[];
  lastError: string | null;
  toolCounts: Record<string, number>;
  mutations: unknown[];
  steps: number;
  createdAt: number;
  updatedAt: number;
}

export interface Approval {
  id: string;
  sessionId: string;
  runId: string;
  messageId?: string;
  toolCallId: string;
  toolName: string;
  args: unknown;
  argsHash?: string;
  status: "pending" | "approved" | "rejected";
  createdAt: number;
  resolvedAt?: number;
  consumedAt?: number;
  reason?: string;
}

export type EventType =
  | "session.updated"
  | "message.created"
  | "message.delta"
  | "message.completed"
  | "tool.started"
  | "tool.completed"
  | "approval.requested"
  | "approval.resolved"
  | "plan.updated"
  | "run.started"
  | "run.completed"
  | "run.failed"
  | "run.cancelled"
  | "usage.updated"
  | "verification.completed"
  | "audit.log";

/** 审计事件不挂在任何会话下，用这个保留 id 落库。 */
export const AUDIT_SESSION_ID = "__audit__";

export interface AgentEvent {
  seq: number;
  sessionId: string;
  runId?: string;
  type: EventType;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface ModelTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ModelMessage {
  role: MessageRole;
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

export interface ModelRequest {
  messages: ModelMessage[];
  tools: ModelTool[];
  signal: AbortSignal;
  reasoningEffort?: "low" | "medium" | "high";
  onDelta?: (delta: string) => void;
}

export interface ModelResponse {
  content: string;
  toolCalls: ToolCall[];
  finishReason?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

/** 一次模型往返之后的用量与上下文占用，供 UI 与验收指标使用。 */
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

export interface ModelClient {
  readonly name: string;
  readonly isDemo: boolean;
  complete(request: ModelRequest): Promise<ModelResponse>;
}

export interface ToolResultSlice {
  handle: string;
  offset: number;
  totalChars: number;
  content: string;
  truncated: boolean;
}

export interface ToolContext {
  sessionId: string;
  workspaceRoot: string;
  signal: AbortSignal;
  updatePlan(steps: PlanStep[]): void;
  /** 读取当前会话的计划；complete_step 需要按 id 更新单步。 */
  getPlan?(): PlanStep[];
  /** 回读被截断的工具结果；只允许读同一会话里的 tool 消息。 */
  readToolResult?(
    handle: string,
    offset: number,
    length: number,
  ): ToolResultSlice | null;
}

export interface ToolResult {
  content: string;
  isError?: boolean;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  requiresApproval: boolean;
  readOnly?: boolean;
  parallelSafe?: boolean;
  maxResultBytes?: number;
  source?: "builtin" | "external" | "scene-pack" | "mcp" | "plugin";
  parse(args: unknown): Record<string, unknown>;
  invoke(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

/**
 * 外部工具的描述 —— 由**宿主**提供。
 *
 * 用途：宿主（例如桌面端里的工坊页面）自己实现了某项能力（工坊的 29 个场景工具
 * 就在页面里，操作的是页面自己的 localStorage），把它登记给内核，
 * 内核就能像调用内置工具一样调用它 —— **用户的数据不必迁移，工具也不必重写**。
 */
export interface ExternalToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  requiresApproval?: boolean;
  readOnly?: boolean;
}

/** 外部工具的传输通道：列目录 + 执行。 */
export interface ExternalToolTransport {
  listSpecs(): Promise<ExternalToolSpec[]>;
  invoke(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ content: string; isError?: boolean }>;
}

export interface SessionDetail {
  session: Session;
  messages: ChatMessage[];
  plan: Plan;
  approvals: Approval[];
  lastSeq: number;
  activeRunId: string | null;
}
