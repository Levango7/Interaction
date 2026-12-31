import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PlanPanel } from "../src/components/PlanPanel.js";
import { RightRail } from "../src/ui/RightRail.js";
import type { Plan } from "../src/lib/types.js";

const plan: Plan = {
  sessionId: "s1",
  updatedAt: 0,
  steps: [
    {
      id: "s1",
      title: "读取笔记",
      status: "done",
      doneWhen: "note.txt 内容被读取",
      evidence: [
        { toolCallId: "call_read", tool: "workspace_read", detail: "note.txt" },
      ],
    },
    { id: "s2", title: "空口完成", status: "done", evidenceMissing: true },
    { id: "s3", title: "待办", status: "pending" },
  ],
};

describe("计划步骤证据展示（STEP-1）", () => {
  it("PlanPanel 显示 done 步骤的证据工具名、完成条件与无证据提示", () => {
    render(<PlanPanel plan={plan} />);
    expect(screen.getByText("证据：workspace_read")).toBeInTheDocument();
    expect(screen.getByText("完成条件：note.txt 内容被读取")).toBeInTheDocument();
    expect(screen.getByText("未声明完成条件")).toBeInTheDocument();
    expect(screen.getByText("无工具证据（模型自称完成）")).toBeInTheDocument();
    expect(screen.getByText("读取笔记")).toBeInTheDocument();
  });

  it("RightRail 计划区显示证据详情与无证据提示", () => {
    render(
      <RightRail
        plan={plan}
        activity={null}
        running={false}
        approvals={[]}
        messages={[]}
        health={null}
        workspace={null}
        permissionMode="ask"
        effectivePermissionMode={null}
        onClose={vi.fn()}
        onViewApprovals={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/证据：workspace_read\(note\.txt\)/),
    ).toBeInTheDocument();
    expect(screen.getByText("完成条件：note.txt 内容被读取")).toBeInTheDocument();
    expect(screen.getByText("未声明完成条件")).toBeInTheDocument();
    expect(screen.getByText("无工具证据（模型自称完成）")).toBeInTheDocument();
  });
});
