import { createHash, randomUUID } from "node:crypto";
import type { AgentStore } from "./store.js";
import type { EventBus } from "./events.js";
import type { ToolRegistry } from "./tool-registry.js";
import type {
  AgentEvent,
  Approval,
  ChatMessage,
  EventType,
  ModelClient,
  ModelMessage,
  PlanStep,
  RunStatus,
  SessionStatus,
} from "./types.js";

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
  permissionMode: "ask" | "read-only";
  workspaceRoot: string;
}

export interface RunOptions {
  model?: string;
  reasoningEffort?: "low" | "medium" | "high";
  contextLimit?: number;
  permissionMode?: "ask" | "read-only";
}

const MAX_ASSISTANT_CHARS = 200_000;
const MAX_TOOL_ARGUMENT_CHARS = 100_000;
const MIN_CONTEXT_MESSAGES = 8;
const MAX_CONTEXT_MESSAGES = 160;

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
  private readonly runs = new Map<string, RunState>();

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
    const permissionMode = options.permissionMode ?? "ask";
    if (permissionMode !== "ask" && permissionMode !== "read-only") {
      throw new KernelError("invalid permission mode", 400, "invalid_permission_mode");
    }
    const session = this.store.getSession(sessionId);
    if (!session) throw new KernelError("session not found", 404, "not_found");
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
    const resolved = this.store.resolveApproval(approvalId, decision, reason);
    if (!resolved) throw new KernelError("approval not found", 404, "not_found");
    this.emit(approval.sessionId, approval.runId, "approval.resolved", {
      approval: resolved,
    });

    let run = this.runs.get(approval.runId);
    if (!run) {
      const session = this.store.getSession(approval.sessionId);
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
        permissionMode: "ask",
        workspaceRoot: session?.workspace ?? this.workspaceRoot,
      };
      this.runs.set(run.id, run);
    } else {
      run.status = "running";
    }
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
        const messages = this.buildModelMessages(run.sessionId, run.contextLimit);
        const response = await activeModel.complete({
          messages,
          tools: this.tools.list().map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          })),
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

      if (tool.requiresApproval) {
        if (run.permissionMode === "read-only") {
          this.appendToolMessage(run, call.id, call.name, {
            error: "read_only_mode",
            reason: "当前会话处于只读模式，写操作未执行。",
          });
          answered.add(call.id);
          continue;
        }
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

  private buildModelMessages(
    sessionId: string,
    contextLimit: number,
  ): ModelMessage[] {
    let history = this.store.listMessages(sessionId, contextLimit);
    const firstRelevant = history.findIndex(
      (message) => message.role === "user" || message.role === "assistant",
    );
    if (firstRelevant < 0) history = [];
    else if (firstRelevant > 0) history = history.slice(firstRelevant);

    const messages: ModelMessage[] = [
      { role: "system", content: this.systemPrompt },
    ];
    for (const message of history) {
      messages.push(this.toModelMessage(message));
    }
    return messages;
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
        content: message.content,
        ...(message.toolCallId ? { tool_call_id: message.toolCallId } : {}),
      };
    }
    return { role: message.role, content: message.content };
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
