import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FunctionPanelContent } from "../src/components/FunctionPanel.js";

function tiles(): HTMLElement[] {
  return Array.from(document.querySelectorAll(".function-tile")) as HTMLElement[];
}

function tileNames(): (string | undefined)[] {
  return tiles().map((tile) => tile.querySelector("strong")?.textContent);
}

describe("功能面板", () => {
  it("列出六个功能入口，顺序与说明一致", () => {
    render(<FunctionPanelContent onOpenView={vi.fn()} />);
    expect(tiles()).toHaveLength(6);
    expect(tileNames()).toEqual(["联网检索", "轻应用", "文件", "画布", "终端", "Subagents"]);
    expect(screen.getByRole("heading", { name: "功能面板" })).toBeInTheDocument();
  });

  it("只有「文件」接入资料库，其余入口是诚实占位", async () => {
    const onOpenView = vi.fn();
    render(<FunctionPanelContent onOpenView={onOpenView} />);

    const ready = tiles().filter((tile) => tile.getAttribute("aria-disabled") === "false");
    expect(ready).toHaveLength(1);
    expect(ready[0]?.querySelector("strong")?.textContent).toBe("文件");

    const placeholders = tiles().filter((tile) => tile.getAttribute("aria-disabled") === "true");
    expect(placeholders).toHaveLength(5);
    for (const tile of placeholders) {
      expect(tile.getAttribute("title")).toBe("该能力尚未实现");
    }
  });

  it("未接入的入口点了不会打开任何视图，接入的入口打开资料库", async () => {
    const onOpenView = vi.fn();
    render(<FunctionPanelContent onOpenView={onOpenView} />);

    const browser = tiles()[0];
    const file = tiles()[2];
    expect(browser).toBeDefined();
    expect(file).toBeDefined();

    await userEvent.click(browser as HTMLElement);
    expect(onOpenView).not.toHaveBeenCalled();

    await userEvent.click(file as HTMLElement);
    expect(onOpenView).toHaveBeenCalledTimes(1);
    expect(onOpenView).toHaveBeenCalledWith("library");
  });

  it("页脚说清未接入的能力不会伪造执行", () => {
    render(<FunctionPanelContent onOpenView={vi.fn()} />);
    expect(document.querySelector(".utility-note")?.textContent).toContain(
      "未接入的能力不会伪造执行",
    );
  });

  it("有真实能力时终端/子代理/联网检索显示对话内可用，不再标记未接入", () => {
    render(
      <FunctionPanelContent
        onOpenView={vi.fn()}
        capabilities={{
          shell: true,
          hooks: true,
          subagent: true,
          worktree: true,
          memory: true,
          webSearch: true,
          mcpTools: [],
        }}
      />,
    );
    const byName = new Map(
      tiles().map((tile) => [
        tile.querySelector("strong")?.textContent,
        tile,
      ]),
    );
    for (const name of ["联网检索", "终端", "Subagents"]) {
      const tile = byName.get(name);
      expect(tile?.querySelector("em")?.textContent).toBe("对话内可用");
      expect(tile?.getAttribute("title")).toContain("在对话中通过工具调用");
    }
  });
});
