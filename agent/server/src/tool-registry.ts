import { z } from "zod";
import { planTool } from "./plan-tool.js";
import { workspaceTools } from "./workspace-tools.js";
import { externalToolDefinitions } from "./external-tools.js";
import type {
  ExternalToolSpec,
  ExternalToolTransport,
  ToolContext,
  ToolDefinition,
  ToolResult,
} from "./types.js";

export class ToolRegistry {
  private readonly byName = new Map<string, ToolDefinition>();
  private external: ToolDefinition[] = [];

  constructor(definitions: ToolDefinition[] = [...workspaceTools, planTool]) {
    for (const tool of definitions) this.byName.set(tool.name, tool);
  }

  /**
   * 挂上宿主提供的外部工具。
   *
   * 外部工具**不进 `byName`**：它们会随宿主状态变化（工坊页面加载完才有场景工具），
   * 用独立数组保存并覆盖同名项，避免「一次注册、永久占用」导致宿主换掉后仍调旧的。
   */
  setExternal(
    specs: ExternalToolSpec[],
    transport: ExternalToolTransport | null,
  ): void {
    this.external = transport ? externalToolDefinitions(specs, transport) : [];
  }

  list(): ToolDefinition[] {
    const externalNames = new Set(this.external.map((tool) => tool.name));
    const builtin = [...this.byName.values()].filter(
      (tool) => !externalNames.has(tool.name),
    );
    return [...builtin, ...this.external];
  }

  get(name: string): ToolDefinition | undefined {
    return this.external.find((tool) => tool.name === name) ?? this.byName.get(name);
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
