import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SessionHistoryView } from "../src/components/SessionHistoryView.js";
import type { ProjectWithWorkspaces, Session } from "../src/lib/types.js";

function makeSession(patch: Partial<Session> & { id: string; title: string }): Session {
  return {
    status: "idle",
    model: "fake",
    projectId: "p1",
    workspaceId: "w1",
    workspace: "F:/demo/workspace-a",
    scope: "local",
    permissionMode: "ask",
    createdAt: 100,
    updatedAt: 100,
    ...patch,
  };
}

const projects: ProjectWithWorkspaces[] = [
  {
    id: "p1",
    name: "棱镜项目",
    createdAt: 0,
    updatedAt: 0,
    workspaces: [
      {
        id: "w1",
        projectId: "p1",
        name: "主工作区",
        root: "F:/demo/workspace-a",
        isDefault: true,
        createdAt: 0,
        updatedAt: 0,
      },
    ],
  },
];

const sessions: Session[] = [
  makeSession({
    id: "s1",
    title: "修复登录超时",
    updatedAt: 300,
    status: "failed",
  }),
  makeSession({
    id: "s2",
    title: "整理发布说明",
    updatedAt: 200,
    workspace: "F:/other/release-notes",
    projectId: "p2",
    workspaceId: "w2",
    archived: true,
  }),
  makeSession({
    id: "s3",
    title: "运行中的重构",
    updatedAt: 100,
    status: "running",
  }),
];

describe("SessionHistoryView", () => {
  it("列出全部会话并显示状态/位置/归档标记；按标题与位置搜索", async () => {
    const onOpen = vi.fn();
    render(
      <SessionHistoryView
        sessions={sessions}
        projects={projects}
        activeId="s1"
        onOpen={onOpen}
        onArchive={vi.fn()}
      />,
    );
    const list = screen.getByRole("list", { name: "会话历史" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getAllByText("棱镜项目 · 主工作区")).toHaveLength(2);
    expect(within(list).getByText("已归档")).toBeInTheDocument();

    const input = screen.getByLabelText("搜索会话");
    await userEvent.type(input, "发布");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("整理发布说明")).toBeInTheDocument();

    await userEvent.clear(input);
    await userEvent.type(input, "主工作区");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByText("整理发布说明")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /^修复登录超时/ }));
    expect(onOpen).toHaveBeenCalledWith("s1");
  });

  it("筛选已归档/未归档；空结果给出提示", async () => {
    render(
      <SessionHistoryView
        sessions={sessions}
        projects={projects}
        activeId={null}
        onOpen={vi.fn()}
        onArchive={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^已归档/ }));
    expect(screen.getByRole("list", { name: "会话历史" }).querySelectorAll('[role="listitem"]')).toHaveLength(1);
    expect(screen.getByText("整理发布说明")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "未归档" }));
    expect(screen.getByRole("list", { name: "会话历史" }).querySelectorAll('[role="listitem"]')).toHaveLength(2);
    expect(screen.queryByText("整理发布说明")).toBeNull();
  });

  it("归档/取消归档调用 onArchive；运行中的会话不可直接归档", async () => {
    const onArchive = vi.fn(async () => true);
    render(
      <SessionHistoryView
        sessions={sessions}
        projects={projects}
        activeId={null}
        onOpen={vi.fn()}
        onArchive={onArchive}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "归档会话 修复登录超时" }));
    await waitFor(() => expect(onArchive).toHaveBeenCalledWith("s1", true));
    await userEvent.click(screen.getByRole("button", { name: "取消归档会话 整理发布说明" }));
    await waitFor(() => expect(onArchive).toHaveBeenCalledWith("s2", false));

    const runningAction = screen.getByRole("button", { name: "归档会话 运行中的重构" }) as HTMLButtonElement;
    expect(runningAction.disabled).toBe(true);
    expect(runningAction.title).toContain("运行中的会话暂不能归档");
  });

  it("归档请求进行中时禁用按钮并显示处理中", async () => {
    let resolve: (value: boolean) => void = () => undefined;
    const onArchive = vi.fn(
      () =>
        new Promise<boolean>((done) => {
          resolve = done;
        }),
    );
    render(
      <SessionHistoryView
        sessions={sessions}
        projects={projects}
        activeId={null}
        onOpen={vi.fn()}
        onArchive={onArchive}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "归档会话 修复登录超时" }));
    const busy = screen.getByRole("button", { name: "归档会话 修复登录超时" }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    expect(busy.textContent).toContain("处理中");
    resolve(true);
    await waitFor(() => expect(busy.disabled).toBe(false));
  });
});
