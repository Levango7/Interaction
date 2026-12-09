import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App.js";
import type {
  PermissionMode,
  Session,
  SessionDetail,
  UsageSnapshot,
} from "../src/lib/types.js";

/**
 * 权限模式四档的端到端断言：不 mock api.ts，而是给全局 fetch 装一个按路径分发的
 * 假内核。这样「PATCH /api/sessions/:id 的请求体」和「send 带的 permissionMode」
 * 都是真实经过 request() 序列化后的值，而不是对调用次数的替身断言。
 */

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

const usage: UsageSnapshot = {
  estimatedContextTokens: 0,
  contextTokenBudget: 100,
  messagesInContext: 0,
  breakdown: {
    systemTokens: 0,
    messageTokens: 0,
    toolResultTokens: 0,
    toolDefinitionTokens: 0,
  },
};

function makeSession(
  id: string,
  title: string,
  permissionMode: PermissionMode,
  updatedAt: number,
): Session {
  return {
    id,
    title,
    status: "idle",
    model: "prism-demo",
    projectId: "p-1",
    workspaceId: "w-1",
    workspace: "F:/demo",
    scope: "local",
    createdAt: 0,
    updatedAt,
    permissionMode,
  };
}

/** 只实现 request()/streamEvents() 真正读到的字段，避免依赖 jsdom 的 Response 实现。 */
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

/** SSE 保持 pending：让重连逻辑停在第一次连接，不在测试结束后继续 set state。 */
const pendingEventStream = {
  ok: true,
  body: {
    getReader: () => ({
      read: () => new Promise<ReadableStreamReadResult<Uint8Array>>(() => {}),
    }),
  },
} as unknown as Response;

let sessions: Session[];
let patchCalls: Array<{ url: string; permissionMode: PermissionMode }>;
let sendBodies: Array<Record<string, unknown>>;

function detailFor(id: string): SessionDetail {
  const session = sessions.find((item) => item.id === id) ?? sessions[0]!;
  return {
    session,
    messages: [],
    plan: { sessionId: id, steps: [], updatedAt: 0 },
    approvals: [],
    lastSeq: 0,
    activeRunId: null,
  };
}

