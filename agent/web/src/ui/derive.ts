import type { ChatMessage, Plan, PlanStep } from "../lib/types.js";
import type { IconName } from "../components/Icon.js";

export type TimelineBlock =
  | { kind: "user" | "assistant"; key: string; message: ChatMessage }
  | { kind: "tools"; key: string; messages: ChatMessage[] };

/** Keep user/assistant messages readable while folding consecutive tool results into one work log. */
export function groupTimeline(messages: ChatMessage[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = [];
  let index = 0;
  while (index < messages.length) {
    const message = messages[index];
    if (!message || message.role === "system") {
      index += 1;
      continue;
    }
    if (message.role === "tool") {
      const tools: ChatMessage[] = [];
      while (index < messages.length && messages[index]?.role === "tool") {
        tools.push(messages[index] as ChatMessage);
        index += 1;
      }
      blocks.push({ kind: "tools", key: tools[0]?.id ?? "tools", messages: tools });
      continue;
    }
    blocks.push({
      kind: message.role === "user" ? "user" : "assistant",
      key: message.id,
      message,
    });
    index += 1;
  }
  return blocks;
}

const toolMeta: Record<string, { label: string; icon: IconName }> = {
  workspace_list: { label: "浏览文件夹", icon: "folder" },
  workspace_read: { label: "读取文件", icon: "file" },
  workspace_write: { label: "写入文件", icon: "file" },
  workspace_edit: { label: "编辑文件", icon: "edit" },
  workspace_move: { label: "移动文件", icon: "folder" },
  workspace_delete: { label: "删除文件", icon: "trash" },
  workspace_grep: { label: "搜索文件", icon: "search" },
  plan_set: { label: "更新计划", icon: "layers" },
  complete_step: { label: "完成步骤", icon: "check" },
  tool_result_read: { label: "读取结果", icon: "file" },
  state_update: { label: "更新工作状态", icon: "layers" },
  shell_run: { label: "运行命令", icon: "terminal" },
  remember: { label: "记住", icon: "layers" },
  recall: { label: "回忆", icon: "search" },
  forget: { label: "删除记忆", icon: "trash" },
  note_add: { label: "保存笔记", icon: "file" },
  note_search: { label: "搜索笔记", icon: "search" },
  spawn_agent: { label: "只读辅助代理", icon: "user" },
  spawn_agents_parallel: { label: "并行只读辅助代理", icon: "user" },
  git_worktree_add: { label: "创建工作树", icon: "layers" },
  git_worktree_list: { label: "列出工作树", icon: "layers" },
  git_worktree_remove: { label: "移除工作树", icon: "trash" },
  web_search: { label: "搜索网页", icon: "globe" },
  web_fetch: { label: "读取网页", icon: "globe" },
  run_code: { label: "运行代码", icon: "terminal" },
};

export function toolMetaFor(name: string): { label: string; icon: IconName } {
  if (name.startsWith("mcp_")) return { label: "外部工具", icon: "globe" };
  return toolMeta[name] ?? { label: name || "操作", icon: "zap" };
}

export function parseToolContent(message: ChatMessage): unknown {
  try {
    return JSON.parse(message.content);
  } catch {
    return message.content;
  }
}

export function toolIsError(parsed: unknown): boolean {
  return (
    typeof parsed === "object" &&
    parsed !== null &&
    "error" in (parsed as Record<string, unknown>)
  );
}

export function toolSummary(name: string, parsed: unknown): string {
  const value = (parsed ?? {}) as Record<string, unknown>;
  if (value.error) {
    if (value.error === "approval_rejected") return "你拒绝了这次操作";
    if (value.error === "tool_result_unknown") return "运行已取消，结果未知";
    if (value.error === "run_cancelled") return "运行已取消，未执行";
    if (value.error === "unknown_tool") return "没有找到这个工具";
    if (value.error === "invalid_arguments") return "参数不完整";
    return String(value.message ?? value.error);
  }
  if (name === "workspace_write") {
    return "已写入 " + String(value.path ?? "") + " · " + String(value.bytes ?? 0) + " 字节";
  }
  if (name === "workspace_read") {
    return String(value.path ?? "") + " · " + String(value.bytes ?? 0) + " 字节";
  }
  if (name === "workspace_list") {
    return String(Array.isArray(value.entries) ? value.entries.length : 0) + " 个条目";
  }
  if (name === "workspace_grep") {
    return (
      String(Array.isArray(value.matches) ? value.matches.length : 0) +
      " 个匹配" +
      (value.truncated ? " · 已截断" : "")
    );
  }
  if (name === "workspace_edit") {
    return (
      "已更新 " +
      String(value.path ?? "") +
      " · " +
      String(value.replaced ?? value.replacements ?? 1) +
      " 处"
    );
  }
  if (name === "workspace_move") return `${String(value.from ?? "")} → ${String(value.to ?? "")}`;
  if (name === "workspace_delete") return "已删除 " + String(value.path ?? "");
  if (name === "plan_set") return String(value.steps ?? 0) + " 个步骤";
  if (name === "complete_step") return "计划步骤已更新";
  if (name === "shell_run") {
    return value.exitCode === undefined ? "命令已执行" : "退出码 " + String(value.exitCode);
  }
  if (name === "recall") return "找到 " + String(Array.isArray(value.hits) ? value.hits.length : 0) + " 条记忆";
  if (name === "remember") return "已写入长期记忆";
  if (name === "forget") return "已删除长期记忆";
  if (name === "note_add") return "已保存笔记";
  if (name === "note_search") return "已搜索笔记";
  if (name === "spawn_agent") return "只读辅助代理已结束";
  if (name === "spawn_agents_parallel") return String(value.count ?? 0) + " 个只读辅助代理已结束";
  if (name.startsWith("mcp_")) return "外部工具已返回结果";
  return "操作已完成";
}

export interface FileTouch {
  path: string;
  action: "修改" | "删除" | "移动";
}

/** File changes are reconstructed only from completed tool results already in the transcript. */
export function deriveFileTouches(messages: ChatMessage[]): FileTouch[] {
  const byPath = new Map<string, FileTouch>();
  for (const message of messages) {
    if (message.role !== "tool" || !message.toolName) continue;
    const parsed = parseToolContent(message);
    if (toolIsError(parsed)) continue;
    const value = (parsed ?? {}) as Record<string, unknown>;
    let touch: FileTouch | null = null;
    if (message.toolName === "workspace_write" || message.toolName === "workspace_edit") {
      if (typeof value.path === "string") {
        touch = { path: value.path.replace(/\\/g, "/"), action: "修改" };
      }
    } else if (message.toolName === "workspace_delete") {
      if (typeof value.path === "string") {
        touch = { path: value.path.replace(/\\/g, "/"), action: "删除" };
      }
    } else if (message.toolName === "workspace_move" && typeof value.to === "string") {
      touch = { path: value.to.replace(/\\/g, "/"), action: "移动" };
    }
    if (touch) {
      byPath.delete(touch.path);
      byPath.set(touch.path, touch);
    }
  }
  return [...byPath.values()].reverse();
}

export interface PlanProgress {
  total: number;
  done: number;
  failed: number;
  percent: number;
  current: PlanStep | null;
}

export function planProgress(plan: Plan | null): PlanProgress {
  const steps = plan?.steps ?? [];
  const done = steps.filter((step) => step.status === "done").length;
  const failed = steps.filter((step) => step.status === "failed").length;
  const current = steps.find((step) => step.status === "running") ?? null;
  const total = steps.length;
  return {
    total,
    done,
    failed,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
    current,
  };
}

export const PERMISSION_LABELS = {
  ask: "每次询问",
  "read-only": "只读",
  plan: "先给计划",
  acceptEdits: "自动改文件",
} as const;
