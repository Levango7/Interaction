import { render, screen, waitFor } from "@testing-library/react";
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
  it("目录可点击进入；文件仅静态展示，不是无效按钮", async () => {
    render(<LibraryView workspace={workspace} />);

    expect(await screen.findByText(/预览尚未接入/)).toBeInTheDocument();
    const dirButton = await screen.findByRole("button", { name: /docs/ });
    expect(screen.getByText("README.md").closest("button")).toBeNull();
    expect(screen.getByText("README.md").closest(".file-row-static")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /README\.md/ })).toBeNull();

    await userEvent.click(dirButton);
    await waitFor(() =>
      expect(calls.some((url) => url.endsWith("/api/workspaces/w-1/files?path=docs"))).toBe(true),
    );
    expect(await screen.findByText("note.txt")).toBeInTheDocument();
    expect(screen.getByText("note.txt").closest("button")).toBeNull();
  });
});
