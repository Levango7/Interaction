/**
 * Agent 模式：编程 / 工作 / 设计。
 *
 * 三种模式共用同一内核（唯一 agent loop）；模式只做两件事：
 * 1. 消息携带 mode，内核在系统提示词后追加一段模式指令；
 * 2. 界面语义跟随模式（输入框占位、模式标记）。
 * 模式不落库、不复制执行器。
 */

export type AgentModeId = "code" | "work" | "design";

export const MODE_STORAGE_KEY = "prism.mode.v1";

export const AGENT_MODES: { id: AgentModeId; label: string; hint: string }[] = [
  { id: "code", label: "编程", hint: "改代码、跑测试、验证构建" },
  { id: "work", label: "工作", hint: "任务、资料与交付物" },
  { id: "design", label: "设计", hint: "界面结构、视觉与文案" },
];

export const DEFAULT_MODE: AgentModeId = "work";

export function isAgentMode(value: unknown): value is AgentModeId {
  return value === "code" || value === "work" || value === "design";
}

export function parseMode(raw: string | null): AgentModeId {
  if (!raw) return DEFAULT_MODE;
  return isAgentMode(raw) ? raw : DEFAULT_MODE;
}

export function loadMode(): AgentModeId {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_MODE;
    return parseMode(localStorage.getItem(MODE_STORAGE_KEY));
  } catch {
    return DEFAULT_MODE;
  }
}

export function saveMode(mode: AgentModeId): void {
  try {
    localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    /* 隐私模式：模式只对本次会话生效 */
  }
}

export function applyMode(
  mode: AgentModeId,
  root: HTMLElement = document.documentElement,
): void {
  root.dataset.agentMode = mode;
}

export function initMode(): AgentModeId {
  const mode = loadMode();
  applyMode(mode);
  return mode;
}

/** 输入框占位文案跟随模式（只影响提示，不改变内核行为）。 */
export function modePlaceholder(mode: AgentModeId): string {
  if (mode === "code") return "描述要修改的代码、要跑的命令或要验证的行为…";
  if (mode === "design") return "描述界面结构、视觉问题或设计目标…";
  return "描述任务，或引用当前工作区文件…";
}
