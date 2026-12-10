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
    version: "3.7.156",
    onToggleLeft: vi.fn(),
    onToggleRight: vi.fn(),
    onCommand: vi.fn(),
    onWorkPanel: vi.fn(),
    onFunction: vi.fn(),
    onSearch: vi.fn(),
    onSettings: vi.fn(),
    onUser: vi.fn(),
    ...overrides,
  };
  render(<Topbar {...props} />);
  return props;
}

describe("全局顶栏", () => {
  it("品牌居中，左栏开关在左上角（搜索/新建都在侧栏，避免重复入口）", async () => {
    const props = renderTopbar();
    expect(screen.getByText("Prism Agent")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /搜索项目/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "新建对话" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "收起左侧栏" }));
    expect(props.onToggleLeft).toHaveBeenCalledTimes(1);
  });

  it("右上更多菜单提供搜索、设置与账户入口", async () => {
    const props = renderTopbar();
    await userEvent.click(screen.getByRole("button", { name: "更多选项" }));

    expect(screen.getByRole("menu", { name: "更多选项" })).toBeInTheDocument();
    expect(screen.getByText("v3.7.156")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("menuitem", { name: /搜索/ }));
    expect(props.onSearch).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "更多选项" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "设置" }));
    expect(props.onSettings).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "更多选项" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "用户与账户" }));
    expect(props.onUser).toHaveBeenCalledTimes(1);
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

  it("右上三个入口是终端、工作面板与功能面板", async () => {
    const props = renderTopbar();
    const group = screen.getByRole("group", { name: "工作入口" });

    await userEvent.click(screen.getByRole("button", { name: "打开终端" }));
    expect(props.onCommand).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "打开工作面板" }));
    expect(props.onWorkPanel).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "打开功能面板" }));
    expect(props.onFunction).toHaveBeenCalledTimes(1);

    expect(group).toContainElement(screen.getByRole("button", { name: "打开终端" }));
  });

  it("工作面板与功能面板的选中态跟随右侧栏模式", () => {
    const { unmount } = render(
      <Topbar
        leftOpen
        rightOpen
        rightMode="workbench"
        onToggleLeft={vi.fn()}
        onToggleRight={vi.fn()}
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
