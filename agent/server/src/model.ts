import type {
  ContentPart,
  ModelClient,
  ModelMessage,
  ModelRequest,
  ModelResponse,
  ToolCall,
} from "./types.js";

/** 把消息内容展平成纯文本：parts 数组取 text 部件拼接，字符串原样。 */
function flattenContent(content: ModelMessage["content"]): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((part): part is Extract<ContentPart, { type: "text" }> => part.type === "text")
      .map((part) => part.text)
      .join(" ");
  }
  return "";
}

export interface OpenAIModelConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  temperature: number;
  timeoutMs: number;
  /** 429/5xx/网络错误的最大重试次数；缺省 3。 */
  maxRetries?: number;
  /** 指数退避序列（毫秒）；缺省 2s/5s/10s。 */
  retryDelaysMs?: number[];
  /** 两次模型请求之间的最小间隔（毫秒）；缺省 0。免费/限流端点用。 */
  minIntervalMs?: number;
}

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1_000, 60_000);
  }
  const date = Date.parse(header);
  if (!Number.isNaN(date)) {
    return Math.max(0, Math.min(date - Date.now(), 60_000));
  }
  return undefined;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, Math.max(0, ms));
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error("aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

type ToolAccumulator = {
  id?: string;
  name?: string;
  arguments: string;
};

function completionEndpoint(baseUrl: string): string {
  let base = baseUrl.trim();
  while (base.endsWith("/")) base = base.slice(0, -1);
  const url = new URL(base);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("model base URL must use http or https");
  }
  if (!url.pathname.endsWith("/chat/completions")) {
    url.pathname = url.pathname + "/chat/completions";
  }
  return url.toString();
}

function timeoutSignal(parent: AbortSignal, timeoutMs: number): {
  signal: AbortSignal;
  done: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("model timeout")), timeoutMs);
  const forward = () => controller.abort(parent.reason);
  if (parent.aborted) forward();
  else parent.addEventListener("abort", forward, { once: true });
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      parent.removeEventListener("abort", forward);
    },
  };
}

function toOpenAIMessages(messages: ModelMessage[]): Array<Record<string, unknown>> {
  return messages.map((message) => {
    const row: Record<string, unknown> = {
      role: message.role,
      content: message.content,
    };
    if (message.tool_call_id) row.tool_call_id = message.tool_call_id;
    if (message.tool_calls) row.tool_calls = message.tool_calls;
    return row;
  });
}

function collectToolCalls(acc: Map<number, ToolAccumulator>): ToolCall[] {
  return [...acc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, value]) => ({
      id: value.id || "call_" + String(index),
      name: value.name || "",
      arguments: value.arguments || "{}",
    }))
    .filter((call) => call.name.length > 0);
}

/**
 * 读 usage —— 各家 OpenAI 兼容端点的字段名并不一致（prompt_tokens / input_tokens、
 * completion_tokens / output_tokens），这里做一次宽松归一，读不到就返回 undefined，
 * **不做估算也不填 0**：宁可让调用方知道「没有用量数据」，也不要给一个假的数。
 */
export function readUsage(raw: unknown): ModelResponse["usage"] | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const source = raw as Record<string, unknown>;
  const input = firstNumber(source, ["prompt_tokens", "input_tokens"]);
  const output = firstNumber(source, ["completion_tokens", "output_tokens"]);
  if (input === undefined && output === undefined) return undefined;
  return {
    ...(input === undefined ? {} : { inputTokens: input }),
    ...(output === undefined ? {} : { outputTokens: output }),
  };
}

function firstNumber(
  source: Record<string, unknown>,
  keys: string[],
): number | undefined {
  for (const key of keys) {
    const value = source[key];
    /* token 数必须是非负安全整数：负数会算成负费用，小数/溢出值会让
       usage_records 的 CHECK/整数列落库失败，造成实时事件与摘要不一致。 */
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
      return value;
    }
  }
  return undefined;
}

export class OpenAIModel implements ModelClient {
  readonly name: string;
  readonly isDemo = false;
  private readonly config: OpenAIModelConfig;
  private nextRequestAt = 0;

  constructor(config: OpenAIModelConfig) {
    this.config = config;
    this.name = config.model;
  }

