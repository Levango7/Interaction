import type {
  ExternalToolSpec,
  ExternalToolTransport,
  ToolDefinition,
  ToolResult,
} from "./types.js";

const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * 外部工具传输 —— 走 HTTP 与宿主通信。
 *
 * 契约（宿主侧要提供这两个端点）：
 *   GET  {base}/list     → { tools: ExternalToolSpec[] }
 *   POST {base}/invoke   ← { name, args }  → { content, isError? }
 *
 * 两条纪律：
 * ① **宿主不可达不是致命错误**：内核启动时拉不到目录就先用内置工具跑起来，
 *    之后周期性重试 —— 不能因为「宿主还没准备好」就让整个内核起不来。
 * ② **错误必须原样回传给模型**：宿主执行失败时返回 `isError: true` + 原因，
 *    让模型能据此改法，而不是把异常吞掉变成一句「工具调用失败」。
 */
export class HttpExternalToolTransport implements ExternalToolTransport {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;

  constructor(options: {
    baseUrl: string;
    token: string;
    timeoutMs?: number;
  }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private async request(path: string, init?: RequestInit): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.baseUrl + path, {
        ...init,
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + this.token,
          ...(init?.headers ?? {}),
        },
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(
          "host tool endpoint returned HTTP " +
            String(response.status) +
            ": " +
            text.slice(0, 300),
        );
      }
      if (!text.trim()) return {};
      return JSON.parse(text) as unknown;
    } finally {
      clearTimeout(timer);
    }
  }

  async listSpecs(): Promise<ExternalToolSpec[]> {
    const payload = (await this.request("/list")) as Record<string, unknown>;
    const list = Array.isArray(payload?.tools) ? payload.tools : [];
    return list.filter(
      (item): item is ExternalToolSpec =>
        Boolean(item) &&
        typeof (item as ExternalToolSpec).name === "string" &&
        typeof (item as ExternalToolSpec).description === "string",
    );
  }

  async invoke(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ content: string; isError?: boolean }> {
    const payload = (await this.request("/invoke", {
      method: "POST",
      body: JSON.stringify({ name, args }),
    })) as Record<string, unknown>;
    return {
      content:
        typeof payload?.content === "string"
          ? payload.content
          : JSON.stringify(payload ?? {}),
      ...(payload?.isError === true ? { isError: true } : {}),
    };
  }
}

/**
 * 把外部工具描述翻译成内核的 `ToolDefinition`。
 *
 * 参数校验**不在内核做**：外部工具的参数 schema 由宿主定义，宿主自己校验更靠谱
 * （它的数据模型是宿主的）。内核只做「必须是对象」的最低限度检查。
 */
export function externalToolDefinitions(
  specs: ExternalToolSpec[],
  transport: ExternalToolTransport,
): ToolDefinition[] {
  return specs.map((spec) => ({
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters ?? { type: "object", properties: {} },
    /*
     * 默认拒绝（P0-B2'）：宿主漏填 `requiresApproval`（HTTP JSON 无类型约束）也按
     * 「需要审批」处理 —— 与内置工具及 MCP 路径同一安全方向。只有显式 false 才免批；
     * `readOnly` / `parallelSafe` 缺省为 false 本来就是安全方向，不要一起反向改。
     */
    requiresApproval: spec.requiresApproval !== false,
    readOnly: spec.readOnly === true,
    parallelSafe: spec.parallelSafe ?? spec.readOnly === true,
    autoApproveInAcceptEdits: spec.autoApproveInAcceptEdits === true,
    source: "external" as const,
    parse(input: unknown): Record<string, unknown> {
      return input && typeof input === "object" && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    },
    async invoke(
      args: Record<string, unknown>,
    ): Promise<ToolResult> {
      try {
        const result = await transport.invoke(spec.name, args);
        return {
          content: result.content,
          ...(result.isError ? { isError: true } : {}),
        };
      } catch (error) {
        // 宿主不可达 / 执行抛错 → 结构化回传给模型，而不是让它看到一句空错误。
        return {
          content: JSON.stringify({
            error: "external_tool_failed",
            tool: spec.name,
            message: error instanceof Error ? error.message : String(error),
          }),
          isError: true,
        };
      }
    },
  }));
}
