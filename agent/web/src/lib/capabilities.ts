import type { Health, ToolCatalogEntry } from "./types.js";

/**
 * 能力真值：从内核的 /api/health 与 /api/tools 派生，前端不再各自硬编码
 * 「可用/未接入」状态。Settings/Inspector/FunctionPanel 共用这一份事实。
 */
export interface Capabilities {
  shell: boolean;
  hooks: boolean;
  subagent: boolean;
  worktree: boolean;
  memory: boolean;
  webSearch: boolean;
  mcpTools: string[];
}

export function deriveCapabilities(
  health: Health | null | undefined,
  tools: ReadonlyArray<Pick<ToolCatalogEntry, "name">>,
): Capabilities {
  const names = new Set(tools.map((tool) => tool.name));
  return {
    /* health.shell.enabled 与内核是否注册 shell_run 同源（都由执行器配置决定）。 */
    shell: health?.shell?.enabled === true,
    /* 钩子由 AGENT_HOOKS 配置；health.hooks.enabled 来自内核 /api/health。 */
    hooks: health?.hooks?.enabled === true,
    subagent: names.has("spawn_agent") || names.has("spawn_agents_parallel"),
    worktree: names.has("git_worktree_add"),
    memory: names.has("remember") || names.has("recall"),
    webSearch: names.has("web_search") || names.has("web_fetch"),
    mcpTools: tools
      .map((tool) => tool.name)
      .filter((name) => name.startsWith("mcp_")),
  };
}
