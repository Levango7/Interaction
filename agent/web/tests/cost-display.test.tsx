import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App.js";
import { Composer } from "../src/components/Composer.js";
import type {
  Session,
  SessionDetail,
  UsageSnapshot,
  Workspace,
} from "../src/lib/types.js";

const workspace: Workspace = {
  id: "ws",
  projectId: "p",
  name: "默认工作区",
  root: "F:/demo",
  isDefault: true,
  createdAt: 0,
  updatedAt: 0,
};

const baseSnapshot: UsageSnapshot = {
  inputTokens: 2095,
  outputTokens: 121,
  totalTokens: 2216,
  estimatedContextTokens: 811,
  contextTokenBudget: 12000,
  messagesInContext: 10,
  breakdown: {
    systemTokens: 316,
    messageTokens: 368,
    toolResultTokens: 127,
    toolDefinitionTokens: 988,
  },
};

async function openContext(snapshot: UsageSnapshot | null) {
  const onLoadContext = vi.fn().mockResolvedValue(snapshot);
  render(
    <Composer
      disabled={false}
      running={false}
      models={[{ name: "deepseek-chat", demo: false }]}
      defaultModel="deepseek-chat"
      workspace={workspace}
      workspaces={[workspace]}
      onSelectWorkspace={vi.fn()}
      onSend={vi.fn().mockResolvedValue(true)}
      onStop={vi.fn()}
      permissionMode="ask"
      onPermissionModeChange={vi.fn()}
      onLoadContext={onLoadContext}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: /^上下文容量与用量：/ }));
  const dialog = await screen.findByRole("dialog", { name: "上下文容量详情" });
  return { dialog, onLoadContext };
}

describe("Composer 估算金额展示", () => {
  it("内核带了 cost：展示金额与「以账单为准」标注", async () => {
    const { dialog } = await openContext({
      ...baseSnapshot,
      cost: {
        currency: "¥",
        input: 0.00419,
        output: 0.000968,
        total: 0.005158,
        priceInputPerMillion: 2,
        priceOutputPerMillion: 8,
        estimated: true,
      },
    });
    expect(within(dialog).getByTestId("estimated-cost").textContent).toContain("¥0.005158");
    expect(within(dialog).getByTestId("estimated-cost").textContent).toContain("本次估算");
    expect(within(dialog).getByTestId("cost-note").textContent).toContain("以供应商账单为准");
  });

  it("小额金额不显示成 ¥0.00（自适应精度）", async () => {
    const { dialog } = await openContext({
      ...baseSnapshot,
      cost: {
        currency: "$",
        input: 0.0000004,
        output: 0.0000001,
        total: 0.0000005,
        priceInputPerMillion: 0.2,
        priceOutputPerMillion: 0.8,
        estimated: true,
      },
    });
    const text = within(dialog).getByTestId("estimated-cost").textContent ?? "";
    // 5e-7 曾被 toFixed(6) 四舍五入成 "$0"（假绿：不含 "$0.00" 但其实没显示金额）。
    expect(text).toBe("本次估算< $0.000001");
  });

  it("金额恰为 0 显示 ¥0，不伪装成「< 0.000001」", async () => {
    const { dialog } = await openContext({
      ...baseSnapshot,
      cost: {
        currency: "¥",
        input: 0,
        output: 0,
        total: 0,
        priceInputPerMillion: 2,
        priceOutputPerMillion: 8,
        estimated: true,
      },
    });
    const text = within(dialog).getByTestId("estimated-cost").textContent ?? "";
    expect(text).toBe("本次估算¥0");
  });

  it("金额恰为最小精度 1e-6 显示 ¥0.000001，不加「<」上界", async () => {
    const { dialog } = await openContext({
      ...baseSnapshot,
      cost: {
        currency: "¥",
        input: 0.000001,
        output: 0,
        total: 0.000001,
        priceInputPerMillion: 2,
        priceOutputPerMillion: 8,
        estimated: true,
      },
    });
    const text = within(dialog).getByTestId("estimated-cost").textContent ?? "";
    expect(text).toBe("本次估算¥0.000001");
  });

  it("未配单价（无 cost）：只显示 token，不显示金额，也不谎报", async () => {
    const { dialog } = await openContext(baseSnapshot);
    expect(dialog.textContent).toContain("模型报告");
    expect(dialog.textContent).toContain("in 2.1k");
    expect(document.querySelector('[data-testid="estimated-cost"]')).toBeNull();
    expect(document.querySelector('[data-testid="cost-note"]')).toBeNull();
  });
});

/**
 * run 级花费落点：用可控 SSE 假内核驱动 usage.updated 事件，验证金额累计与
 * run 结束后定格。token 统计不走这里，只验证 cost 投影链路。
 */
