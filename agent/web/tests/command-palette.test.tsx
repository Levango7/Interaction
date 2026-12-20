import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "../src/components/CommandPalette.js";

const baseProps = {
  open: true,
  hasSession: true,
  workspaceName: "默认工作区",
  shellEnabled: false,
  onClose: vi.fn(),
  onSend: vi.fn(() => true),
};

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe("指令行（终端样式，仅转发）", () => {
  it("输入一行后发给当前会话，并写入本标签页历史、关闭面板", async () => {
    const onSend = vi.fn(() => true);
    const onClose = vi.fn();
    render(<CommandPalette {...baseProps} onSend={onSend} onClose={onClose} />);
    await userEvent.type(screen.getByLabelText("命令"), "echo hi");
    await userEvent.keyboard("{Enter}");

    expect(onSend).toHaveBeenCalledWith("echo hi");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem("prism.command.history") ?? "[]")).toEqual([
      "echo hi",
    ]);
    expect(localStorage.getItem("prism.command.history")).toBeNull();
  });

  it("明示不执行本机命令", () => {
    render(<CommandPalette {...baseProps} />);
    expect(screen.getAllByText(/不执行本机命令/).length).toBeGreaterThan(0);
  });

  it("配置本机执行器后，命令以 $ 前缀发送", async () => {
    const onSend = vi.fn(() => true);
    render(<CommandPalette {...baseProps} shellEnabled onSend={onSend} />);
    await userEvent.type(screen.getByLabelText("命令"), "echo hi");
    await userEvent.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("$ echo hi");
    expect(screen.getAllByText(/本机执行器/).length).toBeGreaterThan(0);
  });

  it("可以一键清空历史", async () => {
    sessionStorage.setItem("prism.command.history", JSON.stringify(["dir"]));
    render(<CommandPalette {...baseProps} />);
    await userEvent.click(screen.getByRole("button", { name: "清空命令历史" }));
    expect(screen.queryByLabelText("命令历史")).toBeNull();
    expect(JSON.parse(sessionStorage.getItem("prism.command.history") ?? "[]")).toEqual([]);
  });

  it("没有会话时不发送，并明示原因", async () => {
    const onSend = vi.fn();
    render(<CommandPalette {...baseProps} hasSession={false} onSend={onSend} />);
    await userEvent.type(screen.getByLabelText("命令"), "dir");
    await userEvent.keyboard("{Enter}");

    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByText(/还没有会话/)).toBeInTheDocument();
  });

  it("↑ 从历史里取回较新的命令，再按一次取更早的", async () => {
    sessionStorage.setItem("prism.command.history", JSON.stringify(["dir", "echo hi"]));
    render(<CommandPalette {...baseProps} />);
    const input = screen.getByLabelText("命令") as HTMLInputElement;
    await userEvent.click(input);

    await userEvent.keyboard("{ArrowUp}");
    expect(input.value).toBe("dir");
    await userEvent.keyboard("{ArrowUp}");
    expect(input.value).toBe("echo hi");
  });

  it("发送失败时保留输入与面板，不写历史", async () => {
    const onSend = vi.fn(async () => false);
    const onClose = vi.fn();
    render(<CommandPalette {...baseProps} onSend={onSend} onClose={onClose} />);
    const input = screen.getByLabelText("命令") as HTMLInputElement;
    await userEvent.type(input, "echo hi");
    await userEvent.keyboard("{Enter}");

    await waitFor(() => expect(onSend).toHaveBeenCalledWith("echo hi"));
    expect(onClose).not.toHaveBeenCalled();
    expect(input.value).toBe("echo hi");
    expect(sessionStorage.getItem("prism.command.history")).toBeNull();
  });

  it("不再内置任何自定义页面动作或快捷命令", () => {
    render(<CommandPalette {...baseProps} />);
    expect(screen.queryByText(/新建会话|项目与工作区|打开设置/)).toBeNull();
    expect(screen.getByRole("dialog", { name: "终端" })).toBeInTheDocument();
  });
});
