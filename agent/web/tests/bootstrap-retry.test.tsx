import { render, screen, waitFor } from "@testing-library/react";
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
  id: "s1",
  title: "新会话",
  status: "idle",
  model: "prism-demo",
  projectId: "p-1",
  workspaceId: "w-1",
  workspace: "F:/demo",
  scope: "local",
  createdAt: 0,
  updatedAt: 0,
  permissionMode: "ask",
};

let failHealth = true;
let healthCalls = 0;
let sessionCreated = false;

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

function detail(): SessionDetail {
  return {
    session,
    messages: [],
    plan: { sessionId: session.id, steps: [], updatedAt: 0 },
    approvals: [],
    lastSeq: 0,
    activeRunId: null,
    activeRunPermissionMode: null,
  };
}

const pendingEventStream = {
  ok: true,
  body: {
    getReader: () => ({
      read: () => new Promise(() => undefined),
    }),
  },
} as unknown as Response;

function fetchRouter(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  if (url === "/api/health") {
    healthCalls += 1;
    if (failHealth) return Promise.reject(new TypeError("Failed to fetch"));
    return Promise.resolve(jsonResponse({ ok: true, data: health }));
  }
  if (url === "/api/sessions" && method === "GET") {
    return Promise.resolve(
      jsonResponse({
        ok: true,
        data: { sessions: sessionCreated ? [session] : [] },
      }),
    );
  }
  if (url === "/api/sessions" && method === "POST") {
    sessionCreated = true;
    return Promise.resolve(jsonResponse({ ok: true, data: { session } }));
  }
  if (url === "/api/sessions/s1" && method === "GET") {
    return Promise.resolve(jsonResponse({ ok: true, data: detail() }));
  }
  if (url.startsWith("/api/sessions/s1/events")) {
    return Promise.resolve(pendingEventStream);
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
  if (url.startsWith("/api/tasks")) {
    return Promise.resolve(jsonResponse({ ok: true, data: { tasks: [] } }));
  }
  return Promise.resolve(
    jsonResponse(
      { ok: false, error: { code: "unexpected", message: url } },
      false,
      404,
    ),
  );
}

beforeEach(() => {
  failHealth = true;
  healthCalls = 0;
  sessionCreated = false;
  vi.stubGlobal("fetch", fetchRouter);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("bootstrap retry", () => {
  it("首次 bootstrap 失败显示重试入口；重试后恢复应用而不是只能刷新", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "无法连接 Prism 内核" }),
    ).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "重试连接" });
    expect(healthCalls).toBeGreaterThanOrEqual(1);

    failHealth = false;
    await user.click(retry);

    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: "无法连接 Prism 内核" }),
      ).not.toBeInTheDocument();
    });
    await waitFor(() => expect(healthCalls).toBeGreaterThanOrEqual(2));
    expect(screen.queryByRole("button", { name: "重试连接" })).not.toBeInTheDocument();
  });
});
