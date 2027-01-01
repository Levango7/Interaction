export type MessageRole = "system" | "user" | "assistant" | "tool";

/**
 * 消息内容部件（OpenAI vision 格式）。
 * `image_url.url` 接受两种来源：data URL（`data:image/...;base64,...`）
 * 或工作区相对路径（内核在请求构建期读盘并转 data URL）。
 */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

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

/**
 * 会话权限模式。四档语义：
 * - ask：写工具照旧走审批；
 * - read-only：非只读工具一律拒绝执行（保留既有行为）；
 * - plan：模型只拿到只读工具，只出计划；即便硬发写调用也被拒、不落审批；
 * - acceptEdits：工作区写工具免批直执；命令执行类仍必批。
 */
export type PermissionMode = "ask" | "read-only" | "plan" | "acceptEdits";

export const PERMISSION_MODES: readonly PermissionMode[] = [
  "ask",
  "read-only",
  "plan",
  "acceptEdits",
];

export interface Session {
  id: string;
  title: string;
  status: SessionStatus;
  model: string;
  projectId: string;
  workspaceId: string;
  workspace: string;
  /** 绑定 worktree 后主仓库的 .git 目录（`git rev-parse --git-common-dir`）。 */
  gitDir?: string;
  scope: "local" | "cloud";
  permissionMode: PermissionMode;
  /** 归档只隐藏会话（不删除消息）；旧库/旧行缺省视为未归档。 */
  archived?: boolean;
  /** 最近一次 run 的生效设置：崩溃恢复时用来还原 checkpoint 的 mode/审批策略/推理档位。 */
  lastRunMode?: "code" | "work" | "design";
  lastRunPermissionMode?: PermissionMode;
  lastRunReasoningEffort?: "low" | "medium" | "high";
  createdAt: number;
  updatedAt: number;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export type CloudGitProvider = "github" | "gitlab" | "gitee";

/** 云端工作区来源（PR-028）：只记录本机 clone 镜像的元数据，不存 token。 */
export interface CloudWorkspaceSource {
  kind: "cloud";
  provider: CloudGitProvider;
  owner: string;
  repo: string;
  branch: string;
  /** 由 provider + owner + repo 生成，不接受模型输入。 */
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

export interface Task {
  id: string;
  projectId: string;
  workspaceId: string;
  title: string;
  status: "todo" | "doing" | "done";
  scheduleAt: number | null;
  /** 启动该任务时创建的会话 id；任务未启动或为定时登记时为 null。 */
  sessionId?: string | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * 定时计划：到点为绑定会话起一个 run（ROADMAP §3 #8）。
 * cron 为 5 字段 UTC 表达式；enabled 控制是否参与到期扫描。
 */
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

export type WorkspaceChangeTool =
  | "workspace_write"
  | "workspace_edit"
  | "workspace_move"
  | "workspace_delete";

/**
 * 一次写类工具成功调用留下的可撤销变更（DIFF-1）。
 * beforeText / afterText 只对文本文件捕获（200 KB 上限）；move 记 fromPath，
 * delete 记 trashedTo（.trash 内永久删除没有 trashedTo，不可撤销）。
 */
export interface WorkspaceChange {
  id: string;
  sessionId: string;
  runId: string;
  toolCallId?: string;
  tool: WorkspaceChangeTool;
  /** 目标路径（相对 run 的 workspace 根）；move/delete 的「去哪儿 / 删了谁」。 */
  path: string;
  /** move 的源路径。 */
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

/** 持久化的 MCP 服务器配置（mcp_servers 表；token 仅存库，API 只回 tokenSet）。 */
export interface McpServerRecord {
  name: string;
  transport: "stdio" | "http";
  command: string | null;
  args: string[];
  url: string | null;
  token: string | null;
  timeoutMs: number | null;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

/** 内核侧 MCP 服务器运行状态（连接结果/已注册工具/错误）。 */
export interface McpServerRuntimeStatus {
  name: string;
  connected: boolean;
  tools: string[];
  error?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

/**
 * 单次工具调用结果（自进化闭环第一环：成功率统计）。
 * outcome 只认结构化 error 字段（与内核 toolOutcome 判定同口径），不猜自然语言。
 */
export interface ToolCallOutcome {
  toolCallId: string;
  sessionId: string;
  runId: string;
  toolName: string;
  outcome: "ok" | "error";
  errorCode: string | null;
  createdAt: number;
}

/** 工具调用成功率聚合（按工具名）。 */
export interface ToolStat {
  toolName: string;
  total: number;
  ok: number;
  error: number;
  successRate: number;
  failureCodes: Record<string, number>;
}

/**
 * 失败模式聚类（自进化第二环）：按 工具名 × 失败码 聚合出的一个失败模式。
 * 由 tool_call_outcomes 派生（GROUP BY），不单独落表，避免与统计源漂移。
 */
export interface FailureMode {
  toolName: string;
  errorCode: string;
  count: number;
  firstSeenAt: number;
  lastSeenAt: number;
  /** 涉及多少个不同会话：同一模式跨会话复现才值得后续生成技能。 */
  sessions: number;
  /** 最近一次失败所在会话（供后续刀按会话取上下文）。 */
  exampleSessionId: string;
}

/** 失败模式语义聚类（自进化第二环增强）：按语义类别聚合的失败簇。 */
export interface FailureModeCluster {
  /** 语义类别：permission / arguments / transient / unknown。 */
  kind: string;
  count: number;
  /** 涉及多少个不同工具：跨工具复现的同类失败是聚类的价值。 */
  toolCount: number;
  /** 涉及的工具名列表（去重、排序，跨工具视图）。 */
  toolNames: string[];
  /** 涉及多少个不同会话。 */
  sessions: number;
  firstSeenAt: number;
  lastSeenAt: number;
  exampleTool: string;
  exampleErrorCode: string;
  exampleSessionId: string;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  seq: number;
  role: MessageRole;
  content: string;
  /** 用户消息的图像/文本 部件；缺省 = 纯文本（content 即全文）。 */
  parts?: ContentPart[];
  createdAt: number;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
}

/** 会话级滚动上下文摘要：覆盖 seq <= throughSeq 的那些被裁掉的历史消息。 */
export interface ContextSummary {
  sessionId: string;
  summary: string;
  throughMessageId: string;
  throughSeq: number;
  updatedAt: number;
}

/**
 * 计划步骤的完成证据：引用本会话里一次成功执行的工具调用（tool_call_id）。
 * `detail` 从参数提取（路径 / URL / 命令首行），供 UI 与验证器快速识别。
 */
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
  /**
   * 可验证的完成条件（STEP-2）：该步骤怎样才算完成（如「文件 X 包含 Y」「node --test 退出 0」）。
   * 模型在 plan_set / complete_step 里声明；核验据此判断 done 是否有条件支撑。
   */
  doneWhen?: string;
  /**
   * 标 done 时绑定的工具证据（STEP-1）：模型显式给出的 tool_call_id 经内核校验，
   * 或由内核从本 run 成功工具调用自动绑定。空数组 / 缺省视为无证据。
   */
  evidence?: PlanStepEvidence[];
  /** 模型标 done 但本会话没有任何成功工具调用可绑（自称完成）。 */
  evidenceMissing?: boolean;
}

export interface Plan {
  sessionId: string;
  steps: PlanStep[];
  updatedAt: number;
}

/**
 * 长程工作状态（Bunny working-state ledger 的 Prism 版）：
 * 跨 run 持久保存目标、决策、动过的文件、命令、死路和下一步。
 * 它不是计划（plan 是步骤状态机），而是「这一刻已知的工作事实」。
 */
export interface WorkingFile {
  path: string;
  tool: string;
  updatedAt: number;
}

export interface WorkingState {
  sessionId: string;
  goal: string;
  decisions: string[];
  files: WorkingFile[];
  commands: string[];
  deadEnds: string[];
  nextSteps: string[];
  updatedAt: number;
}

export interface WorkingStatePatch {
  goal?: string;
  addDecisions?: string[];
  addFiles?: string[];
  addCommands?: string[];
  addDeadEnds?: string[];
  setNextSteps?: string[];
}

/**
 * 工作记忆：一条用户事实/偏好/决定。
 * scope 三级：`session:<id>` / `project:<id>` / `global`。
 * 召回时按 session → project → global 的优先级合并。
 */
export interface Memory {
  id: string;
  scope: string;
  text: string;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryHit extends Memory {
  score: number;
}

/** 笔记（知识库条目）。 */
export interface Note {
  id: string;
  title: string;
  content: string;
  tags: string[];
  category?: string | null;
  createdAt: number;
  updatedAt: number;
}

/** 笔记召回命中：带权重（score/rank）与出处。 */
export interface NoteHit extends Note {
  score: number;
}

/**
 * 技能：提示片段 + 建议工具 + 匹配规则（触发词）。
 * 由宿主/用户配置，内核按相关度注入系统提示。
 */
export interface Skill {
  name: string;
  description: string;
  prompt: string;
  tools: string[];
  triggers: string[];
  createdAt: number;
  updatedAt: number;
}

/**
 * 技能草稿：由失败模式自动生成的建议技能。
 * 草稿不自动生效——写入 `skills` 表并注入系统提示前必须经人工 approve
 * （守 ROADMAP「不允许无评测的自修改」）。
 */
export interface SkillDraft {
  name: string;
  description: string;
  prompt: string;
  tools: string[];
  triggers: string[];
  status: "pending" | "approved" | "rejected";
  /** 生成该草稿的失败模式来源（工具名 × 错误码），便于追溯。 */
  sourceFailures: { toolName: string; errorCode: string }[];
  createdAt: number;
  updatedAt: number;
}

/** 跨 run / 跨重启的控制面快照：目标、计划、已核实变更、最后错误。 */
export interface RunCheckpoint {
  runId: string;
  sessionId: string;
  status: "interrupted" | "failed" | "cancelled";
  goal: string;
  /** 失败那次 run 的 agent mode；旧 checkpoint 行没有该列，恢复时回退到 work。 */
  mode?: "code" | "work" | "design";
  /** 失败那次 run 生效的审批策略（含单次覆盖）；旧行缺省时恢复回退到会话设置。 */
  permissionMode?: PermissionMode;
  /** 失败那次 run 的推理档位；旧行缺省时恢复回退到 medium。 */
  reasoningEffort?: "low" | "medium" | "high";
  planSteps: PlanStep[];
  /**
   * 权威跨 run 状态的序列化快照（working_states 整表）。
   * 旧行没有该字段时，恢复回退到 goal/planSteps。
   */
  workingState?: string | null;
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
  /** 建卡那次 run 的生效模式；老库/老行没有该列时为 undefined，不伪造值。 */
  permissionMode?: PermissionMode;
  /** 建卡那次 run 的 agent mode（code/work/design）；老行缺省时恢复路径才回退推断。 */
  mode?: "code" | "work" | "design";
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
  | "usage.side"
  | "verification.completed"
  | "workspace.changed"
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
  /** 纯文本为字符串；含图用户消息为 ContentPart 数组。 */
  content: string | null | ContentPart[];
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

/**
 * 估算金额：真实 token 数 × 用户配置单价（见 pricing.ts）。
 * 只有两档单价都配置时才产出；缺省时字段整个不出现，UI 只显示 token。
 * `estimated: true` 是硬标记，UI 必须据此显示「估算，以账单为准」。
 */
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
  /** 估算金额，未配置单价时不出现。 */
  cost?: UsageCost;
}

/** side-call（子代理 / 验证器 / 上下文滚动摘要）的用量事件载荷。 */
export type SideUsageSource = "context-summary" | "verifier" | "subagent";

export interface SideUsageSnapshot {
  model: string;
  source: SideUsageSource;
  inputTokens?: number;
  outputTokens?: number;
  cost: UsageCost;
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
  /** 绑定 worktree 后主仓库的 .git 目录；未绑定为 undefined。 */
  gitDir?: string;
  /** git_worktree_add 创建并绑定 worktree 后回调内核切换本次 run 的根。 */
  bindWorktree?(worktreeRoot: string, gitDir: string): void;
  signal: AbortSignal;
  updatePlan(steps: PlanStep[]): void;
  /** 读取当前会话的计划；complete_step 需要按 id 更新单步。 */
  getPlan?(): PlanStep[];
  /**
   * 内核注入：把 evidence 里的 tool_call_id 解析为成功工具调用的证据条目；
   * 不存在 / 不属于本会话 / 结果不是 ok 时返回 null（complete_step 拒绝）。
   */
  lookupToolEvidence?(toolCallId: string): PlanStepEvidence | null;
  /** 回读被截断的工具结果；只允许读同一会话里的 tool 消息。 */
  readToolResult?(
    handle: string,
    offset: number,
    length: number,
  ): ToolResultSlice | null;
  /** 记忆三件套（由内核注入，数据在 store）。 */
  remember?(text: string, scope?: string): Memory;
  recall?(query: string): MemoryHit[];
  forget?(id: string): boolean;
  /** 笔记（由内核注入，数据在 store）。 */
  addNote?(input: {
    title: string;
    content: string;
    tags?: string[];
    category?: string;
  }): Note;
  searchNotes?(query: string): NoteHit[];
  /**
   * 子代理派生（由内核注入）。所有子代理强制只读；`readOnly` 仅为兼容保留，
   * 写操作必须回到父 run 走审批。
   */
  spawnSubagent?(spec: {
    name?: string;
    role?: string;
    goal: string;
    tools?: string[];
    maxSteps?: number;
    readOnly: boolean;
  }): Promise<{ name: string; report: string }>;
  /**
   * run_code 沙盒内的程序化工具调用：只允许只读内置工具，
   * 复用同一套路径/敏感文件策略与审计。
   */
  callTool?(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  /** 长程工作状态：state_update 写入、内核每轮注入 <working_state>。 */
  getWorkingState?(): WorkingState;
  updateWorkingState?(patch: WorkingStatePatch): WorkingState;
}

export interface ToolResult {
  content: string;
  isError?: boolean;
}

/** 工具来源。内置工具可省略，发布到 `/api/tools` 时缺省归一为 `builtin`。 */
export type ToolSource = "builtin" | "external" | "scene-pack" | "mcp" | "plugin";

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  requiresApproval: boolean;
  readOnly?: boolean;
  parallelSafe?: boolean;
  maxResultBytes?: number;
  /**
   * 可选、向后兼容：`acceptEdits` 模式下是否免批直执。
   * 只有显式为 true 的工作区写工具才放行；命令执行类（shell_run）不设此位，
   * 因此在任何模式下都必批。默认拒绝，新增工具不会静默绕过审批。
   */
  autoApproveInAcceptEdits?: boolean;
  source?: ToolSource;
  parse(args: unknown): Record<string, unknown>;
  invoke(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

/**
 * 外部工具的描述 —— 由**宿主**提供。
 *
 * 用途：宿主（例如桌面端里的工坊页面）自己实现了某项能力（工坊的 29 个场景工具
 * 就在页面里，操作的是页面自己的 localStorage），把它登记给内核，
 * 内核就能像调用内置工具一样调用它 —— **用户的数据不必迁移，工具也不必重写**。
 *
 * 契约与 `ToolDefinition` 对齐的范围（P0-B2）：
 * - `requiresApproval` **必填**（与内置工具同口径：默认拒绝）。HTTP JSON 在运行期
 *   若仍漏填，内核按「需要审批」处理（fail-closed），见 external-tools.ts；
 * - `parallelSafe` / `autoApproveInAcceptEdits` 可由宿主声明；
 * - `source` 固定由内核标为 `external`，不接受宿主自报（防伪造来源）。
 * - `maxResultBytes` 内核尚无消费端（截断走 `truncateToolPayload`），不纳入契约。
 */
export interface ExternalToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  requiresApproval: boolean;
  readOnly?: boolean;
  /** 缺省由 `readOnly` 派生（只读 ⇒ 并行安全）；宿主可显式覆盖。 */
  parallelSafe?: boolean;
  /** 仅显式为 true 才在 `acceptEdits` 下免批；缺省 false（默认拒绝）。 */
  autoApproveInAcceptEdits?: boolean;
}

/** 单个工具在某一权限模式下的**派生结果**（内核按 permission-policy 纯函数预计算）。 */
export interface ToolModeFacts {
  /** 模型在该模式下是否看得见该工具（plan / read-only 只留只读工具）。 */
  visible: boolean;
  /** 该模式下调用该工具是否需要审批（`approvalRequiredForMode` 的真值）。 */
  approvalRequired: boolean;
  /** 该模式下调用是否被禁止执行（非只读工具在 plan / read-only 下）。 */
  blocked: boolean;
}

/**
 * `GET /api/tools` 的发布形状（P0-B2）。
 *
 * 一半是工具自身事实（来源 / 只读 / 并行安全 / acceptEdits 免批位），
 * 一半是内核**已导出的按模式生效结果**（`modes`）。前端只渲染这些事实，
 * 不维护工具名表、不自行重算策略（`mcp_*` 与宿主上报的外部工具名是动态的）。
 */
export interface ToolCatalogEntry {
  name: string;
  description: string;
  requiresApproval: boolean;
  readOnly: boolean;
  parallelSafe: boolean;
  autoApproveInAcceptEdits: boolean;
  source: ToolSource;
  modes: Record<PermissionMode, ToolModeFacts>;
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
  /** 活动 run 的生效模式，由 API 层从内核注入；无活动 run 为 null。 */
  activeRunPermissionMode: PermissionMode | null;
}
