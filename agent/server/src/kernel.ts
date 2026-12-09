import { createHash, randomUUID } from "node:crypto";
import type { AgentStore } from "./store.js";
import type { EventBus } from "./events.js";
import type { ToolRegistry } from "./tool-registry.js";
import type { ModelPricing } from "./pricing.js";
import { estimateCost } from "./pricing.js";
import type {
  AgentEvent,
  Approval,
  ChatMessage,
  EventType,
  ModelClient,
  ModelMessage,
  PermissionMode,
  PlanStep,
  Session,
  RunStatus,
  SessionStatus,
  UsageSnapshot,
} from "./types.js";
import {
  approvalRequiredForMode,
  executionBlockedByMode,
  isPermissionMode,
  visibleToolsForMode,
} from "./permission-policy.js";
import { modeInstruction, type AgentMode } from "./prompts.js";

export class KernelError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = "bad_request") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface RunState {
  id: string;
  sessionId: string;
  controller: AbortController;
  status: RunStatus;
  modelName: string;
  reasoningEffort: "low" | "medium" | "high";
  contextLimit: number;
  permissionMode: PermissionMode;
  workspaceRoot: string;
  mode: AgentMode;
}

export interface RunOptions {
  model?: string;
  reasoningEffort?: "low" | "medium" | "high";
  contextLimit?: number;
  permissionMode?: PermissionMode;
  mode?: AgentMode;
}

const MAX_ASSISTANT_CHARS = 200_000;
const MAX_TOOL_ARGUMENT_CHARS = 100_000;
const MIN_CONTEXT_MESSAGES = 8;
const MAX_CONTEXT_MESSAGES = 160;
/** 每条消息的固定开销（role / 分隔符等），粗估用。 */
const MESSAGE_OVERHEAD_TOKENS = 4;

/**
 * 粗略 token 估算：CJK 按 1 字 ≈ 1 token，其余按 4 字符 ≈ 1 token。
 * 刻意不用精确 tokenizer——本地没有模型侧的分词器，估算只要**稳定且单调**就够用：
 * 它决定「裁多少历史」，不决定「花多少钱」。
 */
export function estimateTokens(text: string): number {
  let cjk = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    }
  }
  const other = text.length - cjk;
  return cjk + Math.ceil(other / 4);
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      sorted[key] = canonical(source[key]);
    }
    return sorted;
  }
  return value;
}

