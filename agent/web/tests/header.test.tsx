import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Header } from "../src/ui/Header.js";

const baseProps = {
  view: "chat" as const,
  viewTitle: "对话",
  activeSession: null,
  isHome: true,
  workspaces: [],
  currentWorkspace: null,
  sidebarCollapsed: false,
  onSelectWorkspace: () => {},
  onToggleSidebar: () => {},
  onRename: async () => true,
  onOpenSearch: vi.fn(),
  onOpenSettings: vi.fn(),
  onToggleRail: () => {},
  railOpen: false,
  railAvailable: false,
  railBadge: null,
  railUrgent: false,
  pendingCount: 0,
  onOpenApprovals: () => {},
};

describe("Header 顶栏工具组", () => {
  it("搜索与设置收进可访问的「界面工具」组并保持回调", () => {
    render(<Header {...baseProps} />);
    const tools = screen.getByRole("group", { name: "界面工具" });
    const search = within(tools).getByRole("button", { name: "搜索" });
    const settings = within(tools).getByRole("button", { name: "设置" });
    fireEvent.click(search);
    fireEvent.click(settings);
    expect(baseProps.onOpenSearch).toHaveBeenCalledTimes(1);
    expect(baseProps.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByText("新对话")).toBeInTheDocument();
  });
});
