import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MobileTabBar } from "../src/ui/MobileTabBar.js";

describe("MobileTabBar 移动端底部导航", () => {
  it("四个主入口 + 中心新对话 FAB，并按当前视图高亮 tonal 选中项", async () => {
    const onView = vi.fn();
    const onNewConversation = vi.fn();
    const { rerender } = render(
      <MobileTabBar view="library" onView={onView} onNewConversation={onNewConversation} />,
    );
    const nav = screen.getByRole("navigation", { name: "移动端主导航" });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons.map((button) => button.textContent?.trim())).toEqual([
      "对话",
      "任务",
      "新对话",
      "资料",
      "自动化",
    ]);
    expect(within(nav).getByRole("button", { name: "资料" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getByRole("button", { name: "对话" })).not.toHaveAttribute(
      "aria-current",
    );

    rerender(<MobileTabBar view="memory" onView={onView} onNewConversation={onNewConversation} />);
    expect(within(nav).getByRole("button", { name: "资料" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    rerender(<MobileTabBar view="history" onView={onView} onNewConversation={onNewConversation} />);
    expect(within(nav).getByRole("button", { name: "对话" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await userEvent.click(within(nav).getByRole("button", { name: "任务" }));
    expect(onView).toHaveBeenCalledWith("tasks");
    await userEvent.click(within(nav).getByRole("button", { name: "自动化" }));
    expect(onView).toHaveBeenCalledWith("scheduled");
    await userEvent.click(within(nav).getByRole("button", { name: "新对话" }));
    expect(onNewConversation).toHaveBeenCalledTimes(1);
  });
});
