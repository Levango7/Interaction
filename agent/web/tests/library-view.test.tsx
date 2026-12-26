import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LibraryView } from "../src/components/LibraryView.js";
import type { Workspace } from "../src/lib/types.js";

const workspace: Workspace = {
  id: "w-1",
  projectId: "p-1",
  name: "默认工作区",
  root: "F:/demo",
  isDefault: true,
  createdAt: 0,
  updatedAt: 0,
};

function jsonResponse(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "content-type" ? "application/json" : null,
    },
    json: async () => data,
  } as unknown as Response;
}

let calls: string[];

beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/api/workspaces/w-1/file?path=")) {
      const requested = decodeURIComponent(url.split("?path=")[1] ?? "");
      const content =
        requested === "README.md" ? "# 首页说明\n" : requested === "docs/note.txt" ? "笔记内容\n" : null;
      if (content !== null) {
        return Promise.resolve(
          jsonResponse({
            ok: true,
            data: { path: requested, size: new TextEncoder().encode(content).length, content },
          }),
        );
      }
    }
    if (url.endsWith("/api/workspaces/w-1/files?path=docs")) {
      return Promise.resolve(
        jsonResponse({
          ok: true,
          data: { path: "docs", files: [{ name: "note.txt", path: "docs/note.txt", type: "file" }] },
        }),
      );
    }
    if (url.endsWith("/api/workspaces/w-1/files?path=.")) {
      return Promise.resolve(
        jsonResponse({
          ok: true,
          data: {
            path: ".",
            files: [
              { name: "docs", path: "docs", type: "dir" },
              { name: "README.md", path: "README.md", type: "file" },
            ],
          },
        }),
      );
    }
    return Promise.resolve(
      jsonResponse({ ok: false, error: { code: "unexpected", message: url } }),
    );
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LibraryView 资料库", () => {
  it("目录可点击进入；文件可打开只读预览并关闭", async () => {
    render(<LibraryView workspace={workspace} />);

    const readmeButton = await screen.findByRole("button", {
      name: /预览文件 README\.md/,
    });
    await userEvent.click(readmeButton);
    const dialog = await screen.findByRole("dialog", { name: /README\.md/ });
    expect(await within(dialog).findByText("# 首页说明")).toBeInTheDocument();
    expect(within(dialog).getByText("15 B")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "关闭文件预览" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    const dirButton = await screen.findByRole("button", { name: /进入目录 docs/ });
    await userEvent.click(dirButton);
    await waitFor(() =>
      expect(calls.some((url) => url.endsWith("/api/workspaces/w-1/files?path=docs"))).toBe(true),
    );
    const noteButton = await screen.findByRole("button", {
      name: /预览文件 docs\/note\.txt/,
    });
    await userEvent.click(noteButton);
    expect(await screen.findByText("笔记内容")).toBeInTheDocument();
    expect(calls.some((url) => url.includes("/api/workspaces/w-1/file?path=docs%2Fnote.txt"))).toBe(
      true,
    );
  });
});