describe("run 级花费落点（P0-F3）", () => {
  const health = {
    name: "prism-agent",
    version: "0.1.0",
    model: { name: "real-model", demo: false },
    defaultModel: "real-model",
    models: [{ name: "real-model", demo: false }],
    providers: [],
    shell: { enabled: false },
    workspace: "F:/demo",
    uptimeMs: 0,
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

  let eventFrames: Uint8Array[] = [];
  const eventWaiters: Array<
    (result: ReadableStreamReadResult<Uint8Array>) => void
  > = [];

  function pushEvent(frame: {
    seq: number;
    sessionId: string;
    type: string;
    payload: Record<string, unknown>;
    createdAt: number;
  }): void {
    const chunk = new TextEncoder().encode("data: " + JSON.stringify(frame) + "\n\n");
    const waiter = eventWaiters.shift();
    if (waiter) waiter({ done: false, value: chunk });
    else eventFrames.push(chunk);
  }

  const eventStream = {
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

  const session: Session = {
    id: "s-cost",
    title: "花费会话",
    status: "idle",
    model: "real-model",
    projectId: "p",
    workspaceId: "w",
    workspace: "F:/demo",
    scope: "local",
    createdAt: 0,
    updatedAt: 0,
  };
  let runId: string | null = null;

  function detail(): SessionDetail {
    return {
      session,
      messages: [],
      plan: { sessionId: session.id, steps: [], updatedAt: 0 },
      approvals: [],
      lastSeq: 0,
      activeRunId: runId,
      activeRunPermissionMode: null,
    };
  }

  function fetchRouter(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url === "/api/health") return Promise.resolve(jsonResponse({ ok: true, data: health }));
    if (url === "/api/sessions" && method === "GET")
      return Promise.resolve(jsonResponse({ ok: true, data: { sessions: [session] } }));
    if (url === "/api/projects")
      return Promise.resolve(
        jsonResponse({
          ok: true,
          data: { projects: [], defaultProjectId: "", defaultWorkspaceId: "" },
        }),
      );
    if (url === "/api/tools")
      return Promise.resolve(jsonResponse({ ok: true, data: { tools: [] } }));
    if (url === "/api/tasks")
      return Promise.resolve(jsonResponse({ ok: true, data: { tasks: [] } }));
    if (/^\/api\/sessions\/[^/?]+$/.test(url) && method === "GET")
      return Promise.resolve(jsonResponse({ ok: true, data: detail() }));
    if (/\/messages$/.test(url) && method === "POST") {
      runId = "run-cost-1";
      return Promise.resolve(jsonResponse({ ok: true, data: { runId } }));
    }
    if (url.includes("/events?")) return Promise.resolve(eventStream);
    return Promise.resolve(
      jsonResponse({ ok: false, error: { code: "unexpected", message: url } }, false, 404),
    );
  }

  beforeEach(() => {
    runId = null;
    eventFrames = [];
    for (const waiter of eventWaiters.splice(0)) {
      waiter({ done: true, value: undefined });
    }
    vi.stubGlobal("fetch", fetchRouter);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function emit(type: string, payload: Record<string, unknown>): void {
    pushEvent({ seq: 1, sessionId: session.id, type, payload, createdAt: 0 });
  }
  function costUsage(total: number): Record<string, unknown> {
    return {
      usage: {
        estimatedContextTokens: 0,
        contextTokenBudget: 100,
        messagesInContext: 0,
        breakdown: {
          systemTokens: 0,
          messageTokens: 0,
          toolResultTokens: 0,
          toolDefinitionTokens: 0,
        },
        cost: { currency: "¥", input: 0, output: 0, total, priceInputPerMillion: 2, priceOutputPerMillion: 8, estimated: true },
      },
    };
  }

  it("累计每次 usage.updated 的金额，run 结束后定格保留", async () => {
    render(<App />);
    // 选中会话后直发消息走 POST，触发 run。
    await userEvent.click((await screen.findAllByRole("button", { name: /花费会话/ }))[0]!);
    const composerInput = await screen.findByPlaceholderText(/描述任务/);
    await userEvent.type(composerInput, "跑一次");
    await userEvent.keyboard("{Enter}");

    emit("run.started", { runId: "run-cost-1" });
    emit("usage.updated", costUsage(0.001));
    emit("usage.updated", costUsage(0.002));
    emit("run.completed", { runId: "run-cost-1" });

    await waitFor(() => {
      const line = screen.getByTestId("run-cost");
      expect(line.textContent).toContain("本次花费估算");
      expect(line.textContent).toContain("以实际账单为准");
      expect(line.textContent).toContain("¥0.003");
    });
    // run 已结束（runId 清空），花费落点仍在。
    expect(screen.getByTestId("run-cost").textContent).toContain("¥0.003");
  });

  it("新 run 开始时重置上一次的定格花费", async () => {
    render(<App />);
    await userEvent.click((await screen.findAllByRole("button", { name: /花费会话/ }))[0]!);
    const composerInput = await screen.findByPlaceholderText(/描述任务/);
    await userEvent.type(composerInput, "第一次");
    await userEvent.keyboard("{Enter}");
    emit("run.started", { runId: "run-cost-1" });
    emit("usage.updated", costUsage(0.5));
    emit("run.completed", { runId: "run-cost-1" });
    await waitFor(() =>
      expect(screen.getByTestId("run-cost").textContent).toContain("¥0.5"),
    );

    // 首页 composer 与对话页 composer 不是同一 DOM 节点；重新查询发送器后再发第二次。
    const composerAgain = await screen.findByPlaceholderText(/描述任务/);
    await userEvent.clear(composerAgain);
    await userEvent.type(composerAgain, "第二次");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByTestId("run-cost")).toBeNull());
  });

  it("把 usage.side 的摘要/验证器/子代理金额也累计进本次花费", async () => {
    render(<App />);
    await userEvent.click((await screen.findAllByRole("button", { name: /花费会话/ }))[0]!);
    const composerInput = await screen.findByPlaceholderText(/描述任务/);
    await userEvent.type(composerInput, "带 side-call 的 run");
    await userEvent.keyboard("{Enter}");

    emit("run.started", { runId: "run-cost-1" });
    emit("usage.updated", costUsage(0.001));
    emit("usage.side", costUsage(0.002));
    emit("usage.side", costUsage(0.0005));
    emit("run.completed", { runId: "run-cost-1" });

    await waitFor(() => {
      const line = screen.getByTestId("run-cost");
      expect(line.textContent).toContain("¥0.0035");
    });
  });
});
