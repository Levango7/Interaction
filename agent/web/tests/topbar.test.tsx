import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { Topbar } from "../src/components/Topbar.js";
import type { Session } from "../src/lib/types.js";

const session: Session = {
  id: "s-1",
  title: "重构内核",
  status: "idle",
  model: "prism-demo",
  projectId: "p-1",
  workspaceId: "ws-a",
  workspace: "默认工作区",
  scope: "local",
  createdAt: 0,
  updatedAt: 0,
};

type TopbarProps = ComponentProps<typeof Topbar>;

function renderTopbar(overrides: Partial<TopbarProps> = {}) {
  const props: TopbarProps = {
    session,
    leftOpen: true,
    rightOpen: true,
    rightMode: "workbench",
    onToggleLeft: vi.fn(),
    onToggleRight: vi.fn(),
    onNew: vi.fn(),
    onCommand: vi.fn(),
    onWorkPanel: vi.fn(),
    onFunction: vi.fn(),
    onRename: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
  render(<Topbar {...props} />);
  return props;
}

describe("全局顶栏", () => {
  it("顶栏左侧是品牌、新建对话与左栏开关（搜索已收进侧栏，避免重复入口）", async () => {
    const props = renderTopbar();
    expect(screen.getByText("Prism Agent")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /搜索项目/ })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "新建对话" }));
    expect(props.onNew).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "收起左侧栏" }));
    expect(props.onToggleLeft).toHaveBeenCalledTimes(1);
  });

  it("左栏开关的文案跟着开合状态走", () => {
    renderTopbar({ leftOpen: false });
    expect(screen.getByRole("button", { name: "展开左侧栏" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "收起左侧栏" })).toBeNull();
  });

  it("右栏开关的文案跟着开合状态走", async () => {
    const props = renderTopbar({ rightOpen: false });
    const toggle = screen.getByRole("button", { name: "展开右侧栏" });
    await userEvent.click(toggle);
    expect(props.onToggleRight).toHaveBeenCalledTimes(1);
  });

  it("右上三个入口分别是指令行、工作面板、功能面板", async () => {
    const props = renderTopbar();
    const group = screen.getByRole("group", { name: "工作入口" });

    await userEvent.click(screen.getByRole("button", { name: "打开指令行" }));
    expect(props.onCommand).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "打开工作面板" }));
    expect(props.onWorkPanel).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "打开功能面板" }));
    expect(props.onFunction).toHaveBeenCalledTimes(1);

    expect(group).toContainElement(screen.getByRole("button", { name: "打开指令行" }));
  });

  it("工作面板与功能面板的选中态跟随右侧栏模式", () => {
    const { unmount } = render(
      <Topbar
        session={session}
        leftOpen
        rightOpen
        rightMode="workbench"
        onToggleLeft={vi.fn()}
        onToggleRight={vi.fn()}
        onNew={vi.fn()}
        onCommand={vi.fn()}
        onWorkPanel={vi.fn()}
        onFunction={vi.fn()}
        onRename={vi.fn().mockResolvedValue(true)}
      />,
    );
    expect(screen.getByRole("button", { name: "打开工作面板" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "打开功能面板" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    // 指令行不是右侧栏模式，不带选中态。
    expect(screen.getByRole("button", { name: "打开指令行" })).not.toHaveAttribute(
      "aria-pressed",
    );
    unmount();

    renderTopbar({ rightMode: "functions" });
    expect(screen.getByRole("button", { name: "打开工作面板" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "打开功能面板" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("右侧栏收起时，两个面板入口都不再是选中态", () => {
    renderTopbar({ rightOpen: false, rightMode: "workbench" });
    expect(screen.getByRole("button", { name: "打开工作面板" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "打开功能面板" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("会话名可点开改名，改名成功后回调新名字", async () => {
    const props = renderTopbar();
    await userEvent.click(screen.getByText("重构内核"));

    const field = screen.getByLabelText("会话名称");
    await userEvent.clear(field);
    await userEvent.type(field, "新的会话名");
    await userEvent.keyboard("{Enter}");

    expect(props.onRename).toHaveBeenCalledTimes(1);
    expect(props.onRename).toHaveBeenCalledWith("新的会话名");
  });

  it("改名被拒时回到原会话名", async () => {
    const onRename = vi.fn().mockResolvedValue(false);
    renderTopbar({ onRename });
    await userEvent.click(screen.getByText("重构内核"));

    const field = screen.getByLabelText("会话名称");
    await userEvent.clear(field);
    await userEvent.type(field, "不该生效");
    await userEvent.keyboard("{Enter}");

    expect(onRename).toHaveBeenCalledWith("不该生效");
    expect(screen.queryByLabelText("会话名称")).toBeNull();
    expect(screen.getByText("重构内核")).toBeInTheDocument();
  });

  it("没有会话时顶栏显示「新会话」", () => {
    renderTopbar({ session: null });
    expect(screen.getByText("新会话")).toBeInTheDocument();
  });
});
