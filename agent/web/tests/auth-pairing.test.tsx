import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App.js";
import { setAuthToken } from "../src/lib/api.js";
import type { Session, SessionDetail } from "../src/lib/types.js";

const REQUIRED_TOKEN = "pair-secret";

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

const pendingEventStream = {
  ok: true,
  body: {
    getReader: () => ({
      read: () => new Promise(() => undefined),
    }),
  },
} as unknown as Response;

const authorizedRequests: string[] = [];
let sessionCreated = false;

function fetchRouter(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  if (url === "/api/health") {
    return Promise.resolve(jsonResponse({ ok: true, data: health }));
  }
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const authorization = headers.authorization ?? headers.Authorization;
  if (authorization !== "Bearer " + REQUIRED_TOKEN) {
    return Promise.resolve(
      jsonResponse(
        {
          ok: false,
          error: { code: "unauthorized", message: "missing or invalid bearer token" },
        },
        false,
        401,
      ),
    );
  }
  authorizedRequests.push(method + " " + url);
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
  sessionCreated = false;
  authorizedRequests.length = 0;
  window.localStorage.clear();
  window.sessionStorage.clear();
  setAuthToken(null);
  vi.stubGlobal("fetch", fetchRouter);
});

afterEach(() => {
  setAuthToken(null);
  vi.unstubAllGlobals();
});

describe("浏览器端 AGENT_AUTH_TOKEN 配对", () => {
  it("401 时进入配对页；错误令牌给出中文提示；正确令牌带 Bearer 加载且不落浏览器存储", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "需要配对令牌" }),
    ).toBeInTheDocument();
    const input = screen.getByLabelText("访问令牌");
    const submit = screen.getByRole("button", { name: "连接" });
    expect(submit).toBeDisabled();

    await user.type(input, "wrong-token");
    await user.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "令牌不正确或已失效，请重新输入。",
    );
    expect(
      screen.getByRole("heading", { name: "需要配对令牌" }),
    ).toBeInTheDocument();

    const retryInput = screen.getByLabelText("访问令牌");
    await user.type(retryInput, REQUIRED_TOKEN);
    await user.click(screen.getByRole("button", { name: "连接" }));
    expect(
      await screen.findByRole("heading", { name: "今天，想完成什么？" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(authorizedRequests.some((item) => item.startsWith("GET /api/sessions"))).toBe(true),
    );
    expect(window.localStorage.getItem("prism.auth")).toBeNull();
    expect(window.sessionStorage.getItem("prism.auth")).toBeNull();
    expect(JSON.stringify(window.localStorage)).not.toContain(REQUIRED_TOKEN);
    expect(JSON.stringify(window.sessionStorage)).not.toContain(REQUIRED_TOKEN);
    expect(window.location.href).not.toContain(REQUIRED_TOKEN);
  });
});