function hashArgs(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export interface AgentKernelOptions {
  store: AgentStore;
  bus: EventBus;
  tools: ToolRegistry;
  model?: ModelClient;
  models?: ModelClient[];
  defaultModel?: string;
  workspaceRoot: string;
  systemPrompt: string;
  maxSteps: number;
  maxContextMessages: number;
  /** 上下文 token 预算；缺省 12000。 */
  contextTokenBudget?: number;
  /** 单条工具结果送给模型时的字符上限；缺省 40000。库里存的原文不受影响。 */
  maxToolResultChars?: number;
  /** 估算单价；两档都配齐才有。缺省不产金额（不给假数）。 */
  pricing?: ModelPricing;
  /**
   * 审计 sink，由宿主注入（index.ts 的 audit()）。缺省走 no-op：仅供不关心审计的
   * 单测/嵌入场景；生产入口始终注入，模式切换与拒绝写调用都会留痕。
   */
  audit?: (type: string, payload: Record<string, unknown>) => void;
}

export class AgentKernel {
  readonly modelName: string;
  readonly isDemo: boolean;
  readonly defaultModelName: string;
  readonly workspaceRoot: string;
  private readonly store: AgentStore;
  private readonly bus: EventBus;
  private readonly tools: ToolRegistry;
  private readonly models: Map<string, ModelClient>;
  private readonly systemPrompt: string;
  private readonly maxSteps: number;
  private readonly maxContextMessages: number;
  private readonly contextTokenBudget: number;
  private readonly maxToolResultChars: number;
  private readonly pricing?: ModelPricing;
  private readonly audit: (type: string, payload: Record<string, unknown>) => void;
  private readonly runs = new Map<string, RunState>();
  private readonly lastUsage = new Map<string, UsageSnapshot>();

  constructor(options: AgentKernelOptions) {
    this.store = options.store;
    this.bus = options.bus;
    this.tools = options.tools;
    const list = options.models?.length
      ? options.models
      : options.model
        ? [options.model]
        : [];
    if (list.length === 0) {
      throw new Error("AgentKernel needs at least one model");
    }
    const first = list[0];
    if (!first) throw new Error("AgentKernel needs at least one model");
    this.models = new Map(list.map((model) => [model.name, model]));
    const preferred = options.defaultModel ?? first.name;
    this.defaultModelName = this.models.has(preferred) ? preferred : first.name;
    this.modelName = this.defaultModelName;
    this.isDemo = this.models.get(this.defaultModelName)?.isDemo ?? false;
    this.workspaceRoot = options.workspaceRoot;
    this.systemPrompt = options.systemPrompt;
    this.maxSteps = options.maxSteps;
    this.maxContextMessages = options.maxContextMessages;
    this.contextTokenBudget = Math.max(1000, options.contextTokenBudget ?? 12_000);
    this.maxToolResultChars = Math.max(100, options.maxToolResultChars ?? 40_000);
    this.pricing = options.pricing;
    this.audit = options.audit ?? (() => undefined);
  }

  modelsInfo(): Array<{ name: string; demo: boolean }> {
    return [...this.models.values()].map((model) => ({
      name: model.name,
      demo: model.isDemo,
    }));
  }

  renameSession(sessionId: string, title: string): void {
    const normalized = title.replace(/\s+/g, " ").trim().slice(0, 120);
    if (!normalized) {
      throw new KernelError("title is empty", 400, "empty_title");
    }
    const updated = this.store.updateSession(sessionId, { title: normalized });
    if (!updated) throw new KernelError("session not found", 404, "not_found");
    this.emit(sessionId, undefined, "session.updated", { session: updated });
  }

  /** 切换会话默认模式：写库 + 广播 session.updated + 审计，不打断当前 run。 */
  setPermissionMode(sessionId: string, mode: PermissionMode): Session {
    const current = this.store.getSession(sessionId);
    if (!current) throw new KernelError("session not found", 404, "not_found");
    const updated = this.store.updateSession(sessionId, { permissionMode: mode });
    if (!updated) throw new KernelError("session not found", 404, "not_found");
    this.emit(sessionId, undefined, "session.updated", { session: updated });
    this.audit("permission_mode.changed", {
      sessionId,
      from: current.permissionMode,
      to: mode,
    });
    return updated;
  }

  async startRun(
    sessionId: string,
    content: string,
    options: RunOptions = {},
  ): Promise<{ runId: string }> {
    const text = content.trim();
    if (!text) throw new KernelError("message is empty", 400, "empty_message");
    if (text.length > 20_000) {
      throw new KernelError("message is too long", 413, "message_too_long");
    }
    const modelName = options.model ?? this.defaultModelName;
    if (!this.models.has(modelName)) {
      throw new KernelError("unknown model", 400, "unknown_model");
    }
    const reasoningEffort = options.reasoningEffort ?? "medium";
    if (
      reasoningEffort !== "low" &&
      reasoningEffort !== "medium" &&
      reasoningEffort !== "high"
    ) {
      throw new KernelError("invalid reasoning effort", 400, "invalid_reasoning");
    }
    const requestedContext = options.contextLimit ?? this.maxContextMessages;
    const contextLimit = Math.max(
      MIN_CONTEXT_MESSAGES,
      Math.min(
        this.maxContextMessages,
        MAX_CONTEXT_MESSAGES,
        Math.floor(requestedContext),
      ),
    );
    const session = this.store.getSession(sessionId);
    if (!session) throw new KernelError("session not found", 404, "not_found");
    /* 本次显式传值优先；没传就取会话保存的模式。传值只在本次 run 生效，
       不回写会话——API 层与内核都遵守这一条。 */
    const permissionMode = options.permissionMode ?? session.permissionMode;
    if (!isPermissionMode(permissionMode)) {
      throw new KernelError("invalid permission mode", 400, "invalid_permission_mode");
    }
    const mode = options.mode ?? "work";
    if (mode !== "code" && mode !== "work" && mode !== "design") {
      throw new KernelError("invalid agent mode", 400, "invalid_mode");
    }
    if (session.status === "running" || session.status === "waiting_approval") {
      throw new KernelError("session already has an active run", 409, "busy");
    }
    for (const run of this.runs.values()) {
      if (run.sessionId === sessionId && run.status !== "completed") {
        throw new KernelError("session already has an active run", 409, "busy");
      }
    }

    if (session.title === "新会话") {
      const title = text.replace(/\s+/g, " ").slice(0, 32);
      const updated = this.store.updateSession(sessionId, { title });
      if (updated) this.emit(sessionId, undefined, "session.updated", { session: updated });
    }
    if (session.model !== modelName) {
      const updated = this.store.updateSession(sessionId, { model: modelName });
      if (updated) this.emit(sessionId, undefined, "session.updated", { session: updated });
    }

    this.closeOrphanedToolCalls(sessionId, undefined, "previous_run_interrupted");

    const message = this.store.addMessage({
      sessionId,
      role: "user",
      content: text,
    });
    this.emit(sessionId, undefined, "message.created", { message });

    const runId = randomUUID();
    const run: RunState = {
      id: runId,
      sessionId,
      controller: new AbortController(),
      status: "running",
      modelName,
      reasoningEffort,
      contextLimit,
      permissionMode,
      workspaceRoot: session.workspace,
      mode,
    };
    this.runs.set(runId, run);
    this.setStatus(sessionId, "running");
    this.emit(sessionId, runId, "run.started", { runId });
    void this.loop(run).catch((error: unknown) => this.fail(run, error));
    return { runId };
  }

  async resolveApproval(
    approvalId: string,
    decision: "approved" | "rejected",
    reason?: string,
  ): Promise<{ runId: string }> {
    const approval = this.store.getApproval(approvalId);
    if (!approval) throw new KernelError("approval not found", 404, "not_found");
    if (approval.status !== "pending") {
      throw new KernelError("approval is already resolved", 409, "already_resolved");
    }

    let run = this.runs.get(approval.runId);
    if (run && run.status !== "waiting_approval") run = undefined;

    if (!run && decision === "approved") {
      /* 崩溃/重启后的旧卡片：只有「会话仍在等待审批」且「该审批对应的
         assistant 消息仍是最后一条」才允许恢复；否则标记 stale 并拒绝。
         没有这道检查，旧卡批准会重建 run、误扫到新 run 的 tool call，
         同一命令可能出现两张审批卡、执行两次。 */
      const session = this.store.getSession(approval.sessionId);
      const assistants = this.store
        .listMessages(approval.sessionId, MAX_CONTEXT_MESSAGES)
        .filter((message) => message.role === "assistant");
      const latest = assistants[assistants.length - 1];
      const resumable =
        session?.status === "waiting_approval" && latest?.id === approval.messageId;
      if (!resumable) {
        this.store.resolveApproval(approvalId, "rejected", "stale_approval");
        throw new KernelError(
          "approval is stale; start a new run",
          409,
          "stale_approval",
        );
      }
      const modelName =
        session && this.models.has(session.model)
          ? session.model
          : this.defaultModelName;
      run = {
        id: approval.runId,
        sessionId: approval.sessionId,
        controller: new AbortController(),
        status: "running",
        modelName,
        reasoningEffort: "medium",
        contextLimit: this.maxContextMessages,
        permissionMode: session?.permissionMode ?? "ask",
        workspaceRoot: session?.workspace ?? this.workspaceRoot,
        mode: "work",
      };
      this.runs.set(run.id, run);
    }

    const resolved = this.store.resolveApproval(approvalId, decision, reason);
    if (!resolved) throw new KernelError("approval not found", 404, "not_found");
    this.emit(approval.sessionId, approval.runId, "approval.resolved", {
      approval: resolved,
    });

    /* 拒绝一张没有活 run 的旧卡：只落审批状态，不重建 run。 */
    if (!run) return { runId: approval.runId };

    run.status = "running";
    this.setStatus(approval.sessionId, "running");
    void this.loop(run).catch((error: unknown) => this.fail(run, error));
    return { runId: run.id };
  }

  activeRunId(sessionId: string): string | null {
    for (const run of this.runs.values()) {
      if (
        run.sessionId === sessionId &&
        (run.status === "running" || run.status === "waiting_approval")
      ) {
        return run.id;
      }
    }
    return null;
  }

  shutdown(): void {
    for (const run of this.runs.values()) {
      run.controller.abort(new Error("server shutting down"));
      run.status = "failed";
      /* 未决审批随进程一起失效：残留的「允许执行」卡片重启后不能再执行。 */
      for (const approval of this.store
        .listApprovals(run.sessionId)
        .filter((item) => item.runId === run.id && item.status === "pending")) {
        this.store.resolveApproval(approval.id, "rejected", "server shutting down");
      }
      this.store.updateSession(run.sessionId, { status: "failed" });
    }
    this.runs.clear();
  }

  cancel(runId: string): boolean {
    const run = this.runs.get(runId);
    if (!run || run.status === "completed") return false;
    run.controller.abort(new Error("cancelled by user"));
    this.closeOrphanedToolCalls(run.sessionId, run.id, "run_cancelled");
    for (const approval of this.store
      .listApprovals(run.sessionId)
      .filter((item) => item.runId === run.id && item.status === "pending")) {
      const resolved = this.store.resolveApproval(
        approval.id,
        "rejected",
        "run cancelled",
      );
      if (resolved) {
        this.emit(run.sessionId, run.id, "approval.resolved", {
          approval: resolved,
        });
      }
    }
    run.status = "cancelled";
    this.setStatus(run.sessionId, "cancelled");
    this.emit(run.sessionId, run.id, "run.cancelled", { runId: run.id });
    this.runs.delete(runId);
    return true;
  }

  private async loop(run: RunState): Promise<void> {
    let steps = 0;
    try {
      while (!run.controller.signal.aborted) {
        const pending = await this.processPendingTools(run);
        if (pending === "waiting") {
          run.status = "waiting_approval";
          return;
        }
        if (steps >= this.maxSteps) {
          throw new KernelError("step limit reached", 500, "step_limit");
        }
        steps += 1;

        const assistantId = randomUUID();
        const activeModel =
          this.models.get(run.modelName) ??
          this.models.get(this.defaultModelName);
        if (!activeModel) throw new Error("model is unavailable");
        const messages = this.buildModelMessages(
          run.sessionId,
          run.contextLimit,
          run.mode,
        );
        const response = await activeModel.complete({
          messages,
          tools: visibleToolsForMode(this.tools.list(), run.permissionMode).map(
            (tool) => ({
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            }),
          ),
          signal: run.controller.signal,
          reasoningEffort: run.reasoningEffort,
          onDelta: (delta) => {
            this.emitLive(run.sessionId, run.id, "message.delta", {
              messageId: assistantId,
              delta,
            });
          },
        });

        const assistantContent =
          response.content.length > MAX_ASSISTANT_CHARS
            ? response.content.slice(0, MAX_ASSISTANT_CHARS) + "\n\n[truncated]"
            : response.content;
        const seenCallIds = new Set<string>();
        const toolCalls = response.toolCalls.map((call, index) => {
          const id =
            call.id && !seenCallIds.has(call.id)
              ? call.id
              : assistantId + ":" + String(index);
          seenCallIds.add(id);
          return { ...call, id };
        });
        const assistant = this.store.addMessage({
          id: assistantId,
          sessionId: run.sessionId,
          role: "assistant",
          content: assistantContent,
          ...(toolCalls.length ? { toolCalls } : {}),
        });
        this.emit(run.sessionId, run.id, "message.completed", { message: assistant });

        // 用量回报：模型侧 usage 是**唯一权威**的 token 数；估算值只作补充。
        // 读不到 usage 时不发事件（宁可没有，也不要给一个假数）。
        if (response.usage) {
          const snapshot = this.contextSnapshot(run.sessionId, run.contextLimit);
          const cost = estimateCost(response.usage, this.pricing);
          const merged: UsageSnapshot = {
            inputTokens: response.usage.inputTokens,
            outputTokens: response.usage.outputTokens,
            totalTokens:
              (response.usage.inputTokens ?? 0) + (response.usage.outputTokens ?? 0),
            estimatedContextTokens: snapshot.estimatedContextTokens,
            contextTokenBudget: snapshot.contextTokenBudget,
            messagesInContext: snapshot.messagesInContext,
            breakdown: snapshot.breakdown,
            ...(cost ? { cost } : {}),
          };
          this.lastUsage.set(run.sessionId, merged);
          this.emit(run.sessionId, run.id, "usage.updated", { usage: merged });
        }

        if (toolCalls.length === 0) {
          run.status = "completed";
          this.setStatus(run.sessionId, "idle");
          this.emit(run.sessionId, run.id, "run.completed", { runId: run.id });
          this.runs.delete(run.id);
          return;
        }
      }
    } catch (error) {
      if (run.controller.signal.aborted) return;
      this.fail(run, error);
    }
  }

  private closeOrphanedToolCalls(
    sessionId: string,
    runId: string | undefined,
    reason: string,
  ): void {
    const messages = this.store.listMessages(sessionId);
    const assistant = [...messages]
      .reverse()
      .find((message) => message.role === "assistant" && message.toolCalls?.length);
    if (!assistant?.toolCalls) return;
    const answered = new Set(
      messages
        .filter(
          (message) =>
            message.role === "tool" &&
            message.toolCallId &&
            message.seq > assistant.seq,
        )
        .map((message) => message.toolCallId as string),
    );
    for (const call of assistant.toolCalls) {
      if (answered.has(call.id)) continue;
      const message = this.store.addMessage({
        sessionId,
        role: "tool",
        content: JSON.stringify({ error: reason }),
        toolCallId: call.id,
        toolName: call.name,
      });
      this.emit(sessionId, runId, "message.created", {
        message,
        isError: true,
      });
      answered.add(call.id);
    }
  }

  private async processPendingTools(run: RunState): Promise<"continue" | "waiting"> {
    const messages = this.store.listMessages(run.sessionId);
    const assistant = [...messages]
      .reverse()
      .find((message) => message.role === "assistant" && message.toolCalls?.length);
    if (!assistant?.toolCalls) return "continue";

    const answered = new Set(
      messages
        .filter(
          (message) =>
            message.role === "tool" &&
            message.toolCallId &&
            message.seq > assistant.seq,
        )
        .map((message) => message.toolCallId as string),
    );

    for (const call of assistant.toolCalls) {
      if (answered.has(call.id)) continue;
      const tool = this.tools.get(call.name);
      if (!tool) {
        this.appendToolMessage(run, call.id, call.name, {
          error: "unknown_tool",
          tool: call.name,
        });
        answered.add(call.id);
        continue;
      }

      if (call.arguments.length > MAX_TOOL_ARGUMENT_CHARS) {
        this.appendToolMessage(run, call.id, call.name, {
          error: "tool_arguments_too_large",
        });
        answered.add(call.id);
        continue;
      }

      let rawArgs: unknown;
      try {
        rawArgs = JSON.parse(call.arguments || "{}");
      } catch {
        this.appendToolMessage(run, call.id, call.name, {
          error: "invalid_tool_arguments_json",
        });
        answered.add(call.id);
        continue;
      }

      let parsedArgs: Record<string, unknown>;
      try {
        parsedArgs = tool.parse(rawArgs);
      } catch {
        this.appendToolMessage(run, call.id, call.name, {
          error: "invalid_tool_arguments",
        });
        answered.add(call.id);
        continue;
      }

      const argsHash = hashArgs(parsedArgs);
      const approval = this.store.getApprovalByToolCall(
        run.sessionId,
        run.id,
        assistant.id,
        call.id,
      );

      /* 模式闸门必须在审批之前：plan / read-only 下被拒的写调用不得创建审批卡。
         read-only 的错误文案保持不变；plan 明确告知"只出计划不执行"。 */
      if (executionBlockedByMode(tool, run.permissionMode)) {
        const isPlan = run.permissionMode === "plan";
        const error = isPlan ? "plan_mode_write_blocked" : "read_only_mode";
        const reason = isPlan
          ? "当前为 plan 模式：只出计划不执行写入；该写调用已被拒绝，请切换模式后再试。"
          : "当前会话处于只读模式，非只读工具未执行。";
        this.appendToolMessage(run, call.id, call.name, { error, reason });
        this.audit("permission_mode.write_blocked", {
          sessionId: run.sessionId,
          runId: run.id,
          toolName: call.name,
          permissionMode: run.permissionMode,
          error,
        });
        answered.add(call.id);
        continue;
      }

      if (approvalRequiredForMode(tool, run.permissionMode)) {
        if (!approval) {
          const created = this.store.createApproval({
            sessionId: run.sessionId,
            runId: run.id,
            messageId: assistant.id,
            toolCallId: call.id,
            toolName: call.name,
            args: parsedArgs,
            argsHash,
          });
          this.emit(run.sessionId, run.id, "approval.requested", {
            approval: created,
          });
          this.setStatus(run.sessionId, "waiting_approval");
          return "waiting";
        }
        if (approval.status === "pending") {
          this.setStatus(run.sessionId, "waiting_approval");
          return "waiting";
        }
        if (approval.status === "rejected") {
          this.appendToolMessage(run, call.id, call.name, {
            error: "approval_rejected",
            reason: approval.reason ?? "",
          });
          answered.add(call.id);
          continue;
        }
        if (approval.argsHash !== argsHash) {
          const rejected = this.store.resolveApproval(
            approval.id,
            "rejected",
            "arguments changed after approval",
          );
          if (rejected) {
            this.emit(run.sessionId, run.id, "approval.resolved", {
              approval: rejected,
            });
          }
          this.appendToolMessage(run, call.id, call.name, {
            error: "approval_arguments_changed",
          });
          answered.add(call.id);
          continue;
        }
        if (approval.consumedAt) {
          this.appendToolMessage(run, call.id, call.name, {
            error: "approval_already_consumed",
          });
          answered.add(call.id);
          continue;
        }
        if (!this.store.consumeApproval(approval.id)) {
          this.appendToolMessage(run, call.id, call.name, {
            error: "approval_already_consumed",
          });
          answered.add(call.id);
          continue;
        }
      }

      this.emit(run.sessionId, run.id, "tool.started", {
        toolCallId: call.id,
        name: call.name,
        args: parsedArgs,
      });
      const result = await this.tools.dispatch(call.name, parsedArgs, {
        sessionId: run.sessionId,
        workspaceRoot: run.workspaceRoot,
        signal: run.controller.signal,
        updatePlan: (steps: PlanStep[]) => {
          const plan = this.store.savePlan(run.sessionId, steps);
          this.emit(run.sessionId, run.id, "plan.updated", { plan });
        },
      });
      if (run.controller.signal.aborted) {
        answered.add(call.id);
        continue;
      }
      this.appendToolMessage(run, call.id, call.name, result.content, result.isError);
      this.emit(run.sessionId, run.id, "tool.completed", {
        toolCallId: call.id,
        name: call.name,
        isError: result.isError === true,
      });
      answered.add(call.id);
    }
    return "continue";
  }

  private appendToolMessage(
    run: RunState,
    toolCallId: string,
    toolName: string,
    content: unknown,
    isError = false,
  ): void {
    const inferredError =
      isError ||
      (content !== null &&
        typeof content === "object" &&
        Object.prototype.hasOwnProperty.call(content, "error"));
    const message = this.store.addMessage({
      sessionId: run.sessionId,
      role: "tool",
      content: typeof content === "string" ? content : JSON.stringify(content),
      toolCallId,
      toolName,
    });
    this.emit(run.sessionId, run.id, "message.created", {
      message,
      isError: inferredError,
    });
  }

  /**
   * 装配发给模型的上下文。
   *
   * 两道闸：
   * ① **条数上限**（contextLimit，硬顶，最多 160 条）——防「历史无限长」；
   * ② **token 预算**（contextTokenBudget）——防「一条 200KB 的 tool 结果吃掉整窗」。
   *
   * 裁剪单位是**块**而不是单条消息：一个带 tool_calls 的 assistant 消息与紧随其后的
   * tool 消息必须同进同出，否则 OpenAI 兼容端点会因「tool 消息找不到对应 tool_call」
   * 直接报错；同理，最旧的保留块不能是「只剩 tool 消息」的孤儿块。
   */
  private buildModelMessages(
    sessionId: string,
    contextLimit: number,
    mode?: AgentMode,
  ): ModelMessage[] {
    const systemPrompt = mode
      ? this.systemPrompt + "\n\n" + modeInstruction(mode)
      : this.systemPrompt;
    const history = this.store.listMessages(sessionId, contextLimit);
    const firstRelevant = history.findIndex(
      (message) => message.role === "user" || message.role === "assistant",
    );
    const relevant =
      firstRelevant < 0 ? [] : history.slice(firstRelevant);

    const units: ChatMessage[][] = [];
    for (let index = 0; index < relevant.length; index += 1) {
      const message = relevant[index];
      if (!message) continue;
      if (message.role === "assistant" && message.toolCalls?.length) {
        const unit = [message];
        let cursor = index + 1;
        while (cursor < relevant.length && relevant[cursor]?.role === "tool") {
          unit.push(relevant[cursor] as ChatMessage);
          cursor += 1;
        }
        units.push(unit);
        index = cursor - 1;
        continue;
      }
      units.push([message]);
    }

    const systemTokens =
      estimateTokens(systemPrompt) + MESSAGE_OVERHEAD_TOKENS;
    let budget = Math.max(0, this.contextTokenBudget - systemTokens);
    const kept: ChatMessage[][] = [];
    for (let index = units.length - 1; index >= 0; index -= 1) {
      const unit = units[index];
      if (!unit) continue;
      const cost = unit.reduce(
        (sum, message) => sum + this.estimateMessageTokens(message),
        0,
      );
      if (kept.length > 0 && cost > budget) break;
      kept.unshift(unit);
      budget -= cost;
    }
    // 最旧的保留块不能是孤儿 tool 块：它的 assistant 已被裁掉，块首必须回退一块。
    const oldest = kept[0];
    if (oldest && oldest[0]?.role === "tool") {
      const index = units.findIndex((unit) => unit === oldest);
      if (index > 0) {
        const previous = units[index - 1];
        if (previous) kept.unshift(previous);
      }
    }

    const messages: ModelMessage[] = [
      { role: "system", content: systemPrompt },
    ];
    for (const unit of kept) {
      for (const message of unit) {
        messages.push(this.toModelMessage(message));
      }
    }
    return messages;
  }

  private estimateMessageTokens(message: ChatMessage): number {
    let total = MESSAGE_OVERHEAD_TOKENS + estimateTokens(message.content ?? "");
    for (const call of message.toolCalls ?? []) {
      total += estimateTokens(call.name) + estimateTokens(call.arguments);
    }
    return total;
  }

  /**
   * 上下文占用快照 —— 给 UI 显示与验收指标用。
   * estimatedContextTokens 是**装配后**的估算值，不是模型侧真实占用；
   * 真实占用只有模型返回的 usage.inputTokens 才算权威。
   */
  contextSnapshot(sessionId: string, contextLimit: number): UsageSnapshot {
    const messages = this.buildModelMessages(sessionId, contextLimit);
    let systemTokens = 0;
    let messageTokens = 0;
    let toolResultTokens = 0;
    for (const message of messages) {
      const cost =
        MESSAGE_OVERHEAD_TOKENS +
        estimateTokens(message.content ?? "") +
        (message.tool_calls ?? []).reduce(
          (inner, call) =>
            inner + estimateTokens(call.function.name) + estimateTokens(call.function.arguments),
          0,
        );
      if (message.role === "system") systemTokens += cost;
      else if (message.role === "tool") toolResultTokens += cost;
      else messageTokens += cost;
    }
    const toolDefinitionTokens = estimateTokens(
      JSON.stringify(
        this.tools.list().map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        })),
      ),
    );
    const estimated = systemTokens + messageTokens + toolResultTokens;
    const previous = this.lastUsage.get(sessionId);
    return {
      ...(previous?.inputTokens === undefined
        ? {}
        : { inputTokens: previous.inputTokens }),
      ...(previous?.outputTokens === undefined
        ? {}
        : { outputTokens: previous.outputTokens }),
      ...(previous?.inputTokens === undefined && previous?.outputTokens === undefined
        ? {}
        : {
            totalTokens:
              (previous.inputTokens ?? 0) + (previous.outputTokens ?? 0),
          }),
      ...(previous?.cost ? { cost: previous.cost } : {}),
      estimatedContextTokens: estimated,
      contextTokenBudget: this.contextTokenBudget,
      messagesInContext: messages.length,
      breakdown: {
        systemTokens,
        messageTokens,
        toolResultTokens,
        toolDefinitionTokens,
      },
    };
  }

  private toModelMessage(message: ChatMessage): ModelMessage {
    if (message.role === "assistant") {
      return {
        role: "assistant",
        content: message.content || null,
        ...(message.toolCalls?.length
          ? {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: "function" as const,
                function: { name: call.name, arguments: call.arguments },
              })),
            }
          : {}),
      };
    }
    if (message.role === "tool") {
      return {
        role: "tool",
        content: this.truncateToolPayload(message.content),
        ...(message.toolCallId ? { tool_call_id: message.toolCallId } : {}),
      };
    }
    return { role: message.role, content: message.content };
  }

  /**
   * 裁剪工具结果 —— **只裁给模型看的那一份，不动库里存的原文**。
   *
   * 裁剪点选「最长的那个字符串字段」而不是直接切 JSON：工具结果多半是
   * `{ path, bytes, text }` 这种形状，直接切字符串会切出**非法 JSON**，
   * 模型看到坏 JSON 反而更容易乱猜。裁完仍然是一个合法 JSON，并显式标注裁了多少。
   */
  private truncateToolPayload(content: string): string {
    if (content.length <= this.maxToolResultChars) return content;

    const parsed = tryParseJson(content);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      let longestKey = "";
      let longestLength = 0;
      for (const [key, value] of Object.entries(record)) {
        if (typeof value === "string" && value.length > longestLength) {
          longestKey = key;
          longestLength = value.length;
        }
      }
      if (longestKey) {
        const kept = longestLength - this.maxToolResultChars;
        const next: Record<string, unknown> = {
          ...record,
          [longestKey]: (
            record[longestKey] as string
          ).slice(0, this.maxToolResultChars),
          __truncated: {
            field: longestKey,
            omittedChars: kept,
            reason: "kernel context budget",
          },
        };
        return JSON.stringify(next);
      }
    }

    return (
      content.slice(0, this.maxToolResultChars) +
      "\n\n[truncated by kernel: " +
      String(content.length - this.maxToolResultChars) +
      " chars omitted]"
    );
  }

  private fail(run: RunState, error: unknown): void {
    if (run.controller.signal.aborted) return;
    const message = error instanceof Error ? error.message : String(error);
    run.status = "failed";
    this.setStatus(run.sessionId, "failed");
    this.emit(run.sessionId, run.id, "run.failed", {
      runId: run.id,
      message,
    });
    this.runs.delete(run.id);
  }

  private setStatus(sessionId: string, status: SessionStatus): void {
    const session = this.store.updateSession(sessionId, { status });
    if (session) {
      this.emit(sessionId, undefined, "session.updated", { session });
    }
  }

  private emit(
    sessionId: string,
    runId: string | undefined,
    type: EventType,
    payload: Record<string, unknown>,
  ): AgentEvent {
    const event = this.store.addEvent(sessionId, runId, type, payload);
    this.bus.emit(event);
    return event;
  }

  private emitLive(
    sessionId: string,
    runId: string | undefined,
    type: EventType,
    payload: Record<string, unknown>,
  ): void {
    const event: AgentEvent = {
      seq: this.store.lastEventSeq(sessionId),
      sessionId,
      ...(runId ? { runId } : {}),
      type,
      payload,
      createdAt: Date.now(),
    };
    this.bus.emit(event);
  }
}
