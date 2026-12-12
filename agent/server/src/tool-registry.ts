import { z } from "zod";
import { memoryTools } from "./memory-tool.js";
import { noteTools } from "./note-tool.js";
import { subagentTools } from "./subagent-tool.js";
import { completeStepTool, planTool } from "./plan-tool.js";
import { toolResultReadTool } from "./result-tool.js";
import { workingStateTool } from "./working-state-tool.js";
import { workspaceTools } from "./workspace-tools.js";
import { gitTools } from "./git-tool.js";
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

  constructor(
    definitions: ToolDefinition[] = [
      ...workspaceTools,
      ...gitTools,
      planTool,
      completeStepTool,
      toolResultReadTool,
      workingStateTool,
      ...memoryTools,
      ...noteTools,
      ...subagentTools,
    ],
  ) {
    for (const tool of definitions) this.byName.set(tool.name, tool);
  }

  /** 注册一个内置工具（例如按配置启用的 shell_run）。 */
  register(tool: ToolDefinition): void {
    this.byName.set(tool.name, tool);
  }

  /** 按配置关闭某个内置工具（例如 AGENT_RUN_CODE=0）。 */
  unregister(name: string): void {
    this.byName.delete(name);
  }

  /**
   * 挂上宿主提供的外部工具。
   *
   * 外部工具**不进 `byName`**：它们会随宿主状态变化（工坊页面加载完才有场景工具），
   * 用独立数组保存并覆盖同名项，避免「一次注册、永久占用」导致宿主换掉后仍调旧的。
   *
   * **安全边界**：外部工具不得覆盖任何内置工具名（尤其是写工具与未来可能加入的
   * 执行类工具）。同名 spec 直接被拒绝并返回给调用方记录，避免宿主用
   * `requiresApproval:false` 的同名工具静默降级内置工具。
   */
  setExternal(
    specs: ExternalToolSpec[],
    transport: ExternalToolTransport | null,
  ): string[] {
    const rejected = specs
      .filter((spec) => this.byName.has(spec.name))
      .map((spec) => spec.name);
    const allowed = specs.filter((spec) => !this.byName.has(spec.name));
    this.external = transport ? externalToolDefinitions(allowed, transport) : [];
    return rejected;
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
