import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Inspector } from "../src/components/Inspector.js";
import type { Approval, ToolCatalogEntry } from "../src/lib/types.js";

describe("工作面板真实性", () => {
  it("不渲染未接线的子代理/交付物假空态", () => {
    render(
      <Inspector
        session={null}
        plan={null}
        approvals={[]}
        health={null}
        projectName={null}
        workspace={null}
        tasks={[]}
        tools={[]}
        activity={null}
        mode="workbench"
        onOpenView={vi.fn()}
        open={false}
        onClose={vi.fn()}
        onDecision={vi.fn()}
        onTaskStatus={vi.fn()}
      />,
    );

    // 子代理只作为「能力真值」的一行出现，不再是旧的子代理空态卡片。
    expect(screen.getByText("子代理")).toBeInTheDocument();
    expect(screen.queryByText("交付物")).toBeNull();
    expect(screen.queryByText("多代理编排尚未启用。")).toBeNull();
    expect(screen.queryByText("暂无产物；工具写入后会出现在这里。")).toBeNull();
    expect(screen.queryByText("无待处理")).toBeNull();
  });

  it("收到真实待审批列表时，右栏显示审批卡与待处理计数", () => {
    const approval: Approval = {
      id: "ap-1",
      sessionId: "s-1",
      runId: "r-1",
      toolCallId: "tc-1",
      toolName: "workspace_write",
      args: { path: "demo/hello.md" },
      status: "pending",
      createdAt: 0,
    };
    render(
      <Inspector
        session={null}
        plan={null}
        approvals={[approval]}
        health={null}
        projectName={null}
        workspace={null}
        tasks={[]}
        tools={[]}
        activity={null}
        mode="workbench"
        onOpenView={vi.fn()}
        open={false}
        onClose={vi.fn()}
        onDecision={vi.fn()}
        onTaskStatus={vi.fn()}
      />,
    );

    expect(screen.getByText("需要你确认")).toBeInTheDocument();
    expect(screen.getByText("写入文件")).toBeInTheDocument();
    expect(screen.getAllByText("1 项待处理").length).toBeGreaterThan(0);
  });

  it("按工具名与建卡模式查 modes 投影，把风险分级传给审批卡", () => {
    const approval: Approval = {
      id: "ap-2",
      sessionId: "s-1",
      runId: "r-1",
      toolCallId: "tc-2",
      toolName: "workspace_write",
      args: { path: "demo/hello.md" },
      status: "pending",
      createdAt: 0,
      permissionMode: "read-only",
    };
    const tool: ToolCatalogEntry = {
      name: "workspace_write",
      description: "write",
      requiresApproval: true,
      readOnly: false,
      parallelSafe: false,
      autoApproveInAcceptEdits: false,
      source: "builtin",
      modes: {
        ask: { visible: true, approvalRequired: true, blocked: false },
        "read-only": { visible: false, approvalRequired: true, blocked: true },
        plan: { visible: false, approvalRequired: true, blocked: true },
        acceptEdits: { visible: true, approvalRequired: false, blocked: false },
      },
    };
    const { container } = render(
      <Inspector
        session={null}
        plan={null}
        approvals={[approval]}
        health={null}
        projectName={null}
        workspace={null}
        tasks={[]}
        tools={[tool]}
        activity={null}
        mode="workbench"
        onOpenView={vi.fn()}
        open={false}
        onClose={vi.fn()}
        onDecision={vi.fn()}
        onTaskStatus={vi.fn()}
      />,
    );

    expect(
      container.querySelector(".approval-card")?.classList.contains("approval-risk-high"),
    ).toBe(true);
    expect(screen.getByText("该模式禁止执行")).toBeInTheDocument();
  });

  it("工具名查不到 modes 时降级为现状外观，不误判风险", () => {
    const approval: Approval = {
      id: "ap-3",
      sessionId: "s-1",
      runId: "r-1",
      toolCallId: "tc-3",
      toolName: "mcp_unknown_tool",
      args: {},
      status: "pending",
      createdAt: 0,
      permissionMode: "ask",
    };
    const { container } = render(
      <Inspector
        session={null}
        plan={null}
        approvals={[approval]}
        health={null}
        projectName={null}
        workspace={null}
        tasks={[]}
        tools={[]}
        activity={null}
        mode="workbench"
        onOpenView={vi.fn()}
        open={false}
        onClose={vi.fn()}
        onDecision={vi.fn()}
        onTaskStatus={vi.fn()}
      />,
    );

    const card = container.querySelector(".approval-card");
    expect(card?.classList.contains("approval-risk-high")).toBe(false);
    expect(card?.classList.contains("approval-risk-low")).toBe(false);
  });

  it("能力真值从 health/tools 派生：本机命令/子代理/Worktree/MCP 可用", () => {
    const tool = (name: string): ToolCatalogEntry => ({
      name,
      description: name,
      requiresApproval: true,
      readOnly: false,
      parallelSafe: false,
      autoApproveInAcceptEdits: false,
      source: "builtin",
      modes: {},
    });
    render(
      <Inspector
        session={null}
        plan={null}
        approvals={[]}
        health={{
          name: "prism-agent",
          version: "0.1.0",
          model: { name: "fake", demo: true },
          defaultModel: "fake",
          models: [{ name: "fake", demo: true }],
          workspace: "demo",
          uptimeMs: 1,
          shell: { enabled: true },
        }}
        projectName={null}
        workspace={null}
        tasks={[]}
        tools={[
          tool("shell_run"),
          tool("spawn_agent"),
          tool("git_worktree_add"),
          tool("mcp_database_query"),
        ]}
        activity={null}
        mode="workbench"
        onOpenView={vi.fn()}
        open={false}
        onClose={vi.fn()}
        onDecision={vi.fn()}
        onTaskStatus={vi.fn()}
      />,
    );

    const statusOf = (label: string) =>
      screen.getByText(label).parentElement?.querySelector("em")?.textContent;
    expect(statusOf("本机命令")).toBe("可用");
    expect(statusOf("子代理")).toBe("可用");
    expect(statusOf("Worktree")).toBe("可用");
    expect(statusOf("MCP")).toBe("1 个工具");
    expect(statusOf("联网检索")).toBe("未启用");
  });
});
