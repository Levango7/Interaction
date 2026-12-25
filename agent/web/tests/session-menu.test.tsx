import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SessionMenu } from "../src/components/SessionMenu.js";
import type { Session } from "../src/lib/types.js";

function session(id: string, title: string, updatedAt: number): Session {
  return {
    id,
    title,
    status: "idle",
    model: "prism-demo",
    projectId: "p1",
    workspaceId: "w1",
    workspace: "F:/demo",
    scope: "local",
    createdAt: updatedAt,
    updatedAt,
  };
}

describe("会话切换器", () => {
  it("列出最近会话、标记当前项，并可切换或新建", async () => {
    const onSelect = vi.fn();
    const onNew = vi.fn();
    render(
      <SessionMenu
        sessions={[session("s1", "甲会话", 1000), session("s2", "乙会话", 2000)]}
        activeId="s1"
        onSelect={onSelect}
        onNew={onNew}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "切换会话" }));
    expect(screen.getByRole("menuitem", { name: /新建会话/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /甲会话/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    await userEvent.click(screen.getByRole("menuitemradio", { name: /乙会话/ }));
    expect(onSelect).toHaveBeenCalledWith("s2");
    expect(screen.queryByRole("menu", { name: "会话列表" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "切换会话" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /新建会话/ }));
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it("空闲会话可删除，运行中的会话不显示删除入口", async () => {
    const onDelete = vi.fn();
    const running = { ...session("s2", "运行中会话", 2000), status: "running" as const };
    render(
      <SessionMenu
        sessions={[session("s1", "甲会话", 1000), running]}
        activeId="s1"
        onSelect={() => undefined}
        onNew={() => undefined}
        onDelete={onDelete}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "切换会话" }));
    expect(screen.getByRole("menuitem", { name: "删除会话 甲会话" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "删除会话 运行中会话" })).toBeNull();
    await userEvent.click(screen.getByRole("menuitem", { name: "删除会话 甲会话" }));
    expect(onDelete).toHaveBeenCalledWith("s1");
  });

  it("Escape 关闭菜单", async () => {
    render(
      <SessionMenu sessions={[session("s1", "甲会话", 1000)]} activeId="s1" onSelect={() => undefined} onNew={() => undefined} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "切换会话" }));
    expect(screen.getByRole("menu", { name: "会话列表" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu", { name: "会话列表" })).toBeNull();
  });

  it("默认列表过滤已归档会话，并可进入全部会话历史", async () => {
    const onHistory = vi.fn();
    const archived = {
      ...session("s3", "已归档会话", 3000),
      archived: true,
    };
    render(
      <SessionMenu
        sessions={[
          session("s1", "当前会话", 1000),
          session("s2", "普通会话", 2000),
          archived,
        ]}
        activeId="s1"
        onSelect={() => undefined}
        onNew={() => undefined}
        onHistory={onHistory}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "切换会话" }));
    expect(screen.queryByRole("menuitemradio", { name: /已归档会话/ })).toBeNull();
    expect(screen.getByRole("menuitemradio", { name: /普通会话/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: /查看全部会话/ }));
    expect(onHistory).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu", { name: "会话列表" })).toBeNull();
  });

  it("当前会话即使已归档也保留在切换器里", async () => {
    const archived = {
      ...session("s1", "已归档当前", 1000),
      archived: true,
    };
    render(
      <SessionMenu
        sessions={[archived]}
        activeId="s1"
        onSelect={() => undefined}
        onNew={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "切换会话" }));
    expect(screen.getByRole("menuitemradio", { name: /已归档当前/ })).toBeInTheDocument();
  });
});
