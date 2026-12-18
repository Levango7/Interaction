import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Inspector } from "../src/components/Inspector.js";
import type { Approval } from "../src/lib/types.js";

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

    expect(screen.queryByText("子代理")).toBeNull();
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
});
