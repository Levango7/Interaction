import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage, Workspace } from "../src/lib/types.js";
import { previewWorkspaceFile } from "../src/lib/api.js";
import { DeliverableStrip } from "../src/ui/Deliverables.js";
import { FilePreviewDialog } from "../src/ui/FilePreview.js";

vi.mock("../src/lib/api.js", () => ({
  previewWorkspaceFile: vi.fn(),
}));

const workspace: Workspace = {
  id: "w-1",
  projectId: "p-1",
  name: "默认工作区",
  root: "F:/work/prism",
  isDefault: true,
  createdAt: 0,
  updatedAt: 0,
};

const mockedPreview = vi.mocked(previewWorkspaceFile);

beforeEach(() => {
  mockedPreview.mockReset();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

afterEach(() => {
  delete (window as typeof window & { prismDesktop?: unknown }).prismDesktop;
  vi.restoreAllMocks();
});

describe("FilePreviewDialog 文件预览", () => {
  it("加载只读内容、复制完整路径并可通过 Escape 关闭", async () => {
    mockedPreview.mockResolvedValue({
      path: "notes/summary.md",
      size: 37,
      content: "发布日期：2026-12-30\n负责人：林舟\n",
    });
    const onClose = vi.fn();
    render(
      <FilePreviewDialog workspace={workspace} path="notes/summary.md" onClose={onClose} />,
    );

    const dialog = await screen.findByRole("dialog", { name: /notes\/summary\.md/ });
    expect(await within(dialog).findByText(/发布日期：2026-12-30/)).toBeInTheDocument();
    expect(within(dialog).getByText("37 B")).toBeInTheDocument();
    expect(mockedPreview).toHaveBeenCalledWith("w-1", "notes/summary.md");

    await userEvent.click(
      within(dialog).getByRole("button", { name: /复制完整路径/ }),
    );
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "F:/work/prism/notes/summary.md",
    );
    expect(
      await within(dialog).findByRole("button", { name: /已复制完整路径/ }),
    ).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("把后端的大文件错误转成用户能理解的中文说明", async () => {
    mockedPreview.mockRejectedValue(
      new Error("file is too large to preview (max 200 KB)"),
    );
    render(
      <FilePreviewDialog workspace={workspace} path="huge.txt" onClose={() => undefined} />,
    );
    expect(await screen.findByText("文件超过 200 KB，暂不支持预览。")).toBeInTheDocument();
  });

  it("桌面端可通过主进程把文件显示在系统文件夹中", async () => {
    mockedPreview.mockResolvedValue({
      path: "notes/summary.md",
      size: 3,
      content: "ok\n",
    });
    const revealFile = vi.fn().mockResolvedValue({ ok: true });
    Object.defineProperty(window, "prismDesktop", {
      configurable: true,
      value: { isDesktop: true, revealFile },
    });
    render(
      <FilePreviewDialog workspace={workspace} path="notes/summary.md" onClose={() => undefined} />,
    );
    expect(await screen.findByText("ok")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "在文件夹中显示" }),
    );
    expect(revealFile).toHaveBeenCalledWith("F:/work/prism", "notes/summary.md");
    expect(
      await screen.findByRole("button", { name: "已在文件夹中显示" }),
    ).toBeInTheDocument();
  });
});

describe("DeliverableStrip 本次产出", () => {
  it("把对话里成功写出的文件放在结果旁，点击可预览", async () => {
    mockedPreview.mockResolvedValue({
      path: "notes/summary.md",
      size: 12,
      content: "发布摘要内容",
    });
    const messages: ChatMessage[] = [
      {
        id: "t1",
        sessionId: "s-1",
        seq: 1,
        role: "tool",
        content: JSON.stringify({ path: "notes\\summary.md", bytes: 12 }),
        createdAt: 1,
        toolName: "workspace_write",
      },
      {
        id: "t2",
        sessionId: "s-1",
        seq: 2,
        role: "tool",
        content: '{"path":"notes/deleted.md"}',
        createdAt: 2,
        toolName: "workspace_delete",
      },
      {
        id: "a1",
        sessionId: "s-1",
        seq: 3,
        role: "assistant",
        content: "已完成，摘要写在 notes/summary.md。",
        createdAt: 3,
      },
    ];
    render(<DeliverableStrip messages={messages} workspace={workspace} running={false} />);

    expect(screen.getByRole("heading", { name: "文件已写好，可以直接打开" })).toBeInTheDocument();
    const open = screen.getByRole("button", { name: /打开产出文件 notes\/summary\.md/ });
    expect(screen.queryByText("deleted.md")).toBeNull();
    await userEvent.click(open);
    expect(await screen.findByRole("dialog", { name: /notes\/summary\.md/ })).toBeInTheDocument();
    expect(await screen.findByText("发布摘要内容")).toBeInTheDocument();
  });
});
