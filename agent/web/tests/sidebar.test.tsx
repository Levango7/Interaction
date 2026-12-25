import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "../src/components/Sidebar.js";
import type {
  ProjectWithWorkspaces,
  Task,
  Workspace,
} from "../src/lib/types.js";

const workspace: Workspace = {
  id: "w1",
  projectId: "p1",
  name: "默认工作区",
  root: "F:/demo",
  isDefault: true,
  createdAt: 0,
  updatedAt: 0,
};

const project: ProjectWithWorkspaces = {
  id: "p1",
  name: "默认项目",
  createdAt: 0,
  updatedAt: 0,
  workspaces: [workspace],
};

const task: Task = {
  id: "t1",
  projectId: "p1",
  workspaceId: "w1",
  title: "一条任务",
  status: "todo",
  scheduleAt: null,
  createdAt: 0,
  updatedAt: 0,
};

function renderSidebar() {
  const onView = vi.fn();
  const onNewTask = vi.fn();
  const onSelectProject = vi.fn();
  const onSelectWorkspace = vi.fn();
  render(
    <Sidebar
      projects={[project]}
      currentProject={project}
      currentWorkspace={workspace}
      tasks={[task]}
      open={false}
      view="chat"
      notificationCount={0}
      onNewTask={onNewTask}
      onSearch={() => undefined}
      onClose={() => undefined}
      onSelectProject={onSelectProject}
      onSelectWorkspace={onSelectWorkspace}
      onView={onView}
      onUtility={() => undefined}
    />,
  );
  return { onView, onNewTask, onSelectProject, onSelectWorkspace };
}

describe("侧栏 IA", () => {
  it("用量不是主导航：侧栏没有「用量」按钮", () => {
    renderSidebar();
    expect(screen.getByRole("complementary", { name: "左侧栏" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "用量" })).toBeNull();
  });

  it("主导航第一项是对话，点击回到聊天视图", async () => {
    const { onView } = renderSidebar();
    const chat = screen.getByRole("button", { name: "对话" });
    expect(chat).toBeInTheDocument();
    expect(chat).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByRole("button", { name: "任务" }),
    ).not.toHaveAttribute("aria-current");
    await userEvent.click(chat);
    expect(onView).toHaveBeenCalledWith("chat");

    await userEvent.click(screen.getByRole("button", { name: "会话历史" }));
    expect(onView).toHaveBeenCalledWith("history");

    await userEvent.click(screen.getByRole("button", { name: "记忆 · 笔记" }));
    expect(onView).toHaveBeenCalledWith("memory");
  });

  it("不再渲染会话列表与「新建会话」行", () => {
    renderSidebar();
    expect(screen.queryByText("新建会话")).toBeNull();
    expect(screen.queryByText("一个会话")).toBeNull();
    expect(screen.queryByRole("button", { name: /一个会话/ })).toBeNull();
  });

  it("项目 / 最近任务分组头用图标动作：编辑、新建、查看全部", async () => {
    const { onView, onNewTask, onSelectProject, onSelectWorkspace } =
      renderSidebar();

    await userEvent.click(screen.getByRole("button", { name: "项目管理" }));
    expect(onView).toHaveBeenCalledWith("projects");

    await userEvent.click(screen.getByRole("button", { name: "新建项目" }));
    expect(onView).toHaveBeenCalledWith("projects");

    await userEvent.click(screen.getByRole("button", { name: "新建任务" }));
    expect(onNewTask).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "查看全部任务" }));
    expect(onView).toHaveBeenCalledWith("tasks");

    await userEvent.click(screen.getByRole("button", { name: /默认项目/ }));
    expect(onSelectProject).toHaveBeenCalledWith("p1");

    await userEvent.click(screen.getByRole("button", { name: /^工作区：/ }));
    await userEvent.click(screen.getByRole("option", { name: "默认工作区" }));
    expect(onSelectWorkspace).toHaveBeenCalledWith("w1");
  });
});
