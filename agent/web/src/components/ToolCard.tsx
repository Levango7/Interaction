import type { ChatMessage } from "../lib/types.js";
import { prettyJson } from "../lib/format.js";
import { Icon, type IconName } from "./Icon.js";

const toolMeta: Record<string, { label: string; icon: IconName }> = {
  workspace_list: { label: "浏览工作区", icon: "folder" },
  workspace_read: { label: "读取文件", icon: "file" },
  workspace_write: { label: "写入文件", icon: "file" },
  workspace_edit: { label: "精确编辑文件", icon: "edit" },
  workspace_move: { label: "移动文件", icon: "folder" },
  workspace_delete: { label: "删除文件", icon: "trash" },
  workspace_grep: { label: "搜索工作区", icon: "search" },
  plan_set: { label: "更新计划", icon: "layers" },
  complete_step: { label: "完成计划步骤", icon: "check" },
  tool_result_read: { label: "读取工具结果", icon: "file" },
  state_update: { label: "更新工作状态", icon: "layers" },
  shell_run: { label: "运行本机命令", icon: "terminal" },
  remember: { label: "写入长期记忆", icon: "layers" },
  recall: { label: "检索长期记忆", icon: "search" },
  forget: { label: "删除长期记忆", icon: "trash" },
  note_add: { label: "保存笔记", icon: "file" },
  note_search: { label: "搜索笔记", icon: "search" },
  spawn_agent: { label: "派生只读子代理", icon: "user" },
  spawn_agents_parallel: { label: "并行派生只读子代理", icon: "user" },
  git_worktree_add: { label: "创建工作树", icon: "layers" },
  git_worktree_list: { label: "列出工作树", icon: "layers" },
  git_worktree_remove: { label: "移除工作树", icon: "trash" },
  web_search: { label: "检索网页", icon: "globe" },
  web_fetch: { label: "读取网页", icon: "globe" },
  run_code: { label: "运行沙盒代码", icon: "terminal" },
};

function toolMetaFor(name: string): { label: string; icon: IconName } {
  if (name.startsWith("mcp_")) return { label: "MCP 外部工具", icon: "globe" };
  return toolMeta[name] ?? { label: name || "工具", icon: "terminal" };
}

function summaryOf(name: string, parsed: unknown): string {
  const value = (parsed ?? {}) as Record<string, unknown>;
  if (value.error) {
    if (value.error === "approval_rejected") return "用户拒绝了这次工具调用";
    if (value.error === "tool_result_unknown") {
      return "工具已发起但运行被取消，结果未知；请先检查工作区";
    }
    if (value.error === "run_cancelled") return "运行已取消，工具未执行";
    if (value.error === "unknown_tool") return "未知工具：" + String(value.tool ?? "");
    if (value.error === "invalid_arguments") return "工具参数不合法";
    return String(value.message ?? value.error);
  }
  if (name === "workspace_write") {
    return "已写入 " + String(value.path ?? "") + " · " + String(value.bytes ?? 0) + " bytes";
  }
  if (name === "workspace_read") {
    return String(value.path ?? "") + " · " + String(value.bytes ?? 0) + " bytes";
  }
  if (name === "workspace_list") {
    const entries = Array.isArray(value.entries) ? value.entries.length : 0;
    return String(entries) + " 个条目";
  }
  if (name === "workspace_grep") {
    const matches = Array.isArray(value.matches) ? value.matches.length : 0;
    return String(matches) + " 个匹配" + (value.truncated ? " · 已截断" : "");
  }
  if (name === "workspace_edit") {
    return "已更新 " + String(value.path ?? "") + " · " + String(value.replaced ?? value.replacements ?? 1) + " 处";
  }
  if (name === "workspace_move") {
    return String(value.from ?? "") + " → " + String(value.to ?? "");
  }
  if (name === "workspace_delete") {
    return "已删除 " + String(value.path ?? "");
  }
  if (name === "plan_set") {
    return String(value.steps ?? 0) + " 个步骤";
  }
  if (name === "complete_step") {
    const step = (value.step ?? {}) as Record<string, unknown>;
    return "步骤 " + String(step.id ?? "") + " 已更新";
  }
  if (name === "shell_run") {
    const code = value.exitCode;
    if (code !== undefined) return "退出码 " + String(code);
    return "命令已执行";
  }
  if (name === "recall") {
    const hits = Array.isArray(value.hits) ? value.hits.length : 0;
    return "找到 " + String(hits) + " 条记忆";
  }
  if (name === "remember") return "已写入长期记忆";
  if (name === "forget") return "已删除长期记忆";
  if (name === "note_add") return "已保存笔记";
  if (name === "note_search") {
    const notes = Array.isArray(value.hits)
      ? value.hits.length
      : Number(value.count ?? 0);
    return "找到 " + String(notes) + " 条笔记";
  }
  if (name === "spawn_agent") return "只读子代理已结束";
  if (name === "spawn_agents_parallel") {
    return String(value.count ?? 0) + " 个只读子代理已结束";
  }
  if (name === "git_worktree_list") {
    const worktrees = Array.isArray(value.worktrees) ? value.worktrees.length : 0;
    return String(worktrees) + " 个工作树";
  }
  if (name === "state_update") return "工作状态已更新";
  if (name === "git_worktree_add") return "工作树已创建";
  if (name === "git_worktree_remove") return "工作树已移除";
  if (name.startsWith("mcp_")) return "外部工具返回结果";
  return "工具返回结果";
}

export function ToolCard({ message }: { message: ChatMessage }) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(message.content);
  } catch {
    parsed = message.content;
  }
  const isError =
    typeof parsed === "object" &&
    parsed !== null &&
    "error" in (parsed as Record<string, unknown>);
  const meta = toolMetaFor(message.toolName ?? "");
  const compact = message.content.length > 1800
    ? message.content.slice(0, 1800) + "\n… (truncated in UI)"
    : typeof parsed === "string"
      ? parsed
      : prettyJson(parsed);

  return (
    <article className={"tool-card" + (isError ? " is-error" : "")}>
      <header>
        <span className="tool-icon">
          <Icon name={meta.icon} size={15} />
        </span>
        <div className="tool-heading">
          <span className="tool-label">{meta.label}</span>
          <span className="tool-name">{message.toolName}</span>
        </div>
        <span className={"tool-state" + (isError ? " is-error" : "")}>
          {isError ? "失败" : "完成"}
        </span>
      </header>
      <p className="tool-summary">{summaryOf(message.toolName ?? "", parsed)}</p>
      <details className="tool-detail">
        <summary>查看结果</summary>
        <pre>{compact}</pre>
      </details>
    </article>
  );
}
