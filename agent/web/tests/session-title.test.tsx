import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SessionTitle } from "../src/components/SessionTitle.js";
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

describe("会话名（聊天区顶部）", () => {
  it("点开改名，成功后回调新名字", async () => {
    const onRename = vi.fn().mockResolvedValue(true);
    render(<SessionTitle session={session} onRename={onRename} />);
    await userEvent.click(screen.getByText("重构内核"));

    const field = screen.getByLabelText("会话名称");
    await userEvent.clear(field);
    await userEvent.type(field, "新的会话名");
    await userEvent.keyboard("{Enter}");

    expect(onRename).toHaveBeenCalledWith("新的会话名");
  });

  it("改名被拒时回到原会话名", async () => {
    const onRename = vi.fn().mockResolvedValue(false);
    render(<SessionTitle session={session} onRename={onRename} />);
    await userEvent.click(screen.getByText("重构内核"));

    const field = screen.getByLabelText("会话名称");
    await userEvent.clear(field);
    await userEvent.type(field, "不该生效");
    await userEvent.keyboard("{Enter}");

    expect(onRename).toHaveBeenCalledWith("不该生效");
    expect(screen.queryByLabelText("会话名称")).toBeNull();
    expect(screen.getByText("重构内核")).toBeInTheDocument();
  });

  it("没有会话时显示「新会话」", () => {
    render(<SessionTitle session={null} onRename={vi.fn()} />);
    expect(screen.getByText("新会话")).toBeInTheDocument();
  });
});
