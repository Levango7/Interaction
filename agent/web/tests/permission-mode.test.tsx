import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App.js";
import type {
  Approval,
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

/** 可控 SSE：入队的帧在下一次 read() 时发出；队列空时保持 pending，避免重连刷屏。 */
interface TestEvent {
  seq: number;
  sessionId: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: number;
}

let eventFrames: Uint8Array[] = [];
const eventWaiters: Array<
  (result: ReadableStreamReadResult<Uint8Array>) => void
> = [];

function pushEvent(frame: TestEvent): void {
  const chunk = new TextEncoder().encode(
    "data: " + JSON.stringify(frame) + "\n\n",
  );
  const waiter = eventWaiters.shift();
  if (waiter) waiter({ done: false, value: chunk });
  else eventFrames.push(chunk);
}

const injectableEventStream = {
  ok: true,
  body: {
    getReader: () => ({
      read: () => {
        const queued = eventFrames.shift();
        if (queued) return Promise.resolve({ done: false, value: queued });
        return new Promise<ReadableStreamReadResult<Uint8Array>>((resolve) => {
          eventWaiters.push(resolve);
        });
      },
    }),
  },
} as unknown as Response;

let sessions: Session[];
let patchCalls: Array<{ url: string; permissionMode: PermissionMode }>;
let sendBodies: Array<Record<string, unknown>>;
let holdPermissionPatches: boolean;
let permissionPatchReleases: Array<() => void>;
let activeRunIdBySession: Record<string, string | null>;
let activeRunPermissionModeBySession: Record<string, PermissionMode | null>;
let approvalsBySession: Record<string, Approval[]>;

function detailFor(id: string): SessionDetail {
  const session = sessions.find((item) => item.id === id) ?? sessions[0]!;
  return {
    session,
    messages: [],
    plan: { sessionId: id, steps: [], updatedAt: 0 },
    approvals: approvalsBySession[id] ?? [],
    lastSeq: 0,
    activeRunId: activeRunIdBySession[id] ?? null,
    activeRunPermissionMode: activeRunPermissionModeBySession[id] ?? null,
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
      const apply = () => {
        sessions = sessions.map((item) =>
          item.id === id ? { ...item, permissionMode } : item,
        );
        return jsonResponse({
          ok: true,
          data: { session: sessions.find((item) => item.id === id) },
        });
      };
      if (holdPermissionPatches) {
        return new Promise<Response>((resolve) => {
          permissionPatchReleases.push(() => resolve(apply()));
        });
      }
      return Promise.resolve(apply());
    }
    if (method === "PATCH" && typeof body.archived === "boolean") {
      const archived = body.archived;
      sessions = sessions.map((item) =>
        item.id === id ? { ...item, archived } : item,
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
    return Promise.resolve(injectableEventStream);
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
  holdPermissionPatches = false;
  permissionPatchReleases = [];
  activeRunIdBySession = {};
  activeRunPermissionModeBySession = {};
  approvalsBySession = {};
  eventFrames = [];
  // 上一测试残留的 pending reader 全部收尾，避免跨用例串帧。
  for (const waiter of eventWaiters.splice(0)) {
    waiter({ done: true, value: undefined });
  }
  vi.stubGlobal("fetch", fetchRouter);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openPermissionList() {
  await userEvent.click(await screen.findByRole("button", { name: /^审批策略：/ }));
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
    const skipLink = screen.getByRole("link", { name: "跳到主要内容" });
    expect(skipLink).toHaveAttribute("href", "#prism-main");
    expect(document.getElementById("prism-main")).not.toBeNull();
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
    const trigger = await screen.findByRole("button", { name: /^审批策略：/ });
    expect(trigger.textContent).toContain("需审批");

    // 先把当前会话改成编辑免批，再切到本来就是 plan 的另一个会话。
    await pickPermission(/编辑免批/);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^审批策略：/ }).textContent).toContain(
        "编辑免批",
      ),
    );

    await userEvent.click(screen.getByRole("button", { name: "切换会话" }));
    const menu = await screen.findByRole("menu", { name: "会话列表" });
    await userEvent.click(
      within(menu).getByRole("menuitemradio", { name: /计划会话/ }),
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^审批策略：/ }).textContent).toContain(
        "仅计划",
      ),
    );
    expect(screen.getByRole("button", { name: /^审批策略：/ }).textContent).not.toContain(
      "编辑免批",
    );

    const listbox = await openPermissionList();
    const selected = within(listbox).getByRole("option", { selected: true });
    expect(selected.textContent).toContain("仅计划");
  });

  it("快速切换档位时，晚到的旧 PATCH 响应不会覆盖最新选择", async () => {
    holdPermissionPatches = true;
    render(<App />);

    await pickPermission(/只读/);
    await waitFor(() => expect(patchCalls).toHaveLength(1));
    await pickPermission(/编辑免批/);
    await waitFor(() => expect(patchCalls).toHaveLength(2));
    expect(permissionPatchReleases).toHaveLength(2);

    // 最新请求先返回，然后把旧的“只读”响应放回来。
    permissionPatchReleases[1]?.();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^审批策略：/ }).textContent,
      ).toContain("编辑免批"),
    );
    permissionPatchReleases[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      screen.getByRole("button", { name: /^审批策略：/ }).textContent,
    ).toContain("编辑免批");
    expect(
      screen.getByRole("button", { name: /^审批策略：/ }).textContent,
    ).not.toContain("只读");
  });

  it("send 带的 permissionMode 与当前下拉一致", async () => {
    render(<App />);
    await pickPermission(/仅计划/);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^审批策略：/ }).textContent).toContain(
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

  it("run.started 的生效值与会话默认不同时显示对照，终态后清除", async () => {
    render(<App />);
    await screen.findByRole("button", { name: /^审批策略：/ });
    expect(screen.queryByText(/本次运行实际生效/)).toBeNull();

    pushEvent({
      seq: 1,
      sessionId: "s-ask",
      type: "run.started",
      payload: { runId: "run-a", permissionMode: "acceptEdits" },
      createdAt: 0,
    });

    expect(
      await screen.findByText(
        "本次运行实际生效：编辑免批，命令仍审批 / 会话默认：除只读工具外均需审批",
      ),
    ).toBeInTheDocument();
    // 本次覆盖绝不改写下拉：下拉仍显示会话持久值。
    expect(
      screen.getByRole("button", { name: /^审批策略：/ }).textContent,
    ).toContain("需审批");

    pushEvent({
      seq: 2,
      sessionId: "s-ask",
      type: "run.completed",
      payload: { runId: "run-a" },
      createdAt: 0,
    });
    await waitFor(() =>
      expect(screen.queryByText(/本次运行实际生效/)).toBeNull(),
    );
  });

  it("切会话后本次生效值重置，不沿用上一个会话", async () => {
    activeRunIdBySession["s-ask"] = "run-persisted";
    activeRunPermissionModeBySession["s-ask"] = "acceptEdits";
    render(<App />);
    expect(
      await screen.findByText(
        "本次运行实际生效：编辑免批，命令仍审批 / 会话默认：除只读工具外均需审批",
      ),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "切换会话" }));
    const menu = await screen.findByRole("menu", { name: "会话列表" });
    await userEvent.click(
      within(menu).getByRole("menuitemradio", { name: /计划会话/ }),
    );
    await waitFor(() =>
      expect(screen.queryByText(/本次运行实际生效/)).toBeNull(),
    );
  });

  it("session.updated 只改会话持久值，不改本次 run 的生效值", async () => {
    pushEvent({
      seq: 1,
      sessionId: "s-ask",
      type: "run.started",
      payload: { runId: "run-a", permissionMode: "acceptEdits" },
      createdAt: 0,
    });
    render(<App />);
    expect(
      await screen.findByText(
        "本次运行实际生效：编辑免批，命令仍审批 / 会话默认：除只读工具外均需审批",
      ),
    ).toBeInTheDocument();

    pushEvent({
      seq: 2,
      sessionId: "s-ask",
      type: "session.updated",
      payload: { session: { ...sessions[0]!, permissionMode: "read-only" } },
      createdAt: 0,
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^审批策略：/ }).textContent,
      ).toContain("只读"),
    );
    expect(
      screen.getByText(
        "本次运行实际生效：编辑免批，命令仍审批 / 会话默认：写操作将被拒绝",
      ),
    ).toBeInTheDocument();
  });

  it("从非 chat 视图点审批通知，会回到 chat 并露出真实审批卡", async () => {
    approvalsBySession["s-ask"] = [
      {
        id: "ap-1",
        sessionId: "s-ask",
        runId: "run-1",
        toolCallId: "tc-1",
        toolName: "workspace_write",
        args: { path: "demo/hello.md" },
        status: "pending",
        createdAt: 0,
      },
    ];
    render(<App />);
    await screen.findByText("需要你确认");

    await userEvent.click(await screen.findByRole("button", { name: "任务" }));
    expect(
      await screen.findByText("今天想让我做什么？"),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^通知中心/ }));
    const notificationPanel = await screen.findByRole("dialog", {
      name: "通知中心",
    });
    expect(notificationPanel).toBeInTheDocument();
    expect(within(notificationPanel).queryByRole("banner")).toBeNull();
    await userEvent.click(
      await screen.findByRole("button", { name: /待审批：写入文件/ }),
    );

    await waitFor(() =>
      expect(
        screen.getByPlaceholderText("描述任务，或引用当前工作区文件…"),
      ).toBeInTheDocument(),
    );
    expect(screen.getAllByText("写入文件").length).toBeGreaterThan(0);
  });

  it("侧栏可进会话历史；归档走 PATCH 并同步列表与筛选", async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "会话历史" }));
    expect(
      await screen.findByRole("heading", { name: "会话历史" }),
    ).toBeInTheDocument();
    expect(screen.getByText("询问会话")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "归档会话 询问会话" }));
    await waitFor(() =>
      expect(sessions.find((item) => item.id === "s-ask")?.archived).toBe(true),
    );
    expect(
      await screen.findByRole("button", { name: "取消归档会话 询问会话" }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^已归档/ }));
    expect(screen.getByText("询问会话")).toBeInTheDocument();
    expect(screen.queryByText("计划会话")).toBeNull();
  });
});
