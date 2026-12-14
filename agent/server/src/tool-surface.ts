import type { AgentMode } from "./prompts.js";
import type { ToolDefinition } from "./types.js";

/**
 * 模式工具面：同一个内核，按 agent mode 裁掉语义上不该出现的工具。
 *
 * 这里刻意用**排除集**而不是允许集：宿主会通过 `register` / MCP / 场景包
 * 动态挂工具，允许集会把这些新工具静默藏掉；排除集只点名确定不需要的
 * 内置工具，未知名字（外部工具）默认保持可见。
 *
 * 裁剪只影响模型"看得到什么"和"能不能调用"，不改变审批语义：
 * 写工具仍需审批，plan / read-only 的只读闸门照旧在内核里二次判定。
 */
const GIT_WORKTREE_TOOLS = [
  "git_worktree_add",
  "git_worktree_list",
  "git_worktree_remove",
] as const;

const MEMORY_TOOLS = ["remember", "recall", "forget"] as const;

const NOTE_TOOLS = ["note_add", "note_search"] as const;

const SUBAGENT_TOOLS = ["spawn_agent", "spawn_agents_parallel"] as const;

/**
 * code：仓库修改。保留 git worktree、shell、run_code、子代理与联网查资料；
 * 个人记忆/笔记不是代码任务的权威状态，用 state_update + 工作区文件即可。
 */
const CODE_HIDDEN = new Set<string>([...MEMORY_TOOLS, ...NOTE_TOOLS]);

/**
 * work：知识与交付物。保留记忆、笔记、联网、子代理与只读 run_code；
 * git worktree 是代码仓专用能力，shell 命令属于 code 模式（work 用 run_code 做只读分析）。
 */
const WORK_HIDDEN = new Set<string>([...GIT_WORKTREE_TOOLS, "shell_run"]);

/**
 * design：界面与体验。保留工作区读写、plan、state、笔记与联网；
 * 不提供 git / 长期记忆 / 子代理 / 命令执行，避免设计任务被仓库或执行面带偏。
 */
const DESIGN_HIDDEN = new Set<string>([
  ...GIT_WORKTREE_TOOLS,
  ...MEMORY_TOOLS,
  ...SUBAGENT_TOOLS,
  "shell_run",
  "run_code",
]);

export const MODE_HIDDEN_TOOLS: Record<AgentMode, ReadonlySet<string>> = {
  code: CODE_HIDDEN,
  work: WORK_HIDDEN,
  design: DESIGN_HIDDEN,
};

/** 该工具名在当前模式下是否可用（未知/外部工具默认可用）。 */
export function toolVisibleInAgentMode(name: string, mode: AgentMode): boolean {
  return !MODE_HIDDEN_TOOLS[mode].has(name);
}

/** 过滤发给模型的工具表；权限模式过滤由调用方继续叠加。 */
export function visibleToolsForAgentMode(
  tools: ToolDefinition[],
  mode: AgentMode,
): ToolDefinition[] {
  return tools.filter((tool) => toolVisibleInAgentMode(tool.name, mode));
}
