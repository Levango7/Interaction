import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { isPermissionMode } from "./permission-policy.js";
import type {
  AgentEvent,
  Approval,
  ChatMessage,
  ContextSummary,
  ContentPart,
  EventType,
  MessageRole,
  Memory,
  MemoryHit,
  Note,
  NoteHit,
  PermissionMode,
  Plan,
  Skill,
  SkillDraft,
  PlanStep,
  Project,
  RunCheckpoint,
  Schedule,
  Session,
  SessionDetail,
  SessionStatus,
  Task,
  ToolCall,
  ToolCallOutcome,
  ToolStat,
  FailureMode,
  FailureModeCluster,
  McpServerRecord,
  Workspace,
  WorkspaceChange,
  WorkspaceSource,
  WorkingFile,
  WorkingState,
  WorkingStatePatch,
} from "./types.js";

type SqlRow = Record<string, unknown>;

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" ? value : Number(value) || fallback;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function mapSession(row: SqlRow): Session {
  return {
    id: asString(row.id),
    title: asString(row.title, "新会话"),
    status: asString(row.status, "idle") as SessionStatus,
    model: asString(row.model),
    projectId: asString(row.project_id),
    workspaceId: asString(row.workspace_id),
    workspace: asString(row.workspace),
    gitDir: row.git_dir ? asString(row.git_dir) : undefined,
    scope: asString(row.scope, "local") === "cloud" ? "cloud" : "local",
    // 持久化读取是边界：库里出现未知值（旧版本/手工改动）时安全回落到 ask。
    permissionMode: isPermissionMode(row.permission_mode) ? row.permission_mode : "ask",
    archived: asNumber(row.archived) === 1,
    lastRunMode:
      row.last_run_mode === "code" ||
      row.last_run_mode === "work" ||
      row.last_run_mode === "design"
        ? row.last_run_mode
        : undefined,
    lastRunPermissionMode: isPermissionMode(row.last_run_permission_mode)
      ? row.last_run_permission_mode
      : undefined,
    lastRunReasoningEffort:
      row.last_run_reasoning_effort === "low" ||
      row.last_run_reasoning_effort === "medium" ||
      row.last_run_reasoning_effort === "high"
        ? row.last_run_reasoning_effort
        : undefined,
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

function mapProject(row: SqlRow): Project {
  return {
    id: asString(row.id),
    name: asString(row.name, "未命名项目"),
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

function parseWorkspaceSource(raw: unknown): WorkspaceSource | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object") return undefined;
  const value = parsed as Record<string, unknown>;
  if (value.kind === "local") return { kind: "local" };
  if (value.kind !== "cloud") return undefined;
  const provider = value.provider;
  if (provider !== "github" && provider !== "gitlab" && provider !== "gitee") {
    return undefined;
  }
  if (
    typeof value.owner !== "string" ||
    typeof value.repo !== "string" ||
    typeof value.branch !== "string" ||
    typeof value.url !== "string"
  ) {
    return undefined;
  }
  const clonedAt =
    typeof value.clonedAt === "number" && Number.isFinite(value.clonedAt)
      ? value.clonedAt
      : 0;
  const lastPulledAt =
    value.lastPulledAt === null
      ? null
      : typeof value.lastPulledAt === "number" && Number.isFinite(value.lastPulledAt)
        ? value.lastPulledAt
        : null;
  return {
    kind: "cloud",
    provider,
    owner: value.owner,
    repo: value.repo,
    branch: value.branch,
    url: value.url,
    clonedAt,
    lastPulledAt,
  };
}

function mapWorkspace(row: SqlRow): Workspace {
  const source = parseWorkspaceSource(row.source_json);
  return {
    id: asString(row.id),
    projectId: asString(row.project_id),
    name: asString(row.name, "默认工作区"),
    root: asString(row.root),
    isDefault: asNumber(row.is_default) === 1,
    ...(source ? { source } : {}),
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

function mapTask(row: SqlRow): Task {
  const scheduleAt = asNumber(row.schedule_at);
  return {
    id: asString(row.id),
    projectId: asString(row.project_id),
    workspaceId: asString(row.workspace_id),
    title: asString(row.title),
    status: asString(row.status, "todo") as Task["status"],
    scheduleAt: scheduleAt || null,
    sessionId: row.session_id ? asString(row.session_id) : null,
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

function mapSchedule(row: SqlRow): Schedule {
  return {
    id: asString(row.id),
    sessionId: asString(row.session_id),
    cron: asString(row.cron),
    enabled: asNumber(row.enabled) === 1,
    goal: asString(row.goal),
    lastFiredAt: row.last_fired_at ? asNumber(row.last_fired_at) : null,
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

function mapMcpServer(row: SqlRow): McpServerRecord {
  const parsedArgs = parseJson<string[]>(row.args, []);
  return {
    name: asString(row.name),
    transport: asString(row.transport) === "http" ? "http" : "stdio",
    command: typeof row.command === "string" ? row.command : null,
    args: Array.isArray(parsedArgs) ? parsedArgs.map(String) : [],
    url: typeof row.url === "string" ? row.url : null,
    token: typeof row.token === "string" ? row.token : null,
    timeoutMs:
      row.timeout_ms === null || row.timeout_ms === undefined
        ? null
        : asNumber(row.timeout_ms),
    enabled: asNumber(row.enabled) === 1,
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

function mapWorkspaceChange(row: SqlRow): WorkspaceChange {
  const change: WorkspaceChange = {
    id: asString(row.id),
    sessionId: asString(row.session_id),
    runId: asString(row.run_id),
    tool: asString(row.tool) as WorkspaceChange["tool"],
    path: asString(row.path),
    beforeText: typeof row.before_text === "string" ? row.before_text : null,
    afterText: typeof row.after_text === "string" ? row.after_text : null,
    existedBefore: asNumber(row.existed_before) === 1,
    trashedTo: typeof row.trashed_to === "string" ? row.trashed_to : null,
    workspaceRoot: asString(row.workspace_root),
    gitDir: typeof row.git_dir === "string" ? row.git_dir : null,
    createdAt: asNumber(row.created_at),
    revertedAt: row.reverted_at === null || row.reverted_at === undefined
      ? null
      : asNumber(row.reverted_at),
  };
  const toolCallId = asString(row.tool_call_id);
  if (toolCallId) change.toolCallId = toolCallId;
  const fromPath = asString(row.from_path);
  if (fromPath) change.fromPath = fromPath;
  return change;
}

function mapMessage(row: SqlRow): ChatMessage {
  const toolCalls = parseJson<ToolCall[] | undefined>(row.tool_calls, undefined);
  const parts = parseJson<ContentPart[] | undefined>(row.parts, undefined);
  const message: ChatMessage = {
    id: asString(row.id),
    sessionId: asString(row.session_id),
    seq: asNumber(row.seq),
    role: asString(row.role) as MessageRole,
    content: asString(row.content),
    createdAt: asNumber(row.created_at),
  };
  if (parts && parts.length) message.parts = parts;
  if (toolCalls && toolCalls.length) message.toolCalls = toolCalls;
  const toolCallId = asString(row.tool_call_id);
  if (toolCallId) message.toolCallId = toolCallId;
  const toolName = asString(row.tool_name);
  if (toolName) message.toolName = toolName;
  return message;
}

function mapApproval(row: SqlRow): Approval {
  const approval: Approval = {
    id: asString(row.id),
    sessionId: asString(row.session_id),
    runId: asString(row.run_id),
    toolCallId: asString(row.tool_call_id),
    toolName: asString(row.tool_name),
    args: parseJson(row.args, {}),
    status: asString(row.status, "pending") as Approval["status"],
    createdAt: asNumber(row.created_at),
  };
  const messageId = asString(row.message_id);
  if (messageId) approval.messageId = messageId;
  const argsHash = asString(row.args_hash);
  if (argsHash) approval.argsHash = argsHash;
  const consumedAt = asNumber(row.consumed_at);
  if (consumedAt) approval.consumedAt = consumedAt;
  const resolvedAt = asNumber(row.resolved_at);
  if (resolvedAt) approval.resolvedAt = resolvedAt;
  const reason = asString(row.reason);
  if (reason) approval.reason = reason;
  /* 老库无该列 / 老行为 NULL / 脏值都当作「没记录」，不伪造一个模式出来。 */
  if (isPermissionMode(row.permission_mode)) approval.permissionMode = row.permission_mode;
  if (row.mode === "code" || row.mode === "work" || row.mode === "design") {
    approval.mode = row.mode;
  }
  return approval;
}

function mapEvent(row: SqlRow): AgentEvent {
  const event: AgentEvent = {
    seq: asNumber(row.seq),
    sessionId: asString(row.session_id),
    type: asString(row.type) as EventType,
    payload: parseJson<Record<string, unknown>>(row.payload, {}),
    createdAt: asNumber(row.created_at),
  };
  const runId = asString(row.run_id);
  if (runId) event.runId = runId;
  return event;
}

function mapPlan(sessionId: string, row: SqlRow | undefined): Plan {
  if (!row) return { sessionId, steps: [], updatedAt: 0 };
  return {
    sessionId,
    steps: parseJson<PlanStep[]>(row.steps, []),
    updatedAt: asNumber(row.updated_at),
  };
}

function mapWorkingState(
  sessionId: string,
  row: SqlRow | undefined,
): WorkingState {
  if (!row) {
    return {
      sessionId,
      goal: "",
      decisions: [],
      files: [],
      commands: [],
      deadEnds: [],
      nextSteps: [],
      updatedAt: 0,
    };
  }
  return {
    sessionId,
    goal: asString(row.goal),
    decisions: uniqueStrings(parseJson<string[]>(row.decisions, []), 8),
    files: mergeWorkingFiles(
      [],
      parseJson<WorkingFile[]>(row.files, []),
      12,
    ),
    commands: uniqueStrings(parseJson<string[]>(row.commands, []), 8),
    deadEnds: uniqueStrings(parseJson<string[]>(row.dead_ends, []), 6),
    nextSteps: uniqueStrings(parseJson<string[]>(row.next_steps, []), 6),
    updatedAt: asNumber(row.updated_at),
  };
}

function uniqueStrings(values: string[], max: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const text = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result.slice(-max);
}

function mergeWorkingFiles(
  existing: WorkingFile[],
  incoming: WorkingFile[],
  max: number,
): WorkingFile[] {
  const byPath = new Map<string, WorkingFile>();
  for (const file of [...existing, ...incoming]) {
    const filePath = String(file.path ?? "").trim().slice(0, 240);
    if (!filePath) continue;
    byPath.set(filePath.toLowerCase(), {
      path: filePath,
      tool: String(file.tool ?? "unknown").slice(0, 40),
      updatedAt: Number(file.updatedAt) || Date.now(),
    });
  }
  return [...byPath.values()].slice(-max);
}

function mapMemory(row: SqlRow): Memory {
  return {
    id: asString(row.id),
    scope: asString(row.scope),
    text: asString(row.text),
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

function mapSkill(row: SqlRow): Skill {
  return {
    name: asString(row.name),
    description: asString(row.description),
    prompt: asString(row.prompt),
    tools: parseJson<string[]>(row.tools, []),
    triggers: parseJson<string[]>(row.triggers, []),
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

function mapSkillDraft(row: SqlRow): SkillDraft {
  return {
    name: asString(row.name),
    description: asString(row.description),
    prompt: asString(row.prompt),
    tools: parseJson<string[]>(row.tools, []),
    triggers: parseJson<string[]>(row.triggers, []),
    status: asString(row.status) as SkillDraft["status"],
    sourceFailures: parseJson<SkillDraft["sourceFailures"]>(
      row.source_failures,
      [],
    ),
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

/**
 * 中文按字二元组、英文/数字按词切分，归一化小写。
 * 例：「生成本周周报」→ ["生成","成本","本周","周周","周报"]。
 */
function tokenize(text: string): string[] {
  const normalized = String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ");
  const tokens: string[] = [];
  for (const word of normalized.split(/\s+/)) {
    if (!word) continue;
    if (/^[\u4e00-\u9fff]+$/.test(word)) {
      if (word.length === 1) tokens.push(word);
      else {
        for (let i = 0; i + 1 < word.length; i += 1) {
          tokens.push(word.slice(i, i + 2));
        }
      }
    } else {
      tokens.push(word);
    }
  }
  return tokens;
}

/** 词法 + 字符二元组重叠打分（轻量语义兜底，非 embedding）。 */
function overlapScore(terms: string[], text: string): number {
  if (terms.length === 0) return 0;
  const tokens = new Set(tokenize(text));
  const bigrams = new Set<string>();
  const normalized = String(text).toLowerCase();
  for (let i = 0; i + 1 < normalized.length; i += 1) {
    const pair = normalized.slice(i, i + 2);
    if (/[a-z0-9\u4e00-\u9fff]/.test(pair)) bigrams.add(pair);
  }
  let hits = 0;
  for (const term of terms) {
    if (tokens.has(term)) hits += 2;
    else if (term.length >= 2 && bigrams.has(term.slice(0, 2))) hits += 1;
  }
  return hits;
}

function mapNote(row: SqlRow): Note {
  return {
    id: asString(row.id),
    title: asString(row.title),
    content: asString(row.content),
    tags: parseJson<string[]>(row.tags, []),
    category: row.category === null || row.category === undefined
      ? null
      : asString(row.category),
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

function mapNoteHit(row: SqlRow, score: number): NoteHit {
  return { ...mapNote(row), score };
}

/**
 * 轻量字二元组词频向量（确定性、零依赖）。
 * 不是模型 embedding；只用于「换了说法」的字面重叠兜底。
 */
function ngramVector(text: string): Record<string, number> {
  const normalized = String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ");
  const vector: Record<string, number> = {};
  const tokens = normalized.split(/\s+/).filter((token) => token.length > 0);
  for (const token of tokens) {
    for (let i = 0; i + 1 < token.length; i += 1) {
      const bigram = token.slice(i, i + 2);
      vector[bigram] = (vector[bigram] ?? 0) + 1;
    }
  }
  return vector;
}

function cosineScore(
  a: Record<string, number>,
  b: Record<string, number>,
): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const key of Object.keys(a)) {
    const av = a[key];
    if (av === undefined) continue;
    normA += av * av;
  }
  for (const key of Object.keys(b)) {
    const bv = b[key];
    if (bv === undefined) continue;
    normB += bv * bv;
    const av = a[key];
    if (av !== undefined) dot += av * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function mapRunCheckpoint(row: SqlRow): RunCheckpoint {
  const status = asString(row.status, "failed");
  return {
    runId: asString(row.run_id),
    sessionId: asString(row.session_id),
    status:
      status === "interrupted" || status === "cancelled" ? status : "failed",
    goal: asString(row.goal),
    mode:
      row.mode === "code" || row.mode === "work" || row.mode === "design"
        ? row.mode
        : undefined,
    permissionMode:
      row.permission_mode === "ask" ||
      row.permission_mode === "read-only" ||
      row.permission_mode === "plan" ||
      row.permission_mode === "acceptEdits"
        ? row.permission_mode
        : undefined,
    reasoningEffort:
      row.reasoning_effort === "low" ||
      row.reasoning_effort === "medium" ||
      row.reasoning_effort === "high"
        ? row.reasoning_effort
        : undefined,
    planSteps: parseJson<PlanStep[]>(row.plan_steps, []),
    workingState:
      typeof row.working_state === "string" ? row.working_state : null,
    lastError: asString(row.last_error) || null,
    toolCounts: parseJson<Record<string, number>>(row.tool_counts, {}),
    mutations: parseJson<unknown[]>(row.mutations, []),
    steps: asNumber(row.steps),
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    model TEXT NOT NULL,
    project_id TEXT,
    workspace_id TEXT,
    workspace TEXT NOT NULL,
    git_dir TEXT,
    scope TEXT NOT NULL DEFAULT 'local',
    permission_mode TEXT NOT NULL DEFAULT 'ask',
    archived INTEGER NOT NULL DEFAULT 0,
    last_run_mode TEXT,
    last_run_permission_mode TEXT,
    last_run_reasoning_effort TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    tool_calls TEXT,
    tool_call_id TEXT,
    tool_name TEXT,
    parts TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS context_summaries (
    session_id TEXT PRIMARY KEY,
    summary TEXT NOT NULL,
    through_message_id TEXT NOT NULL,
    through_seq INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    run_id TEXT,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_events_session_seq
    ON events(session_id, seq)`,
  `CREATE TABLE IF NOT EXISTS approvals (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    message_id TEXT,
    tool_call_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    args TEXT NOT NULL,
    args_hash TEXT,
    permission_mode TEXT,
    mode TEXT,
    status TEXT NOT NULL,
    reason TEXT,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    consumed_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_approvals_session
    ON approvals(session_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_approvals_tool_call
    ON approvals(session_id, run_id, message_id, tool_call_id)`,
  `CREATE TABLE IF NOT EXISTS plans (
    session_id TEXT PRIMARY KEY,
    steps TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_memories_scope
    ON memories(scope, updated_at)`,
  `CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]',
    category TEXT,
    embedding BLOB,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
    note_id, title, content, tokenize='unicode61'
  )`,
  `CREATE TABLE IF NOT EXISTS skills (
    name TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    prompt TEXT NOT NULL,
    tools TEXT NOT NULL DEFAULT '[]',
    triggers TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS skill_drafts (
    name TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    prompt TEXT NOT NULL,
    tools TEXT NOT NULL DEFAULT '[]',
    triggers TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending',
    source_failures TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS run_checkpoints (
    run_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    status TEXT NOT NULL,
    goal TEXT NOT NULL,
    mode TEXT,
    permission_mode TEXT,
    reasoning_effort TEXT,
    plan_steps TEXT NOT NULL,
    last_error TEXT,
    tool_counts TEXT NOT NULL,
    mutations TEXT NOT NULL,
    steps INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_run_checkpoints_session
    ON run_checkpoints(session_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS working_states (
    session_id TEXT PRIMARY KEY,
    goal TEXT NOT NULL DEFAULT '',
    decisions TEXT NOT NULL DEFAULT '[]',
    files TEXT NOT NULL DEFAULT '[]',
    commands TEXT NOT NULL DEFAULT '[]',
    dead_ends TEXT NOT NULL DEFAULT '[]',
    next_steps TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    root TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    source_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_workspaces_project
    ON workspaces(project_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    schedule_at INTEGER,
    session_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_project
    ON tasks(project_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    cron TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    goal TEXT NOT NULL,
    last_fired_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_schedules_session
    ON schedules(session_id, created_at)`,
  /* 写类工具的可撤销变更账本（DIFF-1）：写工具成功时追加，撤销时标 reverted_at。
     before_text / after_text 只对文本文件捕获（≤200 KB）；其余列见 types.WorkspaceChange。 */
  `CREATE TABLE IF NOT EXISTS workspace_changes (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    tool_call_id TEXT,
    tool TEXT NOT NULL,
    path TEXT NOT NULL,
    from_path TEXT,
    before_text TEXT,
    after_text TEXT,
    existed_before INTEGER NOT NULL DEFAULT 0,
    trashed_to TEXT,
    workspace_root TEXT NOT NULL,
    git_dir TEXT,
    created_at INTEGER NOT NULL,
    reverted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_workspace_changes_session
    ON workspace_changes(session_id, created_at)`,
  /* MCP 服务器持久化配置（MCP-2）：管理 UI 增删改的服务器落这里；与 env 的
     AGENT_MCP_SERVERS 合并生效。token 只存库、API 只回 tokenSet。 */
  `CREATE TABLE IF NOT EXISTS mcp_servers (
    name TEXT PRIMARY KEY,
    transport TEXT NOT NULL,
    command TEXT,
    args TEXT NOT NULL DEFAULT '[]',
    url TEXT,
    token TEXT,
    timeout_ms INTEGER,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  /* 跨会话累计的模型调用真实 usage。纯追加事件日志：不建 version/deleted_at。
     message_id UNIQUE 作幂等键（防 recovery 重放 / 重复 emit），INSERT OR IGNORE。 */
  `CREATE TABLE IF NOT EXISTS usage_records (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id    TEXT    NOT NULL UNIQUE,
    session_id    TEXT    NOT NULL,
    run_id        TEXT,
    model         TEXT    NOT NULL,
    input_tokens  INTEGER NOT NULL CHECK (input_tokens  >= 0),
    output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
    total_tokens  INTEGER NOT NULL CHECK (total_tokens  >= 0),
    created_at    INTEGER NOT NULL
  )`,
  /* 跨会话累计的工具调用结果（自进化第一环：成功率统计）。
     纯追加事件日志：tool_call_id UNIQUE 作幂等键（防 recovery 重放 / 重复记账），
     INSERT OR IGNORE。 */
  `CREATE TABLE IF NOT EXISTS tool_call_outcomes (
    tool_call_id TEXT PRIMARY KEY,
    session_id   TEXT NOT NULL,
    run_id       TEXT NOT NULL,
    tool_name    TEXT NOT NULL,
    outcome      TEXT NOT NULL CHECK (outcome IN ('ok', 'error')),
    error_code   TEXT,
    error_kind   TEXT,
    created_at   INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tool_outcomes_tool
    ON tool_call_outcomes(tool_name, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_tool_outcomes_session
    ON tool_call_outcomes(session_id, created_at)`,
];

export class AgentStore {
  private readonly db: DatabaseSync;
  private readonly defaultWorkspaceRoot: string;
  readonly defaultProjectId: string;
  readonly defaultWorkspaceId: string;

  constructor(dbPath: string, defaultWorkspaceRoot?: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.defaultWorkspaceRoot = path.resolve(defaultWorkspaceRoot ?? process.cwd());
    this.db.prepare("PRAGMA journal_mode = WAL").run();
    this.db.prepare("PRAGMA foreign_keys = ON").run();
    for (const statement of SCHEMA_STATEMENTS) {
      this.db.prepare(statement).run();
    }
    for (const statement of [
      "ALTER TABLE approvals ADD COLUMN message_id TEXT",
      "ALTER TABLE approvals ADD COLUMN args_hash TEXT",
      "ALTER TABLE approvals ADD COLUMN consumed_at INTEGER",
      /* 老库平滑升级：可空列，旧行读到 NULL → Approval.permissionMode 为 undefined，
         恢复路径回退到会话模式；新库已由 CREATE TABLE 建列，重复执行会被下方吞掉。 */
      "ALTER TABLE approvals ADD COLUMN permission_mode TEXT",
      "ALTER TABLE approvals ADD COLUMN mode TEXT",
      "ALTER TABLE sessions ADD COLUMN project_id TEXT",
      "ALTER TABLE sessions ADD COLUMN workspace_id TEXT",
      "ALTER TABLE sessions ADD COLUMN scope TEXT DEFAULT 'local'",
      "ALTER TABLE sessions ADD COLUMN git_dir TEXT",
      /* 老库平滑升级：非空 + 默认值，旧代码/旧行读到 'ask' 行为不变；
         新库已由 CREATE TABLE 建列，这里重复执行会抛 duplicate column，被下方吞掉。 */
      "ALTER TABLE sessions ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'ask'",
      /* 老库平滑升级：归档标记非空 + 默认 0，旧行视为未归档。 */
      "ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0",
      /* 老库平滑升级：记录最近一次 run 的生效设置（可空，旧行回退到 checkpoint/会话默认）。 */
      "ALTER TABLE sessions ADD COLUMN last_run_mode TEXT",
      "ALTER TABLE sessions ADD COLUMN last_run_permission_mode TEXT",
      "ALTER TABLE sessions ADD COLUMN last_run_reasoning_effort TEXT",
      /* 老库平滑升级：任务关联启动会话（可空）。 */
      "ALTER TABLE tasks ADD COLUMN session_id TEXT",
      /* 老库平滑升级：云端工作区来源元数据（可空，旧行视为本地工作区）。 */
      "ALTER TABLE workspaces ADD COLUMN source_json TEXT",
      "ALTER TABLE messages ADD COLUMN parts TEXT",
      "ALTER TABLE run_checkpoints ADD COLUMN working_state TEXT",
      "ALTER TABLE run_checkpoints ADD COLUMN mode TEXT",
      "ALTER TABLE run_checkpoints ADD COLUMN permission_mode TEXT",
      "ALTER TABLE run_checkpoints ADD COLUMN reasoning_effort TEXT",
      "ALTER TABLE tool_call_outcomes ADD COLUMN error_kind TEXT",
    ]) {
      try {
        this.db.prepare(statement).run();
      } catch {
        // Column already exists on databases created by the current schema.
      }
    }
    this.ensureMessageSeqUnique();
    const seeded = this.seedDefaults(defaultWorkspaceRoot ?? process.cwd());
    this.defaultProjectId = seeded.projectId;
    this.defaultWorkspaceId = seeded.workspaceId;
    this.db
      .prepare(
        `UPDATE sessions SET
           project_id = COALESCE(project_id, ?),
           workspace_id = COALESCE(workspace_id, ?),
           scope = COALESCE(scope, 'local')
         WHERE project_id IS NULL OR workspace_id IS NULL OR scope IS NULL`,
      )
      .run(this.defaultProjectId, this.defaultWorkspaceId);
  }

  /**
   * messages 的 (session_id, seq) 唯一性是内核应答判定的正确性基础。
   * 老库只有普通索引：先探测是否已是唯一索引；不是则在一个事务里去重（按原顺序重排 seq）
   * 并换成唯一索引。新库直接建唯一索引。
   */
  private ensureMessageSeqUnique(): void {
    const existing = this.db
      .prepare(
        `SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_messages_session_seq'`,
      )
      .get() as SqlRow | undefined;
    if (existing && /CREATE\s+UNIQUE\s+INDEX/i.test(asString(existing.sql))) {
      return;
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare(`DROP INDEX IF EXISTS idx_messages_session_seq`).run();
      const duplicateSessions = this.db
        .prepare(
          `SELECT session_id FROM messages
           GROUP BY session_id, seq
           HAVING COUNT(*) > 1`,
        )
        .all() as SqlRow[];
      for (const duplicate of duplicateSessions) {
        const sessionId = asString(duplicate.session_id);
        const rows = this.db
          .prepare(
            `SELECT id FROM messages
             WHERE session_id = ?
             ORDER BY seq ASC, created_at ASC, rowid ASC`,
          )
          .all(sessionId) as SqlRow[];
        const update = this.db.prepare(
          `UPDATE messages SET seq = ? WHERE id = ?`,
        );
        rows.forEach((row, index) => {
          update.run(index + 1, asString(row.id));
        });
      }
      this.db
        .prepare(
          `CREATE UNIQUE INDEX idx_messages_session_seq
           ON messages(session_id, seq)`,
        )
        .run();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private seedDefaults(root: string): { projectId: string; workspaceId: string } {
    const now = Date.now();
    let projectRow = this.db
      .prepare(`SELECT * FROM projects ORDER BY created_at ASC LIMIT 1`)
      .get() as SqlRow | undefined;
    if (!projectRow) {
      const id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO projects (id, name, created_at, updated_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(id, "默认项目", now, now);
      projectRow = this.db
        .prepare(`SELECT * FROM projects WHERE id = ?`)
        .get(id) as SqlRow;
    }
    const project = mapProject(projectRow);
    let workspaceRow = this.db
      .prepare(
        `SELECT * FROM workspaces
         WHERE project_id = ? ORDER BY is_default DESC, created_at ASC LIMIT 1`,
      )
      .get(project.id) as SqlRow | undefined;
    if (!workspaceRow) {
      const id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO workspaces
           (id, project_id, name, root, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(id, project.id, "默认工作区", path.resolve(root), now, now);
      workspaceRow = this.db
        .prepare(`SELECT * FROM workspaces WHERE id = ?`)
        .get(id) as SqlRow;
    }
    return {
      projectId: project.id,
      workspaceId: mapWorkspace(workspaceRow).id,
    };
  }

  close(): void {
    this.db.close();
  }

  createSession(input: {
    title?: string;
    model: string;
    workspace: string;
    projectId?: string;
    workspaceId?: string;
    scope?: "local" | "cloud";
    gitDir?: string;
  }): Session {
    const now = Date.now();
    const session: Session = {
      id: randomUUID(),
      title: input.title?.trim() || "新会话",
      status: "idle",
      model: input.model,
      projectId: input.projectId ?? this.defaultProjectId,
      workspaceId: input.workspaceId ?? this.defaultWorkspaceId,
      workspace: input.workspace,
      scope: input.scope === "cloud" ? "cloud" : "local",
      gitDir: input.gitDir,
      permissionMode: "ask",
      archived: false,
      createdAt: now,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO sessions
         (id, title, status, model, project_id, workspace_id, workspace, scope,
          git_dir, permission_mode, archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        session.id,
        session.title,
        session.status,
        session.model,
        session.projectId,
        session.workspaceId,
        session.workspace,
        session.scope,
        session.gitDir ?? null,
        session.permissionMode,
        0,
        session.createdAt,
        session.updatedAt,
      );
    return session;
  }

  listSessions(): Session[] {
    const rows = this.db
      .prepare(`SELECT * FROM sessions ORDER BY updated_at DESC`)
      .all() as SqlRow[];
    return rows.map(mapSession);
  }

  getSession(id: string): Session | undefined {
    const row = this.db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id) as
      | SqlRow
      | undefined;
    return row ? mapSession(row) : undefined;
  }

  updateSession(
    id: string,
    patch: Partial<
      Pick<
        Session,
        | "title"
        | "status"
        | "model"
        | "permissionMode"
        | "workspace"
        | "gitDir"
        | "archived"
        | "updatedAt"
      >
    >,
  ): Session | undefined {
    const current = this.getSession(id);
    if (!current) return undefined;
    const next: Session = {
      ...current,
      ...patch,
      updatedAt: patch.updatedAt ?? Date.now(),
    };
    this.db
      .prepare(
        `UPDATE sessions SET title = ?, status = ?, model = ?, permission_mode = ?,
         workspace = ?, git_dir = ?, archived = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        next.title,
        next.status,
        next.model,
        next.permissionMode,
        next.workspace,
        next.gitDir ?? null,
        next.archived ? 1 : 0,
        next.updatedAt,
        id,
      );
    return next;
  }

  deleteSession(id: string): void {
    /* 一次“删除会话”必须是原子的：任何一张表删到一半失败，不能留下
       半删的会话和孤儿数据。会话级记忆、调度、usage/outcome 都带 session 归属，
       一并删除（否则 session:<id> 记忆永久落盘，scheduler 还会每 30s 扫描死会话）。 */
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare(`DELETE FROM messages WHERE session_id = ?`).run(id);
      this.db.prepare(`DELETE FROM context_summaries WHERE session_id = ?`).run(id);
      this.db.prepare(`DELETE FROM events WHERE session_id = ?`).run(id);
      this.db.prepare(`DELETE FROM approvals WHERE session_id = ?`).run(id);
      this.db.prepare(`DELETE FROM plans WHERE session_id = ?`).run(id);
      this.db.prepare(`DELETE FROM run_checkpoints WHERE session_id = ?`).run(id);
      this.db.prepare(`DELETE FROM working_states WHERE session_id = ?`).run(id);
      this.db.prepare(`DELETE FROM memories WHERE scope = ?`).run(
        "session:" + id,
      );
      this.db.prepare(`DELETE FROM schedules WHERE session_id = ?`).run(id);
      this.db.prepare(`DELETE FROM workspace_changes WHERE session_id = ?`).run(id);
      this.db.prepare(`DELETE FROM usage_records WHERE session_id = ?`).run(id);
      this.db
        .prepare(`DELETE FROM tool_call_outcomes WHERE session_id = ?`)
        .run(id);
      /* 任务不能留悬空会话引用：删会话时解除关联，任务本身保留。 */
      this.db
        .prepare(`UPDATE tasks SET session_id = NULL WHERE session_id = ?`)
        .run(id);
      this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
      this.db.exec("COMMIT");
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        /* 原始错误更有价值 */
      }
      throw error;
    }
  }

  recoverInterruptedRuns(): { running: number; waiting: number } {
    const now = Date.now();
    const runningRows = this.db
      .prepare(`SELECT * FROM sessions WHERE status = 'running'`)
      .all() as SqlRow[];
    const waitingRows = this.db
      .prepare(
        `SELECT * FROM sessions WHERE status = 'waiting_approval'
           AND id NOT IN (
             SELECT session_id FROM approvals WHERE status = 'pending'
           )`,
      )
      .all() as SqlRow[];
    for (const row of [...runningRows, ...waitingRows]) {
      this.saveInterruptedCheckpoint(mapSession(row));
    }
    const running = this.db
      .prepare(`UPDATE sessions SET status = 'failed', updated_at = ? WHERE status = 'running'`)
      .run(now);
    const waiting = this.db
      .prepare(
        `UPDATE sessions SET status = 'failed', updated_at = ?
         WHERE status = 'waiting_approval'
           AND id NOT IN (
             SELECT session_id FROM approvals WHERE status = 'pending'
           )`,
      )
      .run(now);
    return {
      running: Number(running.changes),
      waiting: Number(waiting.changes),
    };
  }

  private saveInterruptedCheckpoint(session: Session): void {
    /* 本轮 run 在派发非只读工具前/后会增量写 checkpoint（含 attempted 屏障）；
       启动恢复时绝不能用一个空的 mutations 把它盖掉——那正是重放已发生写操作
       的入口。只有从未有过 checkpoint 的会话才从空账本开始。 */
    const previous = this.getLatestRunCheckpoint(session.id);
    const messages = this.listMessages(session.id);
    const goal =
      [...messages].reverse().find((message) => message.role === "user")
        ?.content ?? "";
    const toolCounts: Record<string, number> = {};
    let lastError: string | null = null;
    let steps = 0;
    for (const message of messages) {
      if (message.role === "assistant") steps += 1;
      if (message.role !== "tool") continue;
      const name = message.toolName ?? "unknown";
      toolCounts[name] = (toolCounts[name] ?? 0) + 1;
      if (message.content.includes("\"error\"")) {
        lastError = message.content.slice(0, 220);
      }
    }
    /* 崩溃前最近一次 run 的生效设置优先；老库/未记录时回退到上一条 checkpoint。
       不能这里留空：空值会让续跑落回 work/会话默认，可能比崩溃前更宽。 */
    const mode = session.lastRunMode ?? previous?.mode;
    const permissionMode =
      session.lastRunPermissionMode ?? previous?.permissionMode;
    const reasoningEffort =
      session.lastRunReasoningEffort ?? previous?.reasoningEffort;
    this.saveRunCheckpoint({
      runId: "interrupted:" + session.id,
      sessionId: session.id,
      status: "interrupted",
      goal: goal.slice(0, 500),
      ...(mode ? { mode } : {}),
      ...(permissionMode ? { permissionMode } : {}),
      ...(reasoningEffort ? { reasoningEffort } : {}),
      planSteps: this.getPlan(session.id).steps,
      /* working_states 是权威跨 run 状态：崩溃恢复也要带上快照，别让续跑丢上下文。 */
      workingState: JSON.stringify(this.getWorkingState(session.id)),
      lastError,
      toolCounts,
      mutations: previous?.mutations ?? [],
      steps,
    });
  }

  /** 记录最近一次 run 的生效设置：启动时崩溃恢复用它还原 checkpoint 的 mode/审批策略/推理档位。 */
  recordRunSettings(
    sessionId: string,
    settings: {
      mode?: Session["lastRunMode"];
      permissionMode?: Session["lastRunPermissionMode"];
      reasoningEffort?: Session["lastRunReasoningEffort"];
    },
  ): void {
    this.db
      .prepare(
        `UPDATE sessions SET last_run_mode = ?, last_run_permission_mode = ?,
         last_run_reasoning_effort = ? WHERE id = ?`,
      )
      .run(
        settings.mode ?? null,
        settings.permissionMode ?? null,
        settings.reasoningEffort ?? null,
        sessionId,
      );
  }

  addMessage(input: {
    id?: string;
    sessionId: string;
    role: MessageRole;
    content: string;
    toolCalls?: ToolCall[];
    toolCallId?: string;
    toolName?: string;
    parts?: ContentPart[];
  }): ChatMessage {
    const id = input.id ?? randomUUID();
    const createdAt = Date.now();
    /* 单条 INSERT…SELECT 内分配 seq：读 MAX 与写入由 SQLite 写锁串行化，
       不再有 SELECT 后 INSERT 的交错窗口；唯一索引兜底冲突。 */
    const row = this.db
      .prepare(
        `INSERT INTO messages
         (id, session_id, seq, role, content, tool_calls, tool_call_id, tool_name, parts, created_at)
         SELECT ?, ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, ?, ?, ?
         FROM messages WHERE session_id = ?
         RETURNING seq`,
      )
      .get(
        id,
        input.sessionId,
        input.role,
        input.content,
        input.toolCalls ? JSON.stringify(input.toolCalls) : null,
        input.toolCallId ?? null,
        input.toolName ?? null,
        input.parts ? JSON.stringify(input.parts) : null,
        createdAt,
        input.sessionId,
      ) as SqlRow;
    const message: ChatMessage = {
      id,
      sessionId: input.sessionId,
      seq: asNumber(row.seq, 1),
      role: input.role,
      content: input.content,
      createdAt,
    };
    if (input.toolCalls?.length) message.toolCalls = input.toolCalls;
    if (input.toolCallId) message.toolCallId = input.toolCallId;
    if (input.toolName) message.toolName = input.toolName;
    if (input.parts?.length) message.parts = input.parts;

    this.db
      .prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`)
      .run(message.createdAt, input.sessionId);
    return message;
  }

  listMessages(sessionId: string, limit?: number): ChatMessage[] {
    if (!limit || limit <= 0) {
      const rows = this.db
        .prepare(
          `SELECT * FROM messages WHERE session_id = ? ORDER BY seq ASC`,
        )
        .all(sessionId) as SqlRow[];
      return rows.map(mapMessage);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT * FROM messages WHERE session_id = ? ORDER BY seq DESC LIMIT ?
         ) ORDER BY seq ASC`,
      )
      .all(sessionId, limit) as SqlRow[];
    return rows.map(mapMessage);
  }

  getMessage(id: string): ChatMessage | undefined {
    const row = this.db
      .prepare(`SELECT * FROM messages WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    return row ? mapMessage(row) : undefined;
  }

  /** 会话级滚动摘要：只覆盖 <= throughSeq 的旧消息，随新消息增量更新。 */
  getContextSummary(sessionId: string): ContextSummary | undefined {
    const row = this.db
      .prepare(`SELECT * FROM context_summaries WHERE session_id = ?`)
      .get(sessionId) as SqlRow | undefined;
    if (!row) return undefined;
    return {
      sessionId: asString(row.session_id),
      summary: asString(row.summary),
      throughMessageId: asString(row.through_message_id),
      throughSeq: asNumber(row.through_seq),
      updatedAt: asNumber(row.updated_at),
    };
  }

  saveContextSummary(input: {
    sessionId: string;
    summary: string;
    throughMessageId: string;
    throughSeq: number;
  }): ContextSummary {
    const updatedAt = Date.now();
    this.db
      .prepare(
        `INSERT INTO context_summaries
           (session_id, summary, through_message_id, through_seq, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           summary = excluded.summary,
           through_message_id = excluded.through_message_id,
           through_seq = excluded.through_seq,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.sessionId,
        input.summary,
        input.throughMessageId,
        input.throughSeq,
        updatedAt,
      );
    return {
      sessionId: input.sessionId,
      summary: input.summary,
      throughMessageId: input.throughMessageId,
      throughSeq: input.throughSeq,
      updatedAt,
    };
  }

  addEvent(
    sessionId: string,
    runId: string | undefined,
    type: EventType,
    payload: Record<string, unknown>,
  ): AgentEvent {
    const now = Date.now();
    const result = this.db
      .prepare(
        `INSERT INTO events (session_id, run_id, type, payload, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(sessionId, runId ?? null, type, JSON.stringify(payload), now);
    return {
      seq: Number(result.lastInsertRowid),
      sessionId,
      ...(runId ? { runId } : {}),
      type,
      payload,
      createdAt: now,
    };
  }

  listEvents(sessionId: string, after = 0, limit = 2000): AgentEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM events
         WHERE session_id = ? AND seq > ?
         ORDER BY seq ASC LIMIT ?`,
      )
      .all(sessionId, after, limit) as SqlRow[];
    return rows.map(mapEvent);
  }

  lastEventSeq(sessionId: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE session_id = ?`,
      )
      .get(sessionId) as SqlRow;
    return asNumber(row.seq);
  }

  savePlan(sessionId: string, steps: PlanStep[]): Plan {
    const updatedAt = Date.now();
    this.db
      .prepare(
        `INSERT INTO plans (session_id, steps, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           steps = excluded.steps,
           updated_at = excluded.updated_at`,
      )
      .run(sessionId, JSON.stringify(steps), updatedAt);
    return { sessionId, steps, updatedAt };
  }

  getPlan(sessionId: string): Plan {
    const row = this.db
      .prepare(`SELECT * FROM plans WHERE session_id = ?`)
      .get(sessionId) as SqlRow | undefined;
    return mapPlan(sessionId, row);
  }

  getWorkingState(sessionId: string): WorkingState {
    const row = this.db
      .prepare(`SELECT * FROM working_states WHERE session_id = ?`)
      .get(sessionId) as SqlRow | undefined;
    return mapWorkingState(sessionId, row);
  }

  /**
   * 合并一次工作状态更新：数组只追加并去重，next_steps 整表替换。
   * 上限刻意很小——这是给模型看的「当前事实」，不是日志。
   */
  updateWorkingState(
    sessionId: string,
    patch: WorkingStatePatch,
  ): WorkingState {
    const current = this.getWorkingState(sessionId);
    const now = Date.now();
    const decisions = uniqueStrings(
      [...current.decisions, ...(patch.addDecisions ?? [])],
      8,
    );
    const commands = uniqueStrings(
      [...current.commands, ...(patch.addCommands ?? [])],
      8,
    );
    const deadEnds = uniqueStrings(
      [...current.deadEnds, ...(patch.addDeadEnds ?? [])],
      6,
    );
    const nextSteps =
      patch.setNextSteps !== undefined
        ? uniqueStrings(patch.setNextSteps, 6)
        : current.nextSteps;
    const files = mergeWorkingFiles(
      current.files,
      (patch.addFiles ?? []).map((file) => ({
        path: file,
        tool: "state_update",
        updatedAt: now,
      })),
      12,
    );
    const goal =
      typeof patch.goal === "string" && patch.goal.trim()
        ? patch.goal.replace(/\s+/g, " ").trim().slice(0, 300)
        : current.goal;
    this.db
      .prepare(
        `INSERT INTO working_states
         (session_id, goal, decisions, files, commands, dead_ends, next_steps, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           goal = excluded.goal,
           decisions = excluded.decisions,
           files = excluded.files,
           commands = excluded.commands,
           dead_ends = excluded.dead_ends,
           next_steps = excluded.next_steps,
           updated_at = excluded.updated_at`,
      )
      .run(
        sessionId,
        goal,
        JSON.stringify(decisions),
        JSON.stringify(files),
        JSON.stringify(commands),
        JSON.stringify(deadEnds),
        JSON.stringify(nextSteps),
        now,
      );
    return {
      sessionId,
      goal,
      decisions,
      files,
      commands,
      deadEnds,
      nextSteps,
      updatedAt: now,
    };
  }

  /** 写工具成功后自动登记文件，不依赖模型记得调用 state_update。 */
  appendWorkingFile(
    sessionId: string,
    filePath: string,
    tool: string,
  ): WorkingState {
    const current = this.getWorkingState(sessionId);
    const files = mergeWorkingFiles(
      current.files,
      [{ path: filePath, tool, updatedAt: Date.now() }],
      12,
    );
    return this.updateWorkingStateFrom(sessionId, { ...current, files });
  }

  private updateWorkingStateFrom(
    sessionId: string,
    state: WorkingState,
  ): WorkingState {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO working_states
         (session_id, goal, decisions, files, commands, dead_ends, next_steps, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           goal = excluded.goal,
           decisions = excluded.decisions,
           files = excluded.files,
           commands = excluded.commands,
           dead_ends = excluded.dead_ends,
           next_steps = excluded.next_steps,
           updated_at = excluded.updated_at`,
      )
      .run(
        sessionId,
        state.goal,
        JSON.stringify(state.decisions),
        JSON.stringify(state.files),
        JSON.stringify(state.commands),
        JSON.stringify(state.deadEnds),
        JSON.stringify(state.nextSteps),
        now,
      );
    return { ...state, sessionId, updatedAt: now };
  }

  addMemory(input: {
    scope: string;
    text: string;
  }): Memory {
    const id =
      "mem-" + randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO memories (id, scope, text, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, input.scope, input.text, now, now);
    return { id, scope: input.scope, text: input.text, createdAt: now, updatedAt: now };
  }

  listMemories(scope: string): Memory[] {
    const rows = this.db
      .prepare(`SELECT * FROM memories WHERE scope = ? ORDER BY updated_at DESC`)
      .all(scope) as SqlRow[];
    return rows.map(mapMemory);
  }

  /** 跨作用域列出记忆（管理面板用）：按最近更新时间倒序，带上 scopes 供界面区分归属。 */
  listAllMemories(limit: number): Memory[] {
    const rows = this.db
      .prepare(`SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?`)
      .all(limit) as SqlRow[];
    return rows.map(mapMemory);
  }

  searchMemories(scopes: string[], query: string): MemoryHit[] {
    const placeholders = scopes.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT * FROM memories WHERE scope IN (${placeholders}) ORDER BY updated_at DESC`,
      )
      .all(...scopes) as SqlRow[];
    const terms = tokenize(query);
    return rows
      .map((row) => {
        const memory = mapMemory(row);
        return { ...memory, score: overlapScore(terms, memory.text) };
      })
      .filter((hit) => hit.score > 0)
      .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
  }

  /** 按 id 读单条记忆：供 forget 审批载荷预览正文；未命中返回 undefined。 */
  getMemory(id: string): Memory | undefined {
    const row = this.db
      .prepare(`SELECT * FROM memories WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    return row ? mapMemory(row) : undefined;
  }

  deleteMemory(id: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM memories WHERE id = ?`)
      .run(id);
    return result.changes > 0;
  }

  deleteMemoriesForScope(scope: string): number {
    const result = this.db
      .prepare(`DELETE FROM memories WHERE scope = ?`)
      .run(scope);
    return Number(result.changes);
  }

  recentMemories(scopes: string[], limit: number): Memory[] {
    const placeholders = scopes.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT * FROM memories WHERE scope IN (${placeholders}) ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(...scopes, limit) as SqlRow[];
    return rows.map(mapMemory);
  }

  addNote(input: {
    title: string;
    content: string;
    tags?: string[];
    category?: string;
  }): Note {
    const id = "note-" + randomUUID();
    const now = Date.now();
    const embedding = JSON.stringify(
      ngramVector(input.title + " " + input.content),
    );
    this.db
      .prepare(
        `INSERT INTO notes (id, title, content, tags, category, embedding, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.title,
        input.content,
        JSON.stringify(input.tags ?? []),
        input.category ?? null,
        Buffer.from(embedding, "utf8"),
        now,
        now,
      );
    this.db
      .prepare(
        `INSERT INTO notes_fts(note_id, title, content) VALUES (?, ?, ?)`,
      )
      .run(id, input.title, input.content);
    return {
      id,
      title: input.title,
      content: input.content,
      tags: input.tags ?? [],
      category: input.category,
      createdAt: now,
      updatedAt: now,
    };
  }

  addSkill(input: {
    name: string;
    description: string;
    prompt: string;
    tools?: string[];
    triggers?: string[];
  }): Skill {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO skills (name, description, prompt, tools, triggers, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           description = excluded.description,
           prompt = excluded.prompt,
           tools = excluded.tools,
           triggers = excluded.triggers,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.name,
        input.description,
        input.prompt,
        JSON.stringify(input.tools ?? []),
        JSON.stringify(input.triggers ?? []),
        now,
        now,
      );
    return {
      name: input.name,
      description: input.description,
      prompt: input.prompt,
      tools: input.tools ?? [],
      triggers: input.triggers ?? [],
      createdAt: now,
      updatedAt: now,
    };
  }

  searchNotes(query: string, limit: number): NoteHit[] {
    const ftsRows = this.db
      .prepare(
        `SELECT n.*, bm25(notes_fts) AS rank
         FROM notes_fts fts JOIN notes n ON n.id = fts.note_id
         WHERE notes_fts MATCH ?
         ORDER BY rank LIMIT ?`,
      )
      .all(query, limit) as SqlRow[];
    const ftsHits = ftsRows.map((row) => mapNoteHit(row, Number(row.rank)));
    if (ftsHits.length > 0) return ftsHits;
    /* FTS 无命中（换了说法）→ 字二元组向量余弦兜底。 */
    const queryVec = ngramVector(query);
    const all = this.db
      .prepare(`SELECT * FROM notes`)
      .all() as SqlRow[];
    return all
      .map((row) => {
        const note = mapNote(row);
        const vec = parseJson<Record<string, number>>(
          row.embedding ? Buffer.from(row.embedding as Buffer).toString("utf8") : "{}",
          {},
        );
        return { ...note, score: cosineScore(queryVec, vec) };
      })
      .filter((hit) => hit.score > 0)
      .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  listNotes(limit: number): Note[] {
    const rows = this.db
      .prepare(`SELECT * FROM notes ORDER BY updated_at DESC LIMIT ?`)
      .all(limit) as SqlRow[];
    return rows.map(mapNote);
  }

  deleteNote(id: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM notes WHERE id = ?`)
      .run(id);
    if (result.changes > 0) {
      this.db.prepare(`DELETE FROM notes_fts WHERE note_id = ?`).run(id);
      return true;
    }
    return false;
  }

  listSkills(): Skill[] {
    const rows = this.db
      .prepare(`SELECT * FROM skills ORDER BY updated_at DESC`)
      .all() as SqlRow[];
    return rows.map(mapSkill);
  }

  /** 按触发词与文本的重叠度排序（相关度），返回命中技能。 */
  relevantSkills(text: string, limit: number): Skill[] {
    const rows = this.db
      .prepare(`SELECT * FROM skills`)
      .all() as SqlRow[];
    const terms = tokenize(text);
    return rows
      .map((row) => {
        const skill = mapSkill(row);
        const haystack =
          skill.name +
          " " +
          skill.description +
          " " +
          skill.triggers.join(" ");
        return { skill, score: overlapScore(terms, haystack) };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((item) => item.skill);
  }

  /**
   * 写入/刷新一条技能草稿（草稿提议用）。
   *
   * 已被人工 approve / reject 的草稿保留原状、不被生成器覆盖
   * （人审结论是终态）；仅 pending 草稿会被重新生成的内容刷新。
   */
  addSkillDraft(input: {
    name: string;
    description: string;
    prompt: string;
    tools?: string[];
    triggers?: string[];
    sourceFailures?: SkillDraft["sourceFailures"];
  }): SkillDraft {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO skill_drafts
           (name, description, prompt, tools, triggers, status, source_failures, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           description = excluded.description,
           prompt = excluded.prompt,
           tools = excluded.tools,
           triggers = excluded.triggers,
           source_failures = excluded.source_failures,
           updated_at = excluded.updated_at
         WHERE skill_drafts.status = 'pending'`,
      )
      .run(
        input.name,
        input.description,
        input.prompt,
        JSON.stringify(input.tools ?? []),
        JSON.stringify(input.triggers ?? []),
        JSON.stringify(input.sourceFailures ?? []),
        now,
        now,
      );
    const row = this.db
      .prepare(`SELECT * FROM skill_drafts WHERE name = ?`)
      .get(input.name) as SqlRow | undefined;
    return mapSkillDraft(row as SqlRow);
  }

  listSkillDrafts(status?: SkillDraft["status"]): SkillDraft[] {
    const rows = (status
      ? this.db
          .prepare(
            `SELECT * FROM skill_drafts WHERE status = ? ORDER BY updated_at DESC`,
          )
          .all(status)
      : this.db
          .prepare(`SELECT * FROM skill_drafts ORDER BY updated_at DESC`)
          .all()) as SqlRow[];
    return rows.map(mapSkillDraft);
  }

  getSkillDraft(name: string): SkillDraft | null {
    const row = this.db
      .prepare(`SELECT * FROM skill_drafts WHERE name = ?`)
      .get(name) as SqlRow | undefined;
    return row ? mapSkillDraft(row) : null;
  }

  /**
   * 批准草稿：写入 `skills` 表（此后注入系统提示），并把草稿标记为
   * approved。事务保证「技能生效」与「草稿状态」一致。
   */
  approveSkillDraft(name: string): { skill: Skill; draft: SkillDraft } {
    const draft = this.getSkillDraft(name);
    if (!draft) {
      throw new Error("skill draft not found: " + name);
    }
    if (draft.status !== "pending") {
      throw new Error("skill draft already resolved: " + name);
    }
    this.db.exec("BEGIN");
    try {
      const skill = this.addSkill({
        name: draft.name,
        description: draft.description,
        prompt: draft.prompt,
        tools: draft.tools,
        triggers: draft.triggers,
      });
      this.db
        .prepare(
          `UPDATE skill_drafts SET status = 'approved', updated_at = ? WHERE name = ?`,
        )
        .run(Date.now(), name);
      this.db.exec("COMMIT");
      return { skill, draft: this.getSkillDraft(name) as SkillDraft };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  rejectSkillDraft(name: string): SkillDraft {
    const draft = this.getSkillDraft(name);
    if (!draft) {
      throw new Error("skill draft not found: " + name);
    }
    if (draft.status !== "pending") {
      throw new Error("skill draft already resolved: " + name);
    }
    this.db
      .prepare(
        `UPDATE skill_drafts SET status = 'rejected', updated_at = ? WHERE name = ?`,
      )
      .run(Date.now(), name);
    return this.getSkillDraft(name) as SkillDraft;
  }

  deleteSkillDraft(name: string): boolean {
    const result = this.db.prepare(`DELETE FROM skill_drafts WHERE name = ?`).run(name);
    return result.changes > 0;
  }

  saveRunCheckpoint(input: {
    runId: string;
    sessionId: string;
    status: RunCheckpoint["status"];
    goal: string;
    mode?: RunCheckpoint["mode"];
    permissionMode?: RunCheckpoint["permissionMode"];
    reasoningEffort?: RunCheckpoint["reasoningEffort"];
    planSteps: PlanStep[];
    workingState?: string | null;
    lastError?: string | null;
    toolCounts: Record<string, number>;
    mutations: unknown[];
    steps: number;
  }): RunCheckpoint {
    const now = Date.now();
    const existing = this.getRunCheckpoint(input.runId);
    const createdAt = existing?.createdAt ?? now;
    this.db
      .prepare(
        `INSERT INTO run_checkpoints
         (run_id, session_id, status, goal, mode, permission_mode, reasoning_effort, plan_steps, working_state, last_error, tool_counts, mutations, steps, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_id) DO UPDATE SET
           status = excluded.status,
           goal = excluded.goal,
           mode = excluded.mode,
           permission_mode = excluded.permission_mode,
           reasoning_effort = excluded.reasoning_effort,
           plan_steps = excluded.plan_steps,
           working_state = excluded.working_state,
           last_error = excluded.last_error,
           tool_counts = excluded.tool_counts,
           mutations = excluded.mutations,
           steps = excluded.steps,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.runId,
        input.sessionId,
        input.status,
        input.goal,
        input.mode ?? null,
        input.permissionMode ?? null,
        input.reasoningEffort ?? null,
        JSON.stringify(input.planSteps),
        input.workingState ?? null,
        input.lastError ?? null,
        JSON.stringify(input.toolCounts),
        JSON.stringify(input.mutations),
        input.steps,
        createdAt,
        now,
      );
    // 每个会话只留最近 5 条 checkpoint：失败重试不会把表撑成无界增长。
    this.db
      .prepare(
        `DELETE FROM run_checkpoints
         WHERE session_id = ? AND run_id NOT IN (
           SELECT run_id FROM run_checkpoints
           WHERE session_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 5
         )`,
      )
      .run(input.sessionId, input.sessionId);
    return {
      runId: input.runId,
      sessionId: input.sessionId,
      status: input.status,
      goal: input.goal,
      ...(input.mode ? { mode: input.mode } : {}),
      ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
      planSteps: input.planSteps,
      workingState: input.workingState ?? null,
      lastError: input.lastError ?? null,
      toolCounts: input.toolCounts,
      mutations: input.mutations,
      steps: input.steps,
      createdAt,
      updatedAt: now,
    };
  }

  getRunCheckpoint(runId: string): RunCheckpoint | undefined {
    const row = this.db
      .prepare(`SELECT * FROM run_checkpoints WHERE run_id = ?`)
      .get(runId) as SqlRow | undefined;
    return row ? mapRunCheckpoint(row) : undefined;
  }

  getLatestRunCheckpoint(sessionId: string): RunCheckpoint | null {
    const row = this.db
      .prepare(
        `SELECT * FROM run_checkpoints
         WHERE session_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1`,
      )
      .get(sessionId) as SqlRow | undefined;
    return row ? mapRunCheckpoint(row) : null;
  }

  deleteRunCheckpoint(runId: string): void {
    this.db.prepare(`DELETE FROM run_checkpoints WHERE run_id = ?`).run(runId);
  }

  deleteRunCheckpoints(sessionId: string): void {
    this.db
      .prepare(`DELETE FROM run_checkpoints WHERE session_id = ?`)
      .run(sessionId);
  }

  listProjects(): Project[] {
    const rows = this.db
      .prepare(`SELECT * FROM projects ORDER BY created_at ASC`)
      .all() as SqlRow[];
    return rows.map(mapProject);
  }

  getProject(id: string): Project | undefined {
    const row = this.db
      .prepare(`SELECT * FROM projects WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    return row ? mapProject(row) : undefined;
  }

  createProject(input: {
    name: string;
    workspaceRoot?: string;
  }): { project: Project; workspace: Workspace } {
    const now = Date.now();
    const project: Project = {
      id: randomUUID(),
      name: input.name.trim() || "未命名项目",
      createdAt: now,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO projects (id, name, created_at, updated_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(project.id, project.name, project.createdAt, project.updatedAt);
    const workspace = this.createWorkspace({
      projectId: project.id,
      name: "默认工作区",
      root: input.workspaceRoot ?? this.defaultWorkspaceRoot,
      isDefault: true,
    });
    return { project, workspace };
  }

  listWorkspaces(projectId: string): Workspace[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM workspaces WHERE project_id = ?
         ORDER BY is_default DESC, created_at ASC`,
      )
      .all(projectId) as SqlRow[];
    return rows.map(mapWorkspace);
  }

  getWorkspace(id: string): Workspace | undefined {
    const row = this.db
      .prepare(`SELECT * FROM workspaces WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    return row ? mapWorkspace(row) : undefined;
  }

  getWorkspaceByRoot(root: string): Workspace | undefined {
    const row = this.db
      .prepare(`SELECT * FROM workspaces WHERE root = ? LIMIT 1`)
      .get(path.resolve(root)) as SqlRow | undefined;
    return row ? mapWorkspace(row) : undefined;
  }

  deleteWorkspace(id: string): boolean {
    const existing = this.getWorkspace(id);
    if (!existing) return false;
    this.db.prepare(`DELETE FROM workspaces WHERE id = ?`).run(id);
    return true;
  }

  updateWorkspaceSource(
    id: string,
    source: WorkspaceSource,
  ): Workspace | undefined {
    this.db
      .prepare(
        `UPDATE workspaces SET source_json = ?, updated_at = ? WHERE id = ?`,
      )
      .run(JSON.stringify(source), Date.now(), id);
    return this.getWorkspace(id);
  }

  createWorkspace(input: {
    projectId: string;
    name: string;
    root: string;
    isDefault?: boolean;
    source?: WorkspaceSource;
  }): Workspace {
    const project = this.getProject(input.projectId);
    if (!project) throw new Error("project not found");
    const existing = this.listWorkspaces(input.projectId);
    const shouldDefault = input.isDefault === true || existing.length === 0;
    const now = Date.now();
    if (shouldDefault) {
      this.db
        .prepare(
          `UPDATE workspaces SET is_default = 0, updated_at = ? WHERE project_id = ?`,
        )
        .run(now, input.projectId);
    }
    const workspace: Workspace = {
      id: randomUUID(),
      projectId: input.projectId,
      name: input.name.trim() || "未命名工作区",
      root: path.resolve(input.root),
      isDefault: shouldDefault,
      ...(input.source ? { source: input.source } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO workspaces
         (id, project_id, name, root, is_default, source_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        workspace.id,
        workspace.projectId,
        workspace.name,
        workspace.root,
        workspace.isDefault ? 1 : 0,
        workspace.source ? JSON.stringify(workspace.source) : null,
        workspace.createdAt,
        workspace.updatedAt,
      );
    return workspace;
  }

  listTasks(projectId?: string, workspaceId?: string): Task[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM tasks
         WHERE (? IS NULL OR project_id = ?)
           AND (? IS NULL OR workspace_id = ?)
         ORDER BY created_at DESC`,
      )
      .all(
        projectId ?? null,
        projectId ?? null,
        workspaceId ?? null,
        workspaceId ?? null,
      ) as SqlRow[];
    return rows.map(mapTask);
  }

  createTask(input: {
    projectId: string;
    workspaceId: string;
    title: string;
    scheduleAt?: number | null;
    sessionId?: string | null;
  }): Task {
    const now = Date.now();
    const task: Task = {
      id: randomUUID(),
      projectId: input.projectId,
      workspaceId: input.workspaceId,
      title: input.title.trim() || "未命名任务",
      status: "todo",
      scheduleAt: input.scheduleAt ?? null,
      sessionId: input.sessionId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO tasks
         (id, project_id, workspace_id, title, status, schedule_at, session_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        task.id,
        task.projectId,
        task.workspaceId,
        task.title,
        task.status,
        task.scheduleAt,
        task.sessionId ?? null,
        task.createdAt,
        task.updatedAt,
      );
    return task;
  }

  getTask(id: string): Task | undefined {
    const row = this.db
      .prepare(`SELECT * FROM tasks WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    return row ? mapTask(row) : undefined;
  }

  updateTask(
    id: string,
    patch: Partial<Pick<Task, "title" | "status" | "scheduleAt" | "sessionId">>,
  ): Task | undefined {
    const current = this.getTask(id);
    if (!current) return undefined;
    const next: Task = {
      ...current,
      ...patch,
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `UPDATE tasks SET title = ?, status = ?, schedule_at = ?, session_id = ?,
         updated_at = ? WHERE id = ?`,
      )
      .run(
        next.title,
        next.status,
        next.scheduleAt,
        next.sessionId ?? null,
        next.updatedAt,
        id,
      );
    return next;
  }

  deleteTask(id: string): void {
    this.db.prepare(`DELETE FROM tasks WHERE id = ?`).run(id);
  }

  listSchedules(sessionId?: string): Schedule[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM schedules
         WHERE (? IS NULL OR session_id = ?)
         ORDER BY created_at DESC`,
      )
      .all(sessionId ?? null, sessionId ?? null) as SqlRow[];
    return rows.map(mapSchedule);
  }

  createSchedule(input: {
    sessionId: string;
    cron: string;
    enabled?: boolean;
    goal: string;
  }): Schedule {
    const now = Date.now();
    const schedule: Schedule = {
      id: randomUUID(),
      sessionId: input.sessionId,
      cron: input.cron,
      enabled: input.enabled ?? true,
      goal: input.goal,
      lastFiredAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO schedules
         (id, session_id, cron, enabled, goal, last_fired_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        schedule.id,
        schedule.sessionId,
        schedule.cron,
        schedule.enabled ? 1 : 0,
        schedule.goal,
        schedule.lastFiredAt,
        schedule.createdAt,
        schedule.updatedAt,
      );
    return schedule;
  }

  getSchedule(id: string): Schedule | undefined {
    const row = this.db
      .prepare(`SELECT * FROM schedules WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    return row ? mapSchedule(row) : undefined;
  }

  updateSchedule(
    id: string,
    patch: Partial<Pick<Schedule, "cron" | "enabled" | "goal">>,
  ): Schedule | undefined {
    const current = this.getSchedule(id);
    if (!current) return undefined;
    const next: Schedule = {
      ...current,
      ...patch,
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `UPDATE schedules SET cron = ?, enabled = ?, goal = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(next.cron, next.enabled ? 1 : 0, next.goal, next.updatedAt, id);
    return next;
  }

  deleteSchedule(id: string): void {
    this.db.prepare(`DELETE FROM schedules WHERE id = ?`).run(id);
  }

  /** 到期扫描候选：所有 enabled 计划（精确到期判断在 ScheduleRunner）。 */
  enabledSchedules(): Schedule[] {
    const rows = this.db
      .prepare(`SELECT * FROM schedules WHERE enabled = 1 ORDER BY created_at ASC`)
      .all() as SqlRow[];
    return rows.map(mapSchedule);
  }

  markScheduleFired(id: string, firedAt: number): void {
    this.db
      .prepare(`UPDATE schedules SET last_fired_at = ?, updated_at = ? WHERE id = ?`)
      .run(firedAt, firedAt, id);
  }

  listMcpServers(): McpServerRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM mcp_servers ORDER BY created_at ASC, name ASC`)
      .all() as SqlRow[];
    return rows.map(mapMcpServer);
  }

  getMcpServer(name: string): McpServerRecord | undefined {
    const row = this.db
      .prepare(`SELECT * FROM mcp_servers WHERE name = ?`)
      .get(name) as SqlRow | undefined;
    return row ? mapMcpServer(row) : undefined;
  }

  saveMcpServer(input: {
    name: string;
    transport: McpServerRecord["transport"];
    command: string | null;
    args: string[];
    url: string | null;
    token: string | null;
    timeoutMs: number | null;
    enabled: boolean;
  }): McpServerRecord {
    const now = Date.now();
    const existing = this.getMcpServer(input.name);
    this.db
      .prepare(
        `INSERT INTO mcp_servers
         (name, transport, command, args, url, token, timeout_ms, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           transport = excluded.transport,
           command = excluded.command,
           args = excluded.args,
           url = excluded.url,
           token = excluded.token,
           timeout_ms = excluded.timeout_ms,
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.name,
        input.transport,
        input.command,
        JSON.stringify(input.args),
        input.url,
        input.token,
        input.timeoutMs,
        input.enabled ? 1 : 0,
        existing?.createdAt ?? now,
        now,
      );
    return this.getMcpServer(input.name) as McpServerRecord;
  }

  deleteMcpServer(name: string): boolean {
    const result = this.db
      .prepare(`DELETE FROM mcp_servers WHERE name = ?`)
      .run(name);
    return Number(result.changes) > 0;
  }

  /** 写类工具成功时追加一条可撤销变更（DIFF-1）。 */
  recordWorkspaceChange(input: {
    sessionId: string;
    runId: string;
    toolCallId?: string;
    tool: WorkspaceChange["tool"];
    path: string;
    fromPath?: string;
    beforeText: string | null;
    afterText: string | null;
    existedBefore: boolean;
    trashedTo?: string | null;
    workspaceRoot: string;
    gitDir?: string | null;
  }): WorkspaceChange {
    const now = Date.now();
    const change: WorkspaceChange = {
      id: "chg-" + randomUUID(),
      sessionId: input.sessionId,
      runId: input.runId,
      ...(input.toolCallId ? { toolCallId: input.toolCallId } : {}),
      tool: input.tool,
      path: input.path,
      ...(input.fromPath ? { fromPath: input.fromPath } : {}),
      beforeText: input.beforeText,
      afterText: input.afterText,
      existedBefore: input.existedBefore,
      trashedTo: input.trashedTo ?? null,
      workspaceRoot: input.workspaceRoot,
      gitDir: input.gitDir ?? null,
      createdAt: now,
      revertedAt: null,
    };
    this.db
      .prepare(
        `INSERT INTO workspace_changes
         (id, session_id, run_id, tool_call_id, tool, path, from_path,
          before_text, after_text, existed_before, trashed_to, workspace_root,
          git_dir, created_at, reverted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        change.id,
        change.sessionId,
        change.runId,
        change.toolCallId ?? null,
        change.tool,
        change.path,
        change.fromPath ?? null,
        change.beforeText,
        change.afterText,
        change.existedBefore ? 1 : 0,
        change.trashedTo,
        change.workspaceRoot,
        change.gitDir,
        change.createdAt,
        change.revertedAt,
      );
    return change;
  }

  /** 某会话的变更账本，最新在前。 */
  listWorkspaceChanges(sessionId: string, limit = 100): WorkspaceChange[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM workspace_changes
         WHERE session_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(sessionId, Math.max(1, Math.min(500, Math.floor(limit)))) as SqlRow[];
    return rows.map(mapWorkspaceChange);
  }

  getWorkspaceChange(id: string): WorkspaceChange | undefined {
    const row = this.db
      .prepare(`SELECT * FROM workspace_changes WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    return row ? mapWorkspaceChange(row) : undefined;
  }

  /** 标记已撤销；返回更新后的行（不存在或已撤销返回 undefined）。 */
  markWorkspaceChangeReverted(
    id: string,
    revertedAt = Date.now(),
  ): WorkspaceChange | undefined {
    const result = this.db
      .prepare(
        `UPDATE workspace_changes SET reverted_at = ?
         WHERE id = ? AND reverted_at IS NULL`,
      )
      .run(revertedAt, id);
    if (Number(result.changes) === 0) return undefined;
    return this.getWorkspaceChange(id);
  }

  createApproval(input: {
    sessionId: string;
    runId: string;
    messageId: string;
    toolCallId: string;
    toolName: string;
    args: unknown;
    argsHash: string;
    permissionMode?: PermissionMode;
    mode?: "code" | "work" | "design";
  }): Approval {
    const existing = this.getApprovalByToolCall(
      input.sessionId,
      input.runId,
      input.messageId,
      input.toolCallId,
    );
    if (existing) return existing;
    const approval: Approval = {
      id: randomUUID(),
      sessionId: input.sessionId,
      runId: input.runId,
      messageId: input.messageId,
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      args: input.args,
      argsHash: input.argsHash,
      status: "pending",
      createdAt: Date.now(),
      ...(input.permissionMode !== undefined
        ? { permissionMode: input.permissionMode }
        : {}),
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
    };
    this.db
      .prepare(
        `INSERT INTO approvals
         (id, session_id, run_id, message_id, tool_call_id, tool_name, args, args_hash, permission_mode, mode, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        approval.id,
        approval.sessionId,
        approval.runId,
        approval.messageId ?? null,
        approval.toolCallId,
        approval.toolName,
        JSON.stringify(approval.args),
        approval.argsHash ?? null,
        approval.permissionMode ?? null,
        approval.mode ?? null,
        approval.status,
        approval.createdAt,
      );
    return approval;
  }

  getApproval(id: string): Approval | undefined {
    const row = this.db
      .prepare(`SELECT * FROM approvals WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    return row ? mapApproval(row) : undefined;
  }

  getApprovalByToolCall(
    sessionId: string,
    runId: string,
    messageId: string,
    toolCallId: string,
  ): Approval | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM approvals
         WHERE session_id = ? AND run_id = ? AND message_id = ? AND tool_call_id = ?`,
      )
      .get(sessionId, runId, messageId, toolCallId) as SqlRow | undefined;
    return row ? mapApproval(row) : undefined;
  }

  consumeApproval(id: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE approvals SET consumed_at = ?
         WHERE id = ? AND status = 'approved' AND consumed_at IS NULL`,
      )
      .run(Date.now(), id);
    return Number(result.changes) === 1;
  }

  listApprovals(sessionId: string): Approval[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM approvals WHERE session_id = ? ORDER BY created_at ASC`,
      )
      .all(sessionId) as SqlRow[];
    return rows.map(mapApproval);
  }

  resolveApproval(
    id: string,
    status: "approved" | "rejected",
    reason?: string,
  ): Approval | undefined {
    const current = this.getApproval(id);
    if (!current) return undefined;
    const resolvedAt = Date.now();
    const result = this.db
      .prepare(
        `UPDATE approvals SET status = ?, reason = ?, resolved_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(status, reason ?? null, resolvedAt, id);
    /* 并发/重复决议：只有仍为 pending 的那一次更新成功。 */
    if (result.changes !== 1) return undefined;
    return {
      ...current,
      status,
      resolvedAt,
      ...(reason ? { reason } : {}),
    };
  }

  getSessionDetail(sessionId: string): SessionDetail | undefined {
    const session = this.getSession(sessionId);
    if (!session) return undefined;
    return {
      session,
      messages: this.listMessages(sessionId),
      plan: this.getPlan(sessionId),
      approvals: this.listApprovals(sessionId),
      lastSeq: this.lastEventSeq(sessionId),
      activeRunId: null,
      /* 活动 run 只活在内核内存里；这里是占位值，API 层负责注入真实值。 */
      activeRunPermissionMode: null,
    };
  }

  /**
   * 记录单次模型调用回报的真实 usage。
   * message_id 是幂等键：recovery 重放 / 重复 emit 同一条 assistant 消息时，
   * INSERT OR IGNORE 保证只计一次。写失败吞掉，绝不影响模型调用主链路。
   */
  recordUsage(input: {
    messageId: string;
    sessionId: string;
    runId: string;
    model: string;
    inputTokens?: number;
    outputTokens?: number;
  }): void {
    try {
      const inputTokens = input.inputTokens ?? 0;
      const outputTokens = input.outputTokens ?? 0;
      this.db
        .prepare(
          `INSERT OR IGNORE INTO usage_records
           (message_id, session_id, run_id, model, input_tokens, output_tokens, total_tokens, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.messageId,
          input.sessionId,
          input.runId,
          input.model,
          inputTokens,
          outputTokens,
          inputTokens + outputTokens,
          Date.now(),
        );
    } catch (error) {
      // 用量落库失败不影响模型调用本身；宁可缺一条统计，也不中断主链路。
      // messageId 是内部随机 UUID，不含用户隐私或凭据。
      console.warn("[prism-agent] recordUsage failed", {
        messageId: input.messageId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * 导出用户数据快照（备份用）：不含任何密钥/令牌/宿主凭据与审批密文。
   * 大表有界：messages / memories / notes 超过上限时截断并在 truncated 标记。
   */
  exportBackup(): {
    schemaVersion: 1;
    exportedAt: number;
    projects: Project[];
    workspaces: Workspace[];
    sessions: Session[];
    messages: ChatMessage[];
    tasks: Task[];
    memories: Memory[];
    notes: Note[];
    schedules: Schedule[];
    skills: Skill[];
    workingStates: WorkingState[];
    usage: ReturnType<AgentStore["getUsageAggregate"]>;
    truncated: { messages: boolean; memories: boolean; notes: boolean };
  } {
    const LIMITS = { messages: 20_000, memories: 5_000, notes: 5_000 };
    const projects = this.listProjects();
    const workspaces = projects.flatMap((project) =>
      this.listWorkspaces(project.id),
    );
    const sessions = this.listSessions();
    const messages: ChatMessage[] = [];
    let truncatedMessages = false;
    for (const session of sessions) {
      for (const message of this.listMessages(session.id)) {
        if (messages.length >= LIMITS.messages) {
          truncatedMessages = true;
          break;
        }
        messages.push(message);
      }
      if (truncatedMessages) break;
    }
    const memoryRows = this.listAllMemories(LIMITS.memories + 1);
    const truncatedMemories = memoryRows.length > LIMITS.memories;
    const noteRows = this.listNotes(LIMITS.notes + 1);
    const truncatedNotes = noteRows.length > LIMITS.notes;
    return {
      schemaVersion: 1,
      exportedAt: Date.now(),
      projects,
      workspaces,
      sessions,
      messages,
      tasks: this.listTasks(),
      memories: memoryRows.slice(0, LIMITS.memories),
      notes: noteRows.slice(0, LIMITS.notes),
      schedules: this.listSchedules(),
      skills: this.listSkills(),
      workingStates: sessions.map((session) =>
        this.getWorkingState(session.id),
      ),
      usage: this.getUsageAggregate(),
      truncated: {
        messages: truncatedMessages,
        memories: truncatedMemories,
        notes: truncatedNotes,
      },
    };
  }

  /**
   * 跨会话聚合：成功回报 usage 的模型调用次数 + token 总和。
   * 空表返回全 0（路由再用 modelCalls 决定 hasUsage）。
   */
  getUsageAggregate(): {
    modelCalls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS model_calls,
                COALESCE(SUM(input_tokens), 0)  AS input_tokens,
                COALESCE(SUM(output_tokens), 0) AS output_tokens,
                COALESCE(SUM(total_tokens), 0)  AS total_tokens
         FROM usage_records`,
      )
      .get() as SqlRow;
    return {
      modelCalls: asNumber(row.model_calls),
      inputTokens: asNumber(row.input_tokens),
      outputTokens: asNumber(row.output_tokens),
      totalTokens: asNumber(row.total_tokens),
    };
  }

  /**
   * 记录单次工具调用结果（自进化第一环：成功率统计）。
   * tool_call_id 是幂等键：recovery 重放 / 重复记账同一次工具调用时，
   * INSERT OR IGNORE 保证只计一次。写失败吞掉，绝不影响工具执行主链路。
   */
  recordToolOutcome(input: {
    toolCallId: string;
    sessionId: string;
    runId: string;
    toolName: string;
    outcome: "ok" | "error";
    errorCode?: string | null;
    errorKind?: string | null;
  }): void {
    try {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO tool_call_outcomes
           (tool_call_id, session_id, run_id, tool_name, outcome, error_code, error_kind, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.toolCallId,
          input.sessionId,
          input.runId,
          input.toolName,
          input.outcome,
          input.errorCode ?? null,
          input.errorKind ?? null,
          Date.now(),
        );
    } catch (error) {
      // 结果落库失败不影响工具调用本身；宁可缺一条统计，也不中断主链路。
      // toolCallId 是内部调用 id，不含用户隐私或凭据。
      console.warn("[prism-agent] recordToolOutcome failed", {
        toolCallId: input.toolCallId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** 按 tool_call_id 读回一条工具调用结果（步骤证据校验用）；不存在返回 undefined。 */
  getToolCallOutcome(toolCallId: string): ToolCallOutcome | undefined {
    const row = this.db
      .prepare(`SELECT * FROM tool_call_outcomes WHERE tool_call_id = ?`)
      .get(toolCallId) as SqlRow | undefined;
    if (!row) return undefined;
    const outcome = asString(row.outcome) === "ok" ? "ok" : "error";
    return {
      toolCallId: asString(row.tool_call_id),
      sessionId: asString(row.session_id),
      runId: asString(row.run_id),
      toolName: asString(row.tool_name),
      outcome,
      errorCode:
        typeof row.error_code === "string" ? row.error_code : null,
      createdAt: asNumber(row.created_at),
    };
  }

  /**
   * 跨会话聚合：每工具调用总数 / 成功 / 失败 / 成功率 + 失败码分布。
   * sessionId / toolName 可选过滤；空表返回空数组。
   */
  toolStats(sessionId?: string, toolName?: string): ToolStat[] {
    const where: string[] = [];
    const params: string[] = [];
    if (sessionId !== undefined) {
      where.push("session_id = ?");
      params.push(sessionId);
    }
    if (toolName !== undefined) {
      where.push("tool_name = ?");
      params.push(toolName);
    }
    const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const failureFilter = where.length
      ? `WHERE ${where.join(" AND ")} AND outcome = 'error' AND error_code IS NOT NULL`
      : "WHERE outcome = 'error' AND error_code IS NOT NULL";

    const totals = this.db
      .prepare(
        `SELECT tool_name,
                COUNT(*) AS total,
                SUM(CASE WHEN outcome = 'ok' THEN 1 ELSE 0 END) AS ok,
                SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END) AS error
         FROM tool_call_outcomes ${filter}
         GROUP BY tool_name
         ORDER BY tool_name ASC`,
      )
      .all(...params) as SqlRow[];

    const failures = this.db
      .prepare(
        `SELECT tool_name, error_code, COUNT(*) AS cnt
         FROM tool_call_outcomes ${failureFilter}
         GROUP BY tool_name, error_code
         ORDER BY tool_name ASC, cnt DESC`,
      )
      .all(...params) as SqlRow[];

    const failureByTool = new Map<string, Record<string, number>>();
    for (const row of failures) {
      const name = asString(row.tool_name);
      const code = asString(row.error_code);
      const bucket = failureByTool.get(name) ?? {};
      bucket[code] = asNumber(row.cnt);
      failureByTool.set(name, bucket);
    }

    return totals.map((row) => {
      const name = asString(row.tool_name);
      const total = asNumber(row.total);
      const ok = asNumber(row.ok);
      const error = asNumber(row.error);
      return {
        toolName: name,
        total,
        ok,
        error,
        successRate: Number((ok / total).toFixed(4)),
        failureCodes: failureByTool.get(name) ?? {},
      };
    });
  }

  /**
   * 失败模式聚类（自进化第二环）：按 工具名 × 失败码 聚合。
   * 只认结构化 error 字段（与 toolStats 同口径），不猜自然语言。
   * sessionId / toolName 可选过滤；空表返回空数组。
   * 结果按失败次数降序、同次数按最近失败时间降序。
   */
  failureModes(sessionId?: string, toolName?: string): FailureMode[] {
    const where: string[] = ["outcome = 'error'", "error_code IS NOT NULL"];
    const params: string[] = [];
    if (sessionId !== undefined) {
      where.push("session_id = ?");
      params.push(sessionId);
    }
    if (toolName !== undefined) {
      where.push("tool_name = ?");
      params.push(toolName);
    }
    const filter = `WHERE ${where.join(" AND ")}`;

    const rows = this.db
      .prepare(
        `WITH filtered AS (
             SELECT tool_name, error_code, session_id, created_at, rowid
               FROM tool_call_outcomes ${filter}
         ),
         ranked AS (
           SELECT tool_name, error_code, session_id, created_at, rowid,
                  ROW_NUMBER() OVER (
                    PARTITION BY tool_name, error_code
                    ORDER BY created_at DESC, rowid DESC
                  ) AS rn
             FROM filtered
         )
         SELECT tool_name,
                error_code,
                COUNT(*) AS count,
                MIN(created_at) AS first_seen_at,
                MAX(created_at) AS last_seen_at,
                COUNT(DISTINCT session_id) AS sessions,
                MAX(CASE WHEN rn = 1 THEN session_id END) AS example_session_id
           FROM ranked
          GROUP BY tool_name, error_code
          ORDER BY count DESC, last_seen_at DESC`,
      )
      .all(...params) as SqlRow[];

    return rows.map((row) => ({
      toolName: asString(row.tool_name),
      errorCode: asString(row.error_code),
      count: asNumber(row.count),
      firstSeenAt: asNumber(row.first_seen_at),
      lastSeenAt: asNumber(row.last_seen_at),
      sessions: asNumber(row.sessions),
      exampleSessionId: asString(row.example_session_id),
    }));
  }

  /**
   * 失败模式语义聚类（自进化第二环增强）：按语义类别 error_kind 聚合。
   * 与 failureModes() 的 工具名 × 错误码 派生互补——本方法把「同一语义」
   * （如 permission / arguments / transient / unknown）的失败跨工具聚成一簇，
   * 供后续刀按语义生成覆盖面更广的技能。
   * error_kind 为 NULL 的存量失败（本列引入前记账）归入 unknown 桶。
   * sessionId / toolName 可选过滤；空表返回空数组。
   * 结果按失败次数降序、同次数按最近失败时间降序。
   */
  failureModeClusters(sessionId?: string, toolName?: string): FailureModeCluster[] {
    const where: string[] = ["outcome = 'error'"];
    const params: string[] = [];
    if (sessionId !== undefined) {
      where.push("session_id = ?");
      params.push(sessionId);
    }
    if (toolName !== undefined) {
      where.push("tool_name = ?");
      params.push(toolName);
    }
    const filter = `WHERE ${where.join(" AND ")}`;

    const rows = this.db
      .prepare(
        `WITH filtered AS (
             SELECT tool_name, error_code,
                    COALESCE(error_kind, 'unknown') AS kind,
                    session_id, created_at, rowid
               FROM tool_call_outcomes ${filter}
         ),
         ranked AS (
           SELECT tool_name, error_code, kind, session_id, created_at, rowid,
                  ROW_NUMBER() OVER (
                    PARTITION BY kind
                    ORDER BY created_at DESC, rowid DESC
                  ) AS rn
             FROM filtered
         )
         SELECT kind,
                COUNT(*) AS count,
                COUNT(DISTINCT tool_name) AS tool_count,
                GROUP_CONCAT(DISTINCT tool_name) AS tool_names,
                COUNT(DISTINCT session_id) AS sessions,
                MIN(created_at) AS first_seen_at,
                MAX(created_at) AS last_seen_at,
                MAX(CASE WHEN rn = 1 THEN tool_name END) AS example_tool,
                MAX(CASE WHEN rn = 1 THEN error_code END) AS example_error_code,
                MAX(CASE WHEN rn = 1 THEN session_id END) AS example_session_id
           FROM ranked
          GROUP BY kind
          ORDER BY count DESC, last_seen_at DESC`,
      )
      .all(...params) as SqlRow[];

    return rows.map((row) => ({
      kind: asString(row.kind),
      count: asNumber(row.count),
      toolCount: asNumber(row.tool_count),
      toolNames: String(row.tool_names ?? "")
        .split(",")
        .filter((name) => name.length > 0)
        .sort(),
      sessions: asNumber(row.sessions),
      firstSeenAt: asNumber(row.first_seen_at),
      lastSeenAt: asNumber(row.last_seen_at),
      exampleTool: asString(row.example_tool),
      exampleErrorCode: asString(row.example_error_code),
      exampleSessionId: asString(row.example_session_id),
    }));
  }
}
