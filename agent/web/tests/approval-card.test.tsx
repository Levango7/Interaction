import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApprovalCard } from "../src/components/ApprovalCard.js";
import type { Approval, PermissionMode } from "../src/lib/types.js";

function makeApproval(overrides: Partial<Approval> = {}): Approval {
  return {
    id: "a-1",
    sessionId: "s-1",
    runId: "run-1",
    toolCallId: "tc-1",
    toolName: "workspace_write",
    args: { path: "src/main.ts" },
    status: "pending",
    createdAt: 0,
    ...overrides,
  };
}

function renderCard(approval: Approval) {
  return render(<ApprovalCard approval={approval} onDecision={vi.fn()} />);
}

describe("审批卡：本次 run 生效模式", () => {
  it("acceptEdits 时显示徽标，且文案保留「命令仍审批」", () => {
    renderCard(makeApproval({ permissionMode: "acceptEdits" }));
    expect(
      screen.getByText("本次运行实际生效：编辑免批，命令仍审批"),
    ).toBeInTheDocument();
    expect(screen.getByText("需要审批")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "写入文件" })).toBeInTheDocument();
  });

  it.each([
    ["read-only", "写操作将被拒绝"],
    ["plan", "只出计划，不执行工具"],
  ] as const)("%s 时徽标文案与共享口径一致", (mode, note) => {
    renderCard(makeApproval({ permissionMode: mode }));
    expect(screen.getByText("本次运行实际生效：" + note)).toBeInTheDocument();
  });

  it("ask 是默认语义，不显示徽标", () => {
    renderCard(makeApproval({ permissionMode: "ask" }));
    expect(screen.queryByText(/本次运行实际生效/)).toBeNull();
  });

  it.each([
    ["老库缺字段", undefined],
    ["非法值", "chaos" as unknown as PermissionMode],
  ] as const)("%s 被守卫拦下，不显示徽标", (_label, mode) => {
    renderCard(makeApproval({ permissionMode: mode }));
    expect(screen.queryByText(/本次运行实际生效/)).toBeNull();
  });
});