function fetchRouter(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  const raw = typeof init?.body === "string" ? init.body : "";
  const body: Record<string, unknown> = raw ? JSON.parse(raw) : {};

  if (url === "/api/health") {
    return Promise.resolve(jsonResponse({ ok: true, data: health }));
  }
  if (url === "/api/sessions" && method === "GET") {
    return Promise.resolve(jsonResponse({ ok: true, data: { sessions } }));
  }
  if (url === "/api/projects") {
    return Promise.resolve(
      jsonResponse({
        ok: true,
        data: {
          projects: [],
          defaultProjectId: "",
          defaultWorkspaceId: "",
        },
      }),
    );
  }
  if (url === "/api/tools") {
    return Promise.resolve(jsonResponse({ ok: true, data: { tools: [] } }));
  }
  if (url === "/api/tasks") {
    return Promise.resolve(jsonResponse({ ok: true, data: { tasks: [] } }));
  }

  const sessionPath = /^\/api\/sessions\/([^/?]+)$/.exec(url);
  if (sessionPath) {
    const id = decodeURIComponent(sessionPath[1] ?? "");
    if (method === "GET") {
      return Promise.resolve(jsonResponse({ ok: true, data: detailFor(id) }));
    }
    if (method === "PATCH" && typeof body.permissionMode === "string") {
      const permissionMode = body.permissionMode as PermissionMode;
      patchCalls.push({ url, permissionMode });
      sessions = sessions.map((item) =>
        item.id === id ? { ...item, permissionMode } : item,
      );
      return Promise.resolve(
        jsonResponse({
          ok: true,
          data: { session: sessions.find((item) => item.id === id) },
        }),
      );
    }
  }

  const messagePath = /^\/api\/sessions\/([^/?]+)\/messages$/.exec(url);
  if (messagePath && method === "POST") {
    sendBodies.push(body);
    return Promise.resolve(jsonResponse({ ok: true, data: { runId: "run-1" } }));
  }
  if (url.includes("/context?")) {
    return Promise.resolve(jsonResponse({ ok: true, data: { context: usage } }));
  }
  if (url.includes("/events?")) {
    return Promise.resolve(pendingEventStream);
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
  sessions = [
    makeSession("s-ask", "询问会话", "ask", 200),
    makeSession("s-plan", "计划会话", "plan", 100),
  ];
  patchCalls = [];
  sendBodies = [];
  vi.stubGlobal("fetch", fetchRouter);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openPermissionList() {
  await userEvent.click(await screen.findByRole("button", { name: "审批策略" }));
  return screen.findByRole("listbox", { name: "审批策略" });
}

async function pickPermission(label: RegExp) {
  const listbox = await openPermissionList();
  await userEvent.click(within(listbox).getByRole("option", { name: label }));
}

describe("权限模式四档（PR-006）", () => {
  it("四档都能在下拉里选到，文案如实且互不重复", async () => {
    render(<App />);
    const listbox = await openPermissionList();
    const options = within(listbox).getAllByRole("option");

    expect(options).toHaveLength(4);
    const texts = options.map((option) => option.textContent ?? "");
    expect(new Set(texts).size).toBe(4);
    expect(texts[0]).toContain("需审批");
    expect(texts[1]).toContain("只读");
    expect(texts[2]).toContain("仅计划");
    expect(texts[2]).toContain("不执行工具");
    expect(texts[3]).toContain("编辑免批");
    // acceptEdits 不能被误读成「全部放开」：菜单里必须写明命令仍需审批。
    expect(texts[3]).toContain("命令仍审批");
  });

  it("切换档位触发 PATCH /api/sessions/:id，请求体是对应值", async () => {
    render(<App />);
    const cases: Array<[RegExp, PermissionMode]> = [
      [/只读/, "read-only"],
      [/仅计划/, "plan"],
      [/编辑免批/, "acceptEdits"],
      [/需审批/, "ask"],
    ];
    for (const [label, expected] of cases) {
      await pickPermission(label);
      await waitFor(() =>
        expect(patchCalls.at(-1)?.permissionMode).toBe(expected),
      );
      expect(patchCalls.at(-1)?.url).toBe("/api/sessions/s-ask");
    }
    expect(patchCalls).toHaveLength(4);
  });

  it("切换会话时下拉显示该会话的 permissionMode，不沿用上一个会话", async () => {
    render(<App />);
    const trigger = await screen.findByRole("button", { name: "审批策略" });
    expect(trigger.textContent).toContain("需审批");

    // 先把当前会话改成编辑免批，再切到本来就是 plan 的另一个会话。
    await pickPermission(/编辑免批/);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "审批策略" }).textContent).toContain(
        "编辑免批",
      ),
    );

    await userEvent.click(screen.getByRole("button", { name: "切换会话" }));
    const menu = await screen.findByRole("menu", { name: "会话列表" });
    await userEvent.click(
      within(menu).getByRole("menuitemradio", { name: /计划会话/ }),
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "审批策略" }).textContent).toContain(
        "仅计划",
      ),
    );
    expect(screen.getByRole("button", { name: "审批策略" }).textContent).not.toContain(
      "编辑免批",
    );

    const listbox = await openPermissionList();
    const selected = within(listbox).getByRole("option", { selected: true });
    expect(selected.textContent).toContain("仅计划");
  });

  it("send 带的 permissionMode 与当前下拉一致", async () => {
    render(<App />);
    await pickPermission(/仅计划/);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "审批策略" }).textContent).toContain(
        "仅计划",
      ),
    );

    await userEvent.type(
      await screen.findByPlaceholderText("描述任务，或引用当前工作区文件…"),
      "给我一个计划",
    );
    await userEvent.click(screen.getByRole("button", { name: "发送" }));

    await waitFor(() => expect(sendBodies).toHaveLength(1));
    expect(sendBodies[0]?.permissionMode).toBe("plan");
    expect(sendBodies[0]?.content).toBe("给我一个计划");
  });
});