  /** 限流端点：串行化请求起点，保证两次请求之间至少 minIntervalMs。 */
  private async waitForSlot(signal: AbortSignal): Promise<void> {
    const interval = Math.max(0, this.config.minIntervalMs ?? 0);
    if (interval === 0) return;
    const now = Date.now();
    const waitMs = Math.max(0, this.nextRequestAt - now);
    this.nextRequestAt = Math.max(now, this.nextRequestAt) + interval;
    if (waitMs > 0) await delay(waitMs, signal);
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    const endpoint = completionEndpoint(this.config.baseUrl);
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "text/event-stream",
    };
    if (this.config.apiKey) headers.authorization = "Bearer " + this.config.apiKey;

    const body = {
      model: this.config.model,
      messages: toOpenAIMessages(request.messages),
      tools: request.tools.map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      })),
      tool_choice: "auto",
      temperature: this.config.temperature,
      ...(request.reasoningEffort
        ? { reasoning_effort: request.reasoningEffort }
        : {}),
      stream: true,
      stream_options: { include_usage: true },
    };

    const timed = timeoutSignal(request.signal, this.config.timeoutMs);
    const maxRetries = this.config.maxRetries ?? 3;
    const delays = this.config.retryDelaysMs ?? [2_000, 5_000, 10_000];
    try {
      for (let attempt = 0; ; attempt += 1) {
        await this.waitForSlot(timed.signal);
        let response: Response;
        try {
          response = await fetch(endpoint, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
            signal: timed.signal,
          });
        } catch (error) {
          /* 网络瞬断：在预算内退避重试；用户取消/整体超时则立刻失败。 */
          if (
            attempt >= maxRetries ||
            request.signal.aborted ||
            timed.signal.aborted
          ) {
            throw error;
          }
          await delay(
            delays[Math.min(attempt, delays.length - 1)] ?? 2_000,
            timed.signal,
          );
          continue;
        }
        if (response.ok) {
          const contentType = response.headers.get("content-type") || "";
          if (!contentType.includes("text/event-stream")) {
            return await this.parseJsonResponse(response);
          }
          if (!response.body) throw new Error("model response had no body");
          return await this.parseStream(response.body, request.onDelta);
        }

        const detail = await response.text().catch(() => "");
        if (
          !RETRYABLE_STATUS.has(response.status) ||
          attempt >= maxRetries ||
          request.signal.aborted
        ) {
          throw new Error(
            "model request failed: HTTP " +
              String(response.status) +
              " " +
              detail.slice(0, 500),
          );
        }
        const waitMs =
          retryAfterMs(response.headers.get("retry-after")) ??
          delays[Math.min(attempt, delays.length - 1)] ??
          2_000;
        await delay(waitMs, timed.signal);
      }
    } finally {
      timed.done();
    }
  }

  private async parseJsonResponse(response: Response): Promise<ModelResponse> {
    const json = (await response.json()) as Record<string, unknown>;
    const choices = json.choices as Array<Record<string, unknown>> | undefined;
    const choice = choices?.[0];
    if (!choice) throw new Error("model response contained no choices");
    const message = (choice.message ?? {}) as Record<string, unknown>;
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const toolCalls: ToolCall[] = calls.map((raw, index) => {
      const call = raw as Record<string, unknown>;
      const fn = (call.function ?? {}) as Record<string, unknown>;
      return {
        id: String(call.id || "call_" + String(index)),
        name: String(fn.name || ""),
        arguments: String(fn.arguments || "{}"),
      };
    });
    return {
      content: typeof message.content === "string" ? message.content : "",
      toolCalls: toolCalls.filter((call) => call.name.length > 0),
      finishReason: typeof choice.finish_reason === "string" ? choice.finish_reason : undefined,
      ...(readUsage(json.usage) ? { usage: readUsage(json.usage) } : {}),
    };
  }

  private async parseStream(
    stream: ReadableStream<Uint8Array>,
    onDelta?: (delta: string) => void,
  ): Promise<ModelResponse> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let finishReason: string | undefined;
    let usage: ModelResponse["usage"];
    const calls = new Map<number, ToolAccumulator>();

    const handleData = (data: string): boolean => {
      if (data === "[DONE]") return true;
      let json: Record<string, unknown>;
      try {
        json = JSON.parse(data) as Record<string, unknown>;
      } catch {
        return false;
      }
      if (json.error) {
        const error = json.error as Record<string, unknown>;
        throw new Error("model error: " + String(error.message || "unknown"));
      }
      // usage 通常随最后一个 chunk 单独下发（choices 为空数组），必须先于 choices 判断读，
      // 否则请求带了 include_usage 也永远读不到。
      if (!usage) {
        const parsed = readUsage(json.usage);
        if (parsed) usage = parsed;
      }
      const choices = json.choices as Array<Record<string, unknown>> | undefined;
      const choice = choices?.[0];
      if (!choice) return false;
      if (typeof choice.finish_reason === "string") finishReason = choice.finish_reason;
      const delta = (choice.delta ?? {}) as Record<string, unknown>;
      if (typeof delta.content === "string" && delta.content.length > 0) {
        content += delta.content;
        onDelta?.(delta.content);
      }
      const rawCalls = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
      for (const raw of rawCalls) {
        const call = raw as Record<string, unknown>;
        const index = typeof call.index === "number" ? call.index : 0;
        const current = calls.get(index) ?? { arguments: "" };
        if (typeof call.id === "string" && call.id) current.id = call.id;
        const fn = (call.function ?? {}) as Record<string, unknown>;
        if (typeof fn.name === "string" && fn.name) current.name = fn.name;
        if (typeof fn.arguments === "string" && fn.arguments) {
          current.arguments += fn.arguments;
        }
        calls.set(index, current);
      }
      return false;
    };

    while (true) {
      const read = await reader.read();
      if (read.done) break;
      buffer += decoder.decode(read.value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line.startsWith("data:")) {
          if (handleData(line.slice(5).trim())) {
            return {
              content,
              toolCalls: collectToolCalls(calls),
              finishReason,
              ...(usage ? { usage } : {}),
            };
          }
        }
        newline = buffer.indexOf("\n");
      }
    }
    return {
      content,
      toolCalls: collectToolCalls(calls),
      finishReason,
      ...(usage ? { usage } : {}),
    };
  }
}

