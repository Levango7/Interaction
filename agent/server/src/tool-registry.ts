import { z } from "zod";
import { planTool } from "./plan-tool.js";
import { workspaceTools } from "./workspace-tools.js";
import type { ToolContext, ToolDefinition, ToolResult } from "./types.js";

export class ToolRegistry {
  private readonly byName = new Map<string, ToolDefinition>();

  constructor(definitions: ToolDefinition[] = [...workspaceTools, planTool]) {
    for (const tool of definitions) this.byName.set(tool.name, tool);
  }

  list(): ToolDefinition[] {
    return [...this.byName.values()];
  }

  get(name: string): ToolDefinition | undefined {
    return this.byName.get(name);
  }

  async dispatch(
    name: string,
    rawArgs: unknown,
    ctx: ToolContext,
  ): Promise<ToolResult> {
    const tool = this.get(name);
    if (!tool) {
      return {
        content: JSON.stringify({ error: "unknown_tool", tool: name }),
        isError: true,
      };
    }
    try {
      const args = tool.parse(rawArgs);
      return await tool.invoke(args, ctx);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return {
          content: JSON.stringify({
            error: "invalid_arguments",
            tool: name,
            issues: error.issues.map((issue) => ({
              path: issue.path,
              message: issue.message,
            })),
          }),
          isError: true,
        };
      }
      return {
        content: JSON.stringify({
          error: "tool_failed",
          tool: name,
          message: error instanceof Error ? error.message : String(error),
        }),
        isError: true,
      };
    }
  }
}
