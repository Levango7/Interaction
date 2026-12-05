import type { ChatMessage } from "../lib/types.js";
import { prettyJson } from "../lib/format.js";
import { Icon, type IconName } from "./Icon.js";

const toolMeta: Record<string, { label: string; icon: IconName }> = {
  workspace_list: { label: "浏览工作区", icon: "folder" },
  workspace_read: { label: "读取文件", icon: "file" },
  workspace_write: { label: "写入文件", icon: "file" },
  plan_set: { label: "更新计划", icon: "layers" },
};

function summaryOf(name: string, parsed: unknown): string {
  const value = (parsed ?? {}) as Record<string, unknown>;
  if (value.error) {
    if (value.error === "approval_rejected") return "用户拒绝了这次工具调用";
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
  if (name === "plan_set") {
    return String(value.steps ?? 0) + " 个步骤";
  }
  return "工具返回结果";
}

export function ToolCard({ message }: { message: ChatMessage }) {
  let parsed: unknown = message.content;
  try {
    parsed = JSON.parse(message.content);
  } catch {
    parsed = message.content;
  }
  const isError =
    typeof parsed === "object" &&
    parsed !== null &&
    "error" in (parsed as Record<string, unknown>);
  const meta = toolMeta[message.toolName ?? ""] ?? {
    label: message.toolName ?? "工具",
    icon: "terminal" as IconName,
  };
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
