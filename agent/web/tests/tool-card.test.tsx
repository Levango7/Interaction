import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ToolCard } from "../src/components/ToolCard.js";
import type { ChatMessage } from "../src/lib/types.js";

function toolMessage(toolName: string, content: unknown): ChatMessage {
  return {
    id: "m-1",
    sessionId: "s-1",
    seq: 1,
    role: "tool",
    toolName,
    content: typeof content === "string" ? content : JSON.stringify(content),
    createdAt: 0,
  };
}

describe("工具结果卡", () => {
  it("recall 显示中文标题和命中条数，而不是英文原名与泛化文案", () => {
    render(
      <ToolCard
        message={toolMessage("recall", {
          ok: true,
          count: 2,
          hits: [{ id: "mem-1" }, { id: "mem-2" }],
        })}
      />,
    );
    expect(screen.getByText("检索长期记忆")).toBeInTheDocument();
    expect(screen.getByText("找到 2 条记忆")).toBeInTheDocument();
  });

  it("shell_run 显示退出码", () => {
    render(
      <ToolCard
        message={toolMessage("shell_run", { ok: true, exitCode: 0, stdout: "ok" })}
      />,
    );
    expect(screen.getByText("运行本机命令")).toBeInTheDocument();
    expect(screen.getByText("退出码 0")).toBeInTheDocument();
  });

  it("workspace_edit 用真实 replaced 字段显示替换处数", () => {
    render(
      <ToolCard
        message={toolMessage("workspace_edit", {
          path: "src/app.ts",
          replaced: 3,
          edited: true,
        })}
      />,
    );
    expect(screen.getByText("已更新 src/app.ts · 3 处")).toBeInTheDocument();
  });

  it("MCP 动态工具使用统一中文分组", () => {
    render(
      <ToolCard
        message={toolMessage("mcp_database_query", { ok: true, rows: 1 })}
      />,
    );
    expect(screen.getByText("MCP 外部工具")).toBeInTheDocument();
    expect(screen.getByText("外部工具返回结果")).toBeInTheDocument();
  });
});
