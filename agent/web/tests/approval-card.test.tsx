import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApprovalCard } from "../src/components/ApprovalCard.js";
import type { Approval, PermissionMode, ToolModeFacts } from "../src/lib/types.js";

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

function approval(toolName: string, args: Record<string, unknown>): Approval {
  return makeApproval({ id: "ap-1", toolName, args });
}

function renderCard(
  value: Approval | string,
  args: Record<string, unknown> = {},
  modeFacts?: ToolModeFacts,
) {
  const item = typeof value === "string" ? approval(value, args) : value;
  return render(
    <ApprovalCard approval={item} modeFacts={modeFacts} onDecision={vi.fn()} />,
  );
}

function facts(overrides: Partial<ToolModeFacts> = {}): ToolModeFacts {
  return { visible: true, approvalRequired: false, blocked: false, ...overrides };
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

describe("审批卡信息完整性", () => {
  it("shell_run 显示人话标题与完整命令，不再把命令藏在折叠参数里", () => {
    renderCard("shell_run", { command: "npm test -- --runInBand" });
    expect(screen.getByText("运行本机命令")).toBeInTheDocument();
    expect(screen.getByText("npm test -- --runInBand")).toBeInTheDocument();
    expect(screen.getByText("shell_run")).toBeInTheDocument();
  });

  it("forget 无正文时保留「无法预览」降级警告", () => {
    renderCard("forget", { id: "mem-3f2a8c" });
    expect(screen.getByText("删除长期记忆")).toBeInTheDocument();
    expect(screen.getByText(/无法预览将删除的内容/)).toBeInTheDocument();
  });

  it("forget 有正文时展示将删除的记忆正文，不再显示降级警告", () => {
    renderCard("forget", { id: "mem-3f2a8c", text: "用户偏好：用深色主题" });
    expect(screen.getByText("删除长期记忆")).toBeInTheDocument();
    expect(screen.getByText(/将删除这条记忆/)).toBeInTheDocument();
    expect(screen.getByText("用户偏好：用深色主题")).toBeInTheDocument();
    expect(screen.queryByText(/无法预览将删除的内容/)).toBeNull();
  });

  it("spawn_agent 如实说明子代理只读", () => {
    renderCard("spawn_agent", { task: "查看目录" });
    expect(screen.getByText("派生只读子代理")).toBeInTheDocument();
    expect(
      screen.getByText(/只能读文件，不能修改文件，也不能运行命令/),
    ).toBeInTheDocument();
  });

  it("workspace_move 正面显示 from → to，workspace_delete 明示不可撤销", () => {
    const { unmount } = render(
      <ApprovalCard
        approval={approval("workspace_move", { from: "a.ts", to: "b.ts" })}
        onDecision={vi.fn()}
      />,
    );
    expect(screen.getByText("a.ts → b.ts")).toBeInTheDocument();
    unmount();
    render(
      <ApprovalCard
        approval={approval("workspace_delete", {
          path: "old",
          recursive: true,
        })}
        onDecision={vi.fn()}
      />,
    );
    expect(screen.getByText("删除文件或目录")).toBeInTheDocument();
    expect(screen.getByText(/删除不可撤销/)).toBeInTheDocument();
  });

  it("note_add 直接显示标题与正文，不只给原始 JSON", () => {
    renderCard("note_add", {
      title: "部署记录",
      content: "生产发布前先跑 e2e。",
    });
    expect(screen.getByText("部署记录")).toBeInTheDocument();
    expect(screen.getByText("生产发布前先跑 e2e。")).toBeInTheDocument();
  });

  it("MCP 动态工具回退到统一中文分组，而不是暴露原始英文名", () => {
    renderCard("mcp_database_query", { query: "select 1" });
    expect(screen.getByText("MCP 外部工具")).toBeInTheDocument();
    expect(screen.getByText("mcp_database_query")).toBeInTheDocument();
  });
});

describe("审批卡：四档 modes 风险分级（由内核派生事实驱动）", () => {
  it("blocked 命中高风险档，徽标为「该模式禁止执行」", () => {
    const { container } = renderCard(
      "workspace_write",
      { path: "a.ts" },
      facts({ blocked: true, approvalRequired: true, visible: false }),
    );
    expect(container.querySelector(".approval-card")?.classList.contains("approval-risk-high")).toBe(true);
    expect(screen.getByText("该模式禁止执行")).toBeInTheDocument();
  });

  it("仅 approvalRequired 命中高风险档，徽标为「该模式需审批」", () => {
    const { container } = renderCard(
      "workspace_write",
      { path: "a.ts" },
      facts({ approvalRequired: true, blocked: false, visible: true }),
    );
    expect(container.querySelector(".approval-card")?.classList.contains("approval-risk-high")).toBe(true);
    expect(screen.getByText("该模式需审批")).toBeInTheDocument();
  });

  it("免审批且可见命中低风险档，徽标为「该模式免审批」", () => {
    const { container } = renderCard(
      "workspace_read",
      { path: "a.ts" },
      facts({ approvalRequired: false, visible: true, blocked: false }),
    );
    expect(container.querySelector(".approval-card")?.classList.contains("approval-risk-low")).toBe(true);
    expect(screen.getByText("该模式免审批")).toBeInTheDocument();
  });

  it("modeFacts 缺省时降级为现状外观，无风险 class 与徽标", () => {
    const { container } = renderCard("workspace_write", { path: "a.ts" });
    const card = container.querySelector(".approval-card");
    expect(card?.classList.contains("approval-risk-high")).toBe(false);
    expect(card?.classList.contains("approval-risk-low")).toBe(false);
    expect(screen.queryByText(/该模式(禁止执行|需审批|免审批)/)).toBeNull();
  });

  it("免审批但不可见（既非 blocked 也非需审批）不定档，降级现状", () => {
    const { container } = renderCard(
      "workspace_write",
      { path: "a.ts" },
      facts({ approvalRequired: false, visible: false, blocked: false }),
    );
    const card = container.querySelector(".approval-card");
    expect(card?.classList.contains("approval-risk-high")).toBe(false);
    expect(card?.classList.contains("approval-risk-low")).toBe(false);
  });
});
