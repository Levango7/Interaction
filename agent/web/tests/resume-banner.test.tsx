import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App.js";
import type { Session, SessionDetail } from "../src/lib/types.js";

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
  title: "可续跑会话",
  status: "failed",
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
          /* 保持 SSE 打开；本测试只关心 HTTP 续跑请求与横幅状态。 */
        }),
    }),
  },
} as unknown as Response;

let resumeBodies: Array<Record<string, unknown>>;
let resumable: SessionDetail["resumable"];

function fetchRouter(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  const raw = typeof init?.body === "string" ? init.body : "";
  const body: Record<string, unknown> = raw ? JSON.parse(raw) : {};

  if (url === "/api/health") return Promise.resolve(jsonResponse({ ok: true, data: health }));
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
  if (url === "/api/tools") return Promise.resolve(jsonResponse({ ok: true, data: { tools: [] } }));
  if (url === "/api/tasks") return Promise.resolve(jsonResponse({ ok: true, data: { tasks: [] } }));
  if (url === "/api/sessions/s-1" && method === "GET") {
    return Promise.resolve(
      jsonResponse({
        ok: true,
        data: {
          session,
          messages: [],
          plan: { sessionId: session.id, steps: [], updatedAt: 0 },
          approvals: [],
          lastSeq: 0,
          activeRunId: null,
          activeRunPermissionMode: null,
          resumable,
        } satisfies SessionDetail,
      }),
    );
  }
  if (url === "/api/sessions/s-1/resume" && method === "POST") {
    resumeBodies.push(body);
    return Promise.resolve(jsonResponse({ ok: true, data: { runId: "run-resumed" } }, true, 202));
  }
  if (url.includes("/events?")) return Promise.resolve(pendingStream);
  if (url.includes("/context?")) {
    return Promise.resolve(jsonResponse({ ok: true, data: { context: null } }));
  }
  return Promise.resolve(
    jsonResponse({ ok: false, error: { code: "unexpected", message: url } }, false, 404),
  );
}

beforeEach(() => {
  resumeBodies = [];
  resumable = {
    status: "failed",
    goal: "fix the build",
    lastError: "ECONNRESET",
    mode: "code",
    updatedAt: 10,
  };
  /* Composer 选中的 agent mode 存在 localStorage；带上它验证续跑沿用当前界面选择。 */
  window.localStorage.setItem("prism.mode.v1", "code");
  vi.stubGlobal("fetch", fetchRouter);
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("可续跑横幅", () => {
  it("会话详情带 resumable 时显示继续入口；点击 POST /resume 带上当前审批策略与模式", async () => {
    render(<App />);
    const banner = await screen.findByTestId("resume-banner");
    expect(banner.textContent).toContain("上次运行未完成");
    await userEvent.click(within(banner).getByRole("button", { name: "继续运行" }));
    await waitFor(() =>
      expect(resumeBodies).toEqual([{ permissionMode: "ask", mode: "code" }]),
    );
    await waitFor(() => expect(screen.queryByTestId("resume-banner")).toBeNull());
  });

  it("已取消的 checkpoint 文案如实说明，仍可从断点继续", async () => {
    resumable = {
      status: "cancelled",
      goal: "write the report",
      lastError: "cancelled by user",
      mode: "work",
      updatedAt: 20,
    };
    render(<App />);
    const banner = await screen.findByTestId("resume-banner");
    expect(banner.textContent).toContain("上次运行已取消");
  });

  it("没有 resumable 快照时不显示继续入口", async () => {
    resumable = null;
    render(<App />);
    await screen.findByRole("button", { name: /^审批策略：/ });
    expect(screen.queryByTestId("resume-banner")).toBeNull();
  });
});
