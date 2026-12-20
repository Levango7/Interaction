/**
 * MCP 工具适配器（PR-013）。
 *
 * 把 MCP server 的工具包装成内核 ToolDefinition
 * （source: "mcp"），让 MCP 工具与内置工具走同一套
 * 分发/审批/错误码契约。
 */
import { z } from "zod";
import type {
  ExternalToolSpec,
  ToolContext,
  ToolDefinition,
  ToolResult,
} from "./types.js";
import type { McpClient } from "./mcp-client.js";

/**
 * 由 MCP 工具 schema 生成一个宽松 zod 校验：
 * 只要求传入对象；字段级校验交给 MCP server。
 */
function looseSchema(): z.ZodType<Record<string, unknown>> {
  return z.record(z.string(), z.unknown());
}

export function mcpToolDefinitions(
  client: McpClient,
  specs: ExternalToolSpec[],
  serverName: string,
): ToolDefinition[] {
  return specs.map((spec) => ({
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    requiresApproval: true,
    readOnly: false,
    source: "mcp",
    parse(input: unknown) {
      return looseSchema().parse(input);
    },
    async invoke(
      args: Record<string, unknown>,
      _ctx: ToolContext,
    ): Promise<ToolResult> {
      try {
        const result = await client.callTool(spec.name, args, _ctx.signal);
        return {
          content: JSON.stringify(result),
        };
      } catch (error) {
        return {
          content: JSON.stringify({
            error: "tool_failed",
            tool: spec.name,
            server: serverName,
            message: error instanceof Error ? error.message : String(error),
          }),
          isError: true,
        };
      }
    },
  }));
}
