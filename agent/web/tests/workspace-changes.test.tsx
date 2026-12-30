import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App.js";
import type { Session, SessionDetail, WorkspaceChange } from "../src/lib/types.js";
import {
  ChangesPanel,
  buildChangeDiff,
} from "../src/ui/ChangesPanel.js";

function change(overrides: Partial<WorkspaceChange> = {}): WorkspaceChange {
  return {
    id: "chg-1",
    sessionId: "s-1",
    runId: "run-1",
    toolCallId: "call-1",
    tool: "workspace_write",
    path: "notes/a.md",
    beforeText: "hello v1\n",
    afterText: "hello v2\n",
    existedBefore: true,
    trashedTo: null,
    workspaceRoot: "F:/demo",
    gitDir: null,
    createdAt: 10,
    revertedAt: null,
    ...overrides,
  };
}

describe("buildChangeDiff 行级差异", () => {
  it("编辑：公共前后缀保留为上下文，中间按删旧→加新展示", () => {
    const diff = buildChangeDiff(
      change({
        tool: "workspace_edit",
        beforeText: "a\nb\nc\n",
        afterText: "a\nB\nc\n",
      }),
    );
    expect(diff.note).toBeNull();
    expect(diff.lines).toEqual([
      { kind: "ctx", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "B" },
      { kind: "ctx", text: "c" },
      { kind: "ctx", text: "" },
    ]);
  });

  it("新建文件全是新增；删除文件全是删除；move 只给说明", () => {
    const created = buildChangeDiff(
      change({
        tool: "workspace_write",
        existedBefore: false,
        beforeText: null,
        afterText: "new 1\nnew 2",
      }),
    );
    expect(created.lines).toEqual([
      { kind: "add", text: "new 1" },
      { kind: "add", text: "new 2" },
    ]);

    const deleted = buildChangeDiff(
      change({ tool: "workspace_delete", beforeText: "gone", afterText: null }),
    );
    expect(deleted.lines).toEqual([{ kind: "del", text: "gone" }]);

    const moved = buildChangeDiff(
      change({
        tool: "workspace_move",
        path: "b.md",
        fromPath: "a.md",
        beforeText: null,
        afterText: null,
      }),
    );
    expect(moved.lines).toEqual([]);
    expect(moved.note).toContain("a.md");
    expect(moved.note).toContain("b.md");
  });
});

describe("ChangesPanel 文件变更面板", () => {
  it("展示路径/类型，展开看差异并点击撤销回调 id", async () => {
    const onRevert = vi.fn(async () => true);
    render(
      <ChangesPanel changes={[change()]} running={false} onRevert={onRevert} />,
    );
    const panel = screen.getByTestId("workspace-changes");
    expect(within(panel).getByText("文件变更")).toBeInTheDocument();
    expect(within(panel).getByText("notes/a.md")).toBeInTheDocument();
    expect(within(panel).getByText("写入")).toBeInTheDocument();

    const row = within(panel).getByTestId("workspace-change");
    await userEvent.click(within(row).getByText("notes/a.md"));
    const diff = within(row).getByLabelText("变更差异");
    expect(diff.textContent).toContain("- hello v1");
    expect(diff.textContent).toContain("+ hello v2");

    await userEvent.click(within(row).getByRole("button", { name: "撤销此修改" }));
    expect(onRevert).toHaveBeenCalledWith("chg-1");
  });

  it("运行中按钮禁用；已撤销的行显示已撤销且不再提供撤销按钮", () => {
    const { rerender } = render(
      <ChangesPanel
        changes={[change({ id: "chg-run" })]}
        running
        onRevert={vi.fn(async () => true)}
      />,
    );
    const button = screen.getByRole("button", { name: "运行中不可撤销" });
    expect(button).toBeDisabled();

    rerender(
      <ChangesPanel
        changes={[change({ id: "chg-done", revertedAt: 99 })]}
        running={false}
        onRevert={vi.fn(async () => true)}
      />,
    );
    const panel = screen.getByTestId("workspace-changes");
    expect(within(panel).getByText("已撤销")).toBeInTheDocument();
    expect(within(panel).getByText("已恢复到此修改之前的状态")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "撤销此修改" })).toBeNull();
  });

  it("没有任何变更时不渲染面板", () => {
    const { container } = render(
      <ChangesPanel changes={[]} running={false} onRevert={vi.fn(async () => true)} />,
    );
    expect(container.firstChild).toBeNull();
  });
});

const health = {
  name: "prism-agent",
  version: "0.1.0",
  model: { name: "prism-demo", demo: false },
  defaultModel: "prism-demo",
  models: [{ name: "prism-demo", demo: false }],
  providers: [],
  shell: { enabled: false },
  workspace: "F:/demo",
  uptimeMs: 0,
};

