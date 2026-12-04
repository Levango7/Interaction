import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { Topbar } from "../src/components/Topbar.js";

type TopbarProps = ComponentProps<typeof Topbar>;

function renderTopbar(overrides: Partial<TopbarProps> = {}) {
  const props: TopbarProps = {
    leftOpen: true,
    rightOpen: true,
    rightMode: "workbench",
    onToggleLeft: vi.fn(),
    onToggleRight: vi.fn(),
    onNew: vi.fn(),
    onCommand: vi.fn(),
    onWorkPanel: vi.fn(),
    onFunction: vi.fn(),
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
        leftOpen
        rightOpen
        rightMode="workbench"
        onToggleLeft={vi.fn()}
        onToggleRight={vi.fn()}
        onNew={vi.fn()}
        onCommand={vi.fn()}
        onWorkPanel={vi.fn()}
        onFunction={vi.fn()}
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
});
