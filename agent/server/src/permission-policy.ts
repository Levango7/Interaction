import { PERMISSION_MODES, type PermissionMode, type ToolDefinition } from "./types.js";

/** 边界校验用：外部输入 / 持久化读取都走这里，非法值一律不当作有效模式。 */
export function isPermissionMode(value: unknown): value is PermissionMode {
  return typeof value === "string" && PERMISSION_MODES.includes(value as PermissionMode);
}

/**
 * 发给模型的工具表。plan / read-only 只给只读工具（含 plan_set），从源头
 * 让模型"看不到"写工具；其余模式维持全量。判据统一用 readOnly，不硬编码工具名。
 */
export function visibleToolsForMode(
  tools: ToolDefinition[],
  mode: PermissionMode,
): ToolDefinition[] {
  return mode === "plan" || mode === "read-only"
    ? tools.filter((tool) => tool.readOnly === true)
    : tools;
}

/**
 * 是否需要用户审批。默认拒绝（requiresApproval 为真就保留审批），
 * 只有 acceptEdits + 工具显式声明 autoApproveInAcceptEdits 才放行。
 * 命令执行类工具不声明该位，因此 shell_run 在任何模式下都必批。
 */
export function approvalRequiredForMode(
  tool: ToolDefinition,
  mode: PermissionMode,
): boolean {
  if (!tool.requiresApproval) return false;
  if (mode === "acceptEdits" && tool.autoApproveInAcceptEdits === true) return false;
  return true;
}

/**
 * 该工具调用是否被当前模式禁止执行。plan / read-only 都不执行非只读工具，
 * 但错误口径不同（plan 说"只出计划不执行"，read-only 说"只读模式"），
 * 因此这里只判定，文案与审计由内核按模式分别给出。
 */
export function executionBlockedByMode(
  tool: ToolDefinition,
  mode: PermissionMode,
): boolean {
  return (mode === "plan" || mode === "read-only") && tool.readOnly !== true;
}
