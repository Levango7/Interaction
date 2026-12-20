import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SearchPalette } from "../src/components/SearchPalette.js";

function renderSearch(open: boolean) {
  const props = {
    open,
    projects: [],
    sessions: [],
    tasks: [],
    onClose: vi.fn(),
    onProject: vi.fn(),
    onSession: vi.fn(),
    onTask: vi.fn(),
  };
  return { ...render(<SearchPalette {...props} />), props };
}

describe("自绘 modal 焦点陷阱", () => {
  it("SearchPalette 打开后焦点留在面板内，Tab 首尾循环，关闭时归还给触发元素", async () => {
    const user = userEvent.setup();
    const opener = document.createElement("button");
    opener.textContent = "打开搜索";
    document.body.append(opener);
    opener.focus();

    const view = renderSearch(true);
    const dialog = await screen.findByRole("dialog", { name: "搜索" });
    const input = screen.getByRole("textbox", { name: "搜索" });
    const close = screen.getByRole("button", { name: "关闭搜索" });
    await waitFor(() => expect(input).toHaveFocus());
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    // 首个可聚焦元素 Shift+Tab → 回绕到面板内最后一个可聚焦元素。
    await user.tab({ shift: true });
    expect(close).toHaveFocus();
    // 最后一个 Tab → 回绕到首个输入框。
    await user.tab();
    expect(input).toHaveFocus();

    view.rerender(
      <SearchPalette
        open={false}
        projects={[]}
        sessions={[]}
        tasks={[]}
        onClose={view.props.onClose}
        onProject={view.props.onProject}
        onSession={view.props.onSession}
        onTask={view.props.onTask}
      />,
    );
    await waitFor(() => expect(opener).toHaveFocus());
    opener.remove();
  });
});