export type FakeMode = "auto" | "text" | "plan" | "write";

export class FakeModel implements ModelClient {
  readonly name = "prism-demo";
  readonly isDemo = true;
  private readonly mode: FakeMode;

  constructor(mode: FakeMode = "auto") {
    this.mode = mode;
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    const last = request.messages[request.messages.length - 1];
    if (!last) return { content: "没有收到消息。", toolCalls: [] };
    if (last.role === "tool") {
      return {
        content: "演示模型已收到工具结果。配置 AGENT_MODEL_API_KEY 后即可接入真实模型。",
        toolCalls: [],
      };
    }
    const text =
      last.role === "user" ? flattenContent(last.content) : "";
    /* 含图消息：演示模型不解释图像，如实说明（不伪造视觉理解）。 */
    const hasImage =
      last.role === "user" &&
      Array.isArray(last.content) &&
      last.content.some((part) => part.type === "image_url");
    if (hasImage) {
      return {
        content:
          "演示模型不解释图像内容。配置 AGENT_MODEL_API_KEY 后即可接入支持视觉的真实模型。",
        toolCalls: [],
      };
    }
    /* 演示内核：只有内核真的注册了 shell_run（配置了本机执行器）时才响应 `$`。
       没配执行器时保持普通聊天，不会伪造“执行成功”。 */
    if (
      text.startsWith("$ ") &&
      request.tools.some((tool) => tool.name === "shell_run")
    ) {
      const command = text.slice(2).trim();
      if (command) {
        return {
          content: "",
          toolCalls: [
            {
              id: "demo-shell",
              name: "shell_run",
              arguments: JSON.stringify({ command }),
            },
          ],
        };
      }
    }
    const wantsPlan = this.mode === "plan" || text.includes("计划") || text.toLowerCase().includes("plan");
    const wantsWrite =
      this.mode === "write" ||
      text.includes("写") ||
      text.toLowerCase().includes("write") ||
      text.toLowerCase().includes("create");

    if (wantsPlan) {
      return {
        content: "",
        toolCalls: [
          {
            id: "demo-plan",
            name: "plan_set",
            arguments: JSON.stringify({
              steps: [
                { title: "理解目标", status: "running" },
                { title: "查看工作区", status: "pending" },
                { title: "产出结果", status: "pending" },
              ],
            }),
          },
        ],
      };
    }
    if (wantsWrite) {
      const match = text.match(/([A-Za-z0-9_./-]+\.(?:md|txt|json|ts|js))/);
      const target = match?.[1] ?? "demo/hello.md";
      return {
        content: "",
        toolCalls: [
          {
            id: "demo-write",
            name: "workspace_write",
            arguments: JSON.stringify({
              path: target,
              content: "# Hello from Prism Agent\n\nThis file was written by a tool call.\n",
            }),
          },
        ],
      };
    }
    return {
      content:
        "我是 Prism Agent 的本地演示模型。当前内核、SSE、工具审批和会话持久化都已真实运行；配置 AGENT_MODEL_API_KEY 后即可切换到真实模型。",
      toolCalls: [],
    };
  }
}
