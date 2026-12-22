import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { InspectorSection } from "../src/components/InspectorSection.js";

afterEach(() => {
  localStorage.clear();
});

describe("右栏分组折叠", () => {
  it("默认展开，点箭头收起/展开并持久化", async () => {
    const { unmount } = render(
      <InspectorSection id="todos" title="Todo 列表" count={2}>
        <p>内容行</p>
      </InspectorSection>,
    );

    expect(screen.getByText("内容行")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Todo 列表" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "收起 Todo 列表" }),
    ).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("button", { name: "收起 Todo 列表" }));
    expect(screen.queryByText("内容行")).toBeNull();
    expect(localStorage.getItem("prism.inspector.todos")).toBe("closed");
    expect(screen.getByRole("button", { name: "展开 Todo 列表" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    unmount();
    render(
      <InspectorSection id="todos" title="Todo 列表" count={2}>
        <p>内容行</p>
      </InspectorSection>,
    );
    expect(screen.queryByText("内容行")).toBeNull();
    expect(localStorage.getItem("prism.inspector.todos")).toBe("closed");
  });

  it("默认展开状态可配置（存储为空时）", () => {
    render(
      <InspectorSection id="context" title="运行上下文" defaultOpen={false}>
        <p>状态行</p>
      </InspectorSection>,
    );
    expect(screen.queryByText("状态行")).toBeNull();
  });
});
