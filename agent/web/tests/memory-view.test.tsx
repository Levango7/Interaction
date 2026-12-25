import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/lib/api.js";
import { ApiError } from "../src/lib/api.js";
import { MemoryView } from "../src/components/MemoryView.js";
import type { Memory, Note } from "../src/lib/types.js";

vi.mock("../src/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/api.js")>();
  return {
    ...actual,
    getMemories: vi.fn(),
    getNotes: vi.fn(),
    deleteMemory: vi.fn(),
    deleteNote: vi.fn(),
  };
});

const memory: Memory = {
  id: "mem-1",
  scope: "global",
  text: "用户偏好：提交信息用中文",
  createdAt: 1,
  updatedAt: Date.now(),
};

const projectMemory: Memory = {
  id: "mem-2",
  scope: "project:11111111-2222-3333-4444-555555555555",
  text: "项目约定：rd 目录只放任务文档",
  createdAt: 2,
  updatedAt: Date.now(),
};

const note: Note = {
  id: "note-1",
  title: "发布流程",
  content: "先跑完整测试，再打 tag。",
  tags: ["发布", "流程"],
  category: "运维",
  createdAt: 3,
  updatedAt: Date.now(),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getMemories).mockResolvedValue({ memories: [memory, projectMemory] });
  vi.mocked(api.getNotes).mockResolvedValue({ notes: [note] });
  vi.mocked(api.deleteMemory).mockResolvedValue({ deleted: true });
  vi.mocked(api.deleteNote).mockResolvedValue({ deleted: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MemoryView 记忆与笔记", () => {
  it("加载后显示记忆与作用域；切到笔记 tab 显示标题/内容/标签", async () => {
    render(<MemoryView />);
    expect(await screen.findByText("用户偏好：提交信息用中文")).toBeInTheDocument();
    expect(screen.getByText("项目约定：rd 目录只放任务文档")).toBeInTheDocument();
    expect(screen.getByText(/全局 ·/)).toBeInTheDocument();
    expect(screen.getByText(/项目 · 11111111/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "笔记" }));
    expect(screen.getByText("发布流程")).toBeInTheDocument();
    expect(screen.getByText("先跑完整测试，再打 tag。")).toBeInTheDocument();
    expect(screen.getByText(/运维 · #发布 #流程/)).toBeInTheDocument();
  });

  it("删除记忆先确认：取消不删，确认后调接口并从列表移除", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<MemoryView />);
    await screen.findByText("用户偏好：提交信息用中文");
    await userEvent.click(
      screen.getByRole("button", { name: "删除记忆 mem-1" }),
    );
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(api.deleteMemory).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await userEvent.click(
      screen.getByRole("button", { name: "删除记忆 mem-1" }),
    );
    await waitFor(() => expect(api.deleteMemory).toHaveBeenCalledWith("mem-1"));
    await waitFor(() =>
      expect(screen.queryByText("用户偏好：提交信息用中文")).toBeNull(),
    );
    expect(screen.getByRole("status").textContent).toContain("已删除记忆");
  });

  it("删除笔记走确认并移除；接口失败显示中文错误且条目保留", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(api.deleteNote).mockRejectedValueOnce(
      new ApiError(404, "not_found", "note not found"),
    );
    render(<MemoryView />);
    await screen.findByText("用户偏好：提交信息用中文");
    await userEvent.click(screen.getByRole("tab", { name: "笔记" }));
    await userEvent.click(screen.getByRole("button", { name: "删除笔记 发布流程" }));
    expect(confirm).toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent("请求的资源不存在");
    expect(screen.getByText("发布流程")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "删除笔记 发布流程" }));
    await waitFor(() => expect(api.deleteNote).toHaveBeenCalledWith("note-1"));
    await waitFor(() => expect(screen.queryByText("发布流程")).toBeNull());
  });

  it("空状态如实说明条目来源", async () => {
    vi.mocked(api.getMemories).mockResolvedValue({ memories: [] });
    vi.mocked(api.getNotes).mockResolvedValue({ notes: [] });
    render(<MemoryView />);
    expect(
      await screen.findByText(/还没有记忆（模型在对话中调用 remember 会写入这里）/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "笔记" }));
    expect(
      await screen.findByText(/还没有笔记（模型在对话中调用 note_add 会写入这里）/),
    ).toBeInTheDocument();
  });
});
