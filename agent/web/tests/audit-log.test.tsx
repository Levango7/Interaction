import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "../src/lib/types.js";
import { ApiError, getAuditEvents } from "../src/lib/api.js";
import {
  AuditLogPanel,
  auditKind,
  auditLabel,
  auditSummary,
} from "../src/ui/AuditLogPanel.js";

vi.mock("../src/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/api.js")>();
  return { ...actual, getAuditEvents: vi.fn() };
});
const mockedGetAuditEvents = vi.mocked(getAuditEvents);

function auditEvent(
  seq: number,
  payload: Record<string, unknown>,
  createdAt = 1_798_000_000_000 + seq * 1000,
): AgentEvent {
  return { seq, sessionId: "__audit__", type: "audit.log", payload, createdAt };
}

const events: AgentEvent[] = [
  auditEvent(11, {
    type: "export.created",
    sessions: 1,
    messages: 2,
    tasks: 3,
    memories: 4,
    notes: 5,
  }),
  auditEvent(12, {
    type: "workspace.root_external",
    name: "外部资料",
    root: "F:/outside",
  }),
  auditEvent(13, {
    type: "permission_mode.run_override",
    sessionId: "abcdefgh-1234-5678",
    runId: "run-1",
    permissionMode: "acceptEdits",
  }),
];

beforeEach(() => {
  mockedGetAuditEvents.mockReset();
});

describe("AuditLogPanel 安全审计", () => {
  it("加载审计事件并按 seq 倒序显示中文摘要与原始数据", async () => {
    mockedGetAuditEvents.mockResolvedValue({ events, total: 13 });
    render(<AuditLogPanel />);

    const page = await screen.findByTestId("audit-page");
    expect(within(page).getByRole("heading", { name: "安全审计", level: 1 })).toBeInTheDocument();
    expect(await within(page).findByText("共 13 条审计事件，显示最近 3 条（最新在前）。")).toBeInTheDocument();
    expect(mockedGetAuditEvents).toHaveBeenCalledWith(200);

    const rows = within(page).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    const first = rows[0]!;
    const second = rows[1]!;
    const third = rows[2]!;
    expect(first).toHaveTextContent("本次运行覆盖审批策略");
    expect(first).toHaveTextContent("审批策略 acceptEdits · 会话 abcdefgh…");
    expect(second).toHaveTextContent("工作区「外部资料」使用工作区外路径：F:/outside");
    expect(third).toHaveTextContent(
      "导出数据备份：会话 1 · 消息 2 · 任务 3 · 记忆 4 · 笔记 5",
    );
    expect(first.querySelector("details")).not.toBeNull();
    expect(first.querySelector("pre")?.textContent).toContain('"permissionMode": "acceptEdits"');
    await userEvent.click(within(first).getByText(/原始数据 · #13/));
    expect(first.querySelector("details")).toHaveAttribute("open");
  });

  it("空态明确说明触发条件，刷新按钮会重新读取", async () => {
    mockedGetAuditEvents.mockResolvedValueOnce({ events: [], total: 0 });
    mockedGetAuditEvents.mockResolvedValueOnce({ events: [events[0]!], total: 1 });
    render(<AuditLogPanel />);

    expect(await screen.findByTestId("audit-empty")).toHaveTextContent("还没有审计事件");
    expect(screen.getByRole("button", { name: "刷新审计记录" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "刷新审计记录" }));
    expect(await screen.findByText(/共 1 条审计事件/)).toBeInTheDocument();
    expect(mockedGetAuditEvents).toHaveBeenCalledTimes(2);
  });

  it("读取失败显示中文错误并可重试恢复", async () => {
    mockedGetAuditEvents.mockRejectedValueOnce(
      new ApiError(500, "request_failed", "request failed"),
    );
    mockedGetAuditEvents.mockResolvedValueOnce({ events: [events[0]!], total: 11 });
    render(<AuditLogPanel />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "无法读取审计记录：请求失败，请稍后重试",
    );
    await userEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText(/共 11 条审计事件/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("audit helpers", () => {
  it("未知事件类型保留原类型并截断过长的原始摘要", () => {
    const event = auditEvent(99, { type: "future.event", detail: "x".repeat(300) });
    expect(auditKind(event)).toBe("future.event");
    expect(auditLabel("future.event")).toBe("future.event");
    expect(auditSummary(event)).toHaveLength(178);
    expect(auditSummary(event).endsWith("…")).toBe(true);
  });
});
