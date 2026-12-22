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

  it("complete_step / note_search / state_update 按真实 payload 显示摘要", () => {
    const { unmount } = render(
      <ToolCard
        message={toolMessage("complete_step", {
          ok: true,
          step: { id: "step-2", title: "写文件", status: "done" },
        })}
      />,
    );
    expect(screen.getByText("完成计划步骤")).toBeInTheDocument();
    expect(screen.getByText("步骤 step-2 已更新")).toBeInTheDocument();
    unmount();

    const second = render(
      <ToolCard
        message={toolMessage("note_search", {
          ok: true,
          count: 2,
          hits: [{ id: "n-1" }, { id: "n-2" }],
        })}
      />,
    );
    expect(screen.getByText("找到 2 条笔记")).toBeInTheDocument();
    second.unmount();

    render(
      <ToolCard
        message={toolMessage("state_update", { ok: true, state: {} })}
      />,
    );
    expect(screen.getByText("更新工作状态")).toBeInTheDocument();
    expect(screen.getByText("工作状态已更新")).toBeInTheDocument();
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

  it("取消后结果未知与未执行给不同中文文案", () => {
    const unknown = render(
      <ToolCard
        message={toolMessage("shell_run", {
          error: "tool_result_unknown",
          reason: "run_cancelled_while_running",
        })}
      />,
    );
    expect(
      screen.getByText("工具已发起但运行被取消，结果未知；请先检查工作区"),
    ).toBeInTheDocument();
    unknown.unmount();

    render(
      <ToolCard message={toolMessage("workspace_write", { error: "run_cancelled" })} />,
    );
    expect(screen.getByText("运行已取消，工具未执行")).toBeInTheDocument();
  });
});