const session: Session = {
  id: "s-1",
  title: "变更会话",
  status: "idle",
  model: "prism-demo",
  projectId: "p-1",
  workspaceId: "w-1",
  workspace: "F:/demo",
  scope: "local",
  permissionMode: "ask",
  createdAt: 0,
  updatedAt: 1,
};

function jsonResponse(data: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "content-type" ? "application/json" : null,
    },
    json: async () => data,
  } as unknown as Response;
}

const pendingStream = {
  ok: true,
  body: {
    getReader: () => ({
      read: () =>
        new Promise<ReadableStreamReadResult<Uint8Array>>(() => {
          /* 保持 SSE 打开；本测试只关心 HTTP 变更列表与撤销请求。 */
        }),
    }),
  },
} as unknown as Response;

describe("会话内文件变更面板（App 集成）", () => {
  let serverChange: WorkspaceChange;
  let revertCalls: string[];

  beforeEach(() => {
    revertCalls = [];
    serverChange = change({
      tool: "workspace_edit",
      beforeText: "before line\n",
      afterText: "after line\n",
    });
    window.localStorage.setItem("prism.mode.v1", "code");
    vi.stubGlobal(
      "fetch",
      (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (url === "/api/health") {
          return Promise.resolve(jsonResponse({ ok: true, data: health }));
        }
        if (url === "/api/sessions" && method === "GET") {
          return Promise.resolve(jsonResponse({ ok: true, data: { sessions: [session] } }));
        }
        if (url === "/api/projects") {
          return Promise.resolve(
            jsonResponse({
              ok: true,
              data: { projects: [], defaultProjectId: "", defaultWorkspaceId: "" },
            }),
          );
        }
        if (url === "/api/tools") {
          return Promise.resolve(jsonResponse({ ok: true, data: { tools: [] } }));
        }
        if (url === "/api/tasks") {
          return Promise.resolve(jsonResponse({ ok: true, data: { tasks: [] } }));
        }
        if (url === "/api/sessions/s-1" && method === "GET") {
          return Promise.resolve(
            jsonResponse({
              ok: true,
              data: {
                session,
                messages: [
                  {
                    id: "m-1",
                    sessionId: session.id,
                    seq: 1,
                    role: "user",
                    content: "帮我改这个文件",
                    createdAt: 0,
                  },
                ],
                plan: { sessionId: session.id, steps: [], updatedAt: 0 },
                approvals: [],
                lastSeq: 0,
                activeRunId: null,
                activeRunPermissionMode: null,
                resumable: null,
              } satisfies SessionDetail,
            }),
          );
        }
        if (url.startsWith("/api/sessions/s-1/changes") && method === "GET") {
          return Promise.resolve(
            jsonResponse({ ok: true, data: { changes: [serverChange] } }),
          );
        }
        if (url === "/api/sessions/s-1/changes/chg-1/revert" && method === "POST") {
          revertCalls.push(url);
          serverChange = { ...serverChange, revertedAt: 123 };
          return Promise.resolve(
            jsonResponse({ ok: true, data: { change: serverChange } }),
          );
        }
        if (url.includes("/events?")) return Promise.resolve(pendingStream);
        if (url.includes("/context?")) {
          return Promise.resolve(jsonResponse({ ok: true, data: { context: null } }));
        }
        return Promise.resolve(
          jsonResponse({ ok: false, error: { code: "unexpected", message: url } }, false, 404),
        );
      },
    );
  });

  afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("加载会话变更、展开看差异、点击撤销后 POST 并显示已撤销", async () => {
    render(<App />);
    const panel = await screen.findByTestId("workspace-changes");
    expect(within(panel).getByText("编辑")).toBeInTheDocument();
    expect(within(panel).getByText("notes/a.md")).toBeInTheDocument();

    const row = within(panel).getByTestId("workspace-change");
    await userEvent.click(within(row).getByText("notes/a.md"));
    const diff = within(row).getByLabelText("变更差异");
    expect(diff.textContent).toContain("- before line");
    expect(diff.textContent).toContain("+ after line");

    await userEvent.click(within(row).getByRole("button", { name: "撤销此修改" }));
    await waitFor(() =>
      expect(revertCalls).toEqual(["/api/sessions/s-1/changes/chg-1/revert"]),
    );
    await waitFor(() =>
      expect(within(panel).getByText("已撤销")).toBeInTheDocument(),
    );
    expect(within(panel).queryByRole("button", { name: "撤销此修改" })).toBeNull();
  });
});
