import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { TasksView } from "../src/components/TasksView.js";
import type { Task } from "../src/lib/types.js";

type TasksViewProps = ComponentProps<typeof TasksView>;

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    projectId: "p1",
    workspaceId: "w1",
    title: "梳理当前工作区",
    status: "todo",
    scheduleAt: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function renderTasks(overrides: Partial<TasksViewProps> = {}) {
  const props: TasksViewProps = {
    tasks: [],
    workspaceName: "默认工作区",
    permissionMode: "ask",
    models: [{ name: "deepseek-v4", demo: true }],
    defaultModel: "deepseek-v4",
    onPermissionModeChange: vi.fn(),
    onStartTask: vi.fn().mockResolvedValue("s-1"),
    onLinkSession: vi.fn().mockResolvedValue(true),
    onAdd: vi.fn().mockResolvedValue(task()),
    onStatus: vi.fn(),
    onRemove: vi.fn(),
    ...overrides,
  };
  render(<TasksView {...props} />);
  return props;
}

describe("任务页", () => {
  it("把发起任务放在主位：输入一句就能创建并启动", async () => {
    const props = renderTasks();
    expect(screen.getByText("今天想让我做什么？")).toBeInTheDocument();
    expect(screen.getByText("已有任务")).toBeInTheDocument();
    expect(screen.getByText("还没有任务。上面输入一句，就会成为第一条。")).toBeInTheDocument();

    const input = screen.getByRole("textbox", { name: "任务描述" });
    await userEvent.type(input, "把登录页改成支持企业登录");
    await userEvent.click(screen.getByRole("button", { name: "开始任务" }));

    expect(props.onAdd).toHaveBeenCalledWith("把登录页改成支持企业登录");
    expect(props.onStartTask).toHaveBeenCalledWith(
      "把登录页改成支持企业登录",
      { model: "deepseek-v4" },
    );
    expect(props.onStatus).toHaveBeenCalledWith("t1", "doing");
    expect(props.onLinkSession).toHaveBeenCalledWith("t1", "s-1");
  });

  it("关联了会话的任务可以一键打开对应会话；未关联的任务不显示入口", async () => {
    const onOpenSession = vi.fn();
    renderTasks({
      tasks: [
        task({ id: "t1", title: "有关联任务", sessionId: "s-9" }),
        task({ id: "t2", title: "无关联任务" }),
      ],
      onOpenSession,
    });
    const open = screen.getByRole("button", { name: "打开任务会话 有关联任务" });
    expect(
      screen.queryByRole("button", { name: "打开任务会话 无关联任务" }),
    ).toBeNull();
    await userEvent.click(open);
    expect(onOpenSession).toHaveBeenCalledWith("s-9");
  });

  it("模板点击只填入输入框，不直接提交", async () => {
    const props = renderTasks();
    await userEvent.click(screen.getByRole("button", { name: "生成一份可执行的计划" }));
    expect(screen.getByRole("textbox", { name: "任务描述" })).toHaveValue(
      "生成一份可执行的计划",
    );
    expect(props.onStartTask).not.toHaveBeenCalled();
  });

  it("已有任务可筛选，状态开关仍可用", async () => {
    const props = renderTasks({
      tasks: [
        task({ id: "t1", title: "待办事项" }),
        task({ id: "t2", title: "已经完成", status: "done" }),
      ],
    });

    expect(screen.getByText("待办事项")).toBeInTheDocument();
    expect(screen.getByText("已经完成")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^完成/ }));
    expect(screen.queryByText("待办事项")).toBeNull();
    expect(screen.getByText("已经完成")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "标记未完成" }));
    expect(props.onStatus).toHaveBeenCalledWith("t2", "todo");
  });

  it("审批策略按钮在写操作与只读之间切换", async () => {
    const props = renderTasks();
    await userEvent.click(
      screen.getByRole("button", { name: "切换审批策略：写操作需审批" }),
    );
    expect(props.onPermissionModeChange).toHaveBeenCalledWith("read-only");
  });

  it("定时任务只登记，不启动会话", async () => {
    const props = renderTasks({ scheduled: true });
    expect(screen.getByText("安排一个定时任务")).toBeInTheDocument();

    await userEvent.type(
      screen.getByRole("textbox", { name: "定时任务标题" }),
      "每周整理待办",
    );
    const when = screen.getByLabelText("计划时间");
    fireEvent.change(when, { target: { value: "2026-12-10T09:00" } });
    await userEvent.click(screen.getByRole("button", { name: "添加定时任务" }));

    expect(props.onAdd).toHaveBeenCalledTimes(1);
    expect(props.onStartTask).not.toHaveBeenCalled();
  });
});
