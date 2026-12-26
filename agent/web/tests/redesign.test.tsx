import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Home } from "../src/ui/Home.js";
import { PermissionCard } from "../src/ui/PermissionCard.js";
import { SearchDialog } from "../src/ui/SearchDialog.js";
import { Sidebar } from "../src/ui/Sidebar.js";
import {
  deriveFileTouches,
  groupTimeline,
  planProgress,
} from "../src/ui/derive.js";
import type {
  Approval,
  ChatMessage,
  Plan,
  ProjectWithWorkspaces,
  Session,
  Task,
  Workspace,
} from "../src/lib/types.js";

function message(
  id: string,
  role: ChatMessage["role"],
  content: string,
  toolName?: string,
): ChatMessage {
  return {
    id,
    sessionId: "s-1",
    seq: 1,
    role,
    content,
    createdAt: 1,
    ...(toolName ? { toolName } : {}),
  };
}

const workspace: Workspace = {
  id: "w-1",
  projectId: "p-1",
  name: "默认工作区",
  root: "C:\\work",
  isDefault: true,
  createdAt: 1,
  updatedAt: 1,
};
const project: ProjectWithWorkspaces = {
  id: "p-1",
  name: "我的项目",
  createdAt: 1,
  updatedAt: 1,
  workspaces: [workspace],
};
const session: Session = {
  id: "s-1",
  title: "整理会议记录",
  status: "idle",
  model: "demo",
  projectId: "p-1",
  workspaceId: "w-1",
  workspace: "C:\\work",
  scope: "local",
  createdAt: 1,
  updatedAt: Date.now(),
};

describe("redesigned home and navigation", () => {
  it("new home leads with intent and suggestions instead of technical context", async () => {
    const onSuggestion = vi.fn();
    render(
      <Home
        composer={<div>composer slot</div>}
        onSuggestion={onSuggestion}
        recentSessions={[]}
        onOpenSession={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "今天，想完成什么？" }),
    ).toBeInTheDocument();
    expect(screen.getByText("composer slot")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /读懂这个文件夹/ }));
    expect(onSuggestion).toHaveBeenCalledWith(expect.stringContaining("当前工作区"));
    expect(screen.queryByText(/本地内核|默认工作区/)).not.toBeInTheDocument();
  });

  it("sidebar opens recent conversations and keeps developer tools behind the advanced switch", async () => {
    const onOpenSession = vi.fn();
    const onAdvancedChange = vi.fn();
    const baseProps = {
      projects: [project],
      currentProject: project,
      currentWorkspace: workspace,
      allSessions: [session],
      activeId: "s-1",
      tasks: [] as Task[],
      view: "chat" as const,
      open: true,
      collapsed: false,
      onAdvancedChange,
      onClose: vi.fn(),
      onToggleCollapse: vi.fn(),
      onNewConversation: vi.fn(),
      onSearch: vi.fn(),
      onOpenSession,
      onView: vi.fn(),
      onSelectProject: vi.fn(),
      onSelectWorkspace: vi.fn(),
    };
    const { rerender } = render(<Sidebar {...baseProps} advanced={false} />);
    await userEvent.click(screen.getByRole("button", { name: /整理会议记录/ }));
    expect(onOpenSession).toHaveBeenCalledWith("s-1");
    expect(screen.queryByRole("button", { name: "扩展与工具" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /更多/ }));
    await userEvent.click(screen.getByRole("switch", { name: /开发者模式/ }));
    expect(onAdvancedChange).toHaveBeenCalledWith(true);

    rerender(<Sidebar {...baseProps} advanced />);
    expect(screen.getByRole("button", { name: "扩展与工具" })).toBeInTheDocument();
  });
});

describe("conversation derivation", () => {
  it("folds consecutive tool results into one execution block and skips system chatter", () => {
    const blocks = groupTimeline([
      message("u1", "user", "帮我整理"),
      message("sys", "system", "hidden"),
      message("t1", "tool", '{"path":"a.md"}', "workspace_read"),
      message("t2", "tool", '{"path":"b.md"}', "workspace_edit"),
      message("a1", "assistant", "已完成"),
    ]);
    expect(blocks.map((block) => block.kind)).toEqual([
      "user",
      "tools",
      "assistant",
    ]);
    expect(blocks[1]?.kind === "tools" && blocks[1].messages).toHaveLength(2);
  });

  it("derives file changes only from successful results and keeps the latest per path", () => {
    const touches = deriveFileTouches([
      message("t1", "tool", '{"path":"a.md","bytes":3}', "workspace_write"),
      message("t2", "tool", '{"error":"approval_rejected"}', "workspace_write"),
      message("t3", "tool", '{"path":"b.md","replaced":2}', "workspace_edit"),
      message("t4", "tool", '{"path":"a.md","bytes":8}', "workspace_write"),
    ]);
    expect(touches).toEqual([
      { path: "a.md", action: "修改" },
      { path: "b.md", action: "修改" },
    ]);
  });

  it("summarizes plan progress from backend step statuses", () => {
    const plan: Plan = {
      sessionId: "s-1",
      updatedAt: 1,
      steps: [
        { id: "1", title: "读资料", status: "done" },
        { id: "2", title: "整理清单", status: "running" },
        { id: "3", title: "写入文件", status: "pending" },
      ],
    };
    expect(planProgress(plan)).toMatchObject({
      total: 3,
      done: 1,
      failed: 0,
      percent: 33,
      current: { id: "2", title: "整理清单" },
    });
  });
});

describe("permission card", () => {
  it("explains the action in plain language and delegates the decision", async () => {
    const onDecision = vi.fn().mockResolvedValue(undefined);
    const approval: Approval = {
      id: "ap-1",
      sessionId: "s-1",
      runId: "run-1",
      toolCallId: "call-1",
      toolName: "workspace_write",
      args: { path: "整理后的清单.md" },
      status: "pending",
      createdAt: 1,
    };
    render(
      <PermissionCard approval={approval} tools={[]} onDecision={onDecision} />,
    );
    expect(
      screen.getByRole("heading", { name: "Prism 想写入一个文件" }),
    ).toBeInTheDocument();
    expect(screen.getByText("整理后的清单.md")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /允许执行/ }));
    await waitFor(() => expect(onDecision).toHaveBeenCalledWith("ap-1", "approve"));
    await userEvent.click(screen.getByRole("button", { name: "拒绝" }));
    expect(onDecision).toHaveBeenCalledWith("ap-1", "reject");
  });
});

describe("search dialog", () => {
  it("filters conversations and opens the first match with Enter", async () => {
    const onOpenSession = vi.fn();
    const onClose = vi.fn();
    render(
      <SearchDialog
        open
        sessions={[session]}
        tasks={[]}
        projects={[project]}
        onClose={onClose}
        onOpenSession={onOpenSession}
        onOpenTasks={vi.fn()}
        onOpenProjects={vi.fn()}
        onOpenHistory={vi.fn()}
        onNewConversation={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );
    const input = screen.getByRole("textbox", { name: "搜索对话、任务或项目" });
    await userEvent.type(input, "会议{Enter}");
    expect(onOpenSession).toHaveBeenCalledWith("s-1");
    expect(onClose).toHaveBeenCalled();
    expect(
      within(screen.getByRole("dialog", { name: "搜索 Prism" })).getAllByText("对话")
        .length,
    ).toBeGreaterThan(0);
  });
});
