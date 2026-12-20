import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SchedulesView } from "../src/components/SchedulesView.js";
import type { Schedule, Session } from "../src/lib/types.js";

const sessions: Session[] = [
  {
    id: "s-1",
    title: "会话一",
    status: "idle",
    model: "prism-demo",
    projectId: "p-1",
    workspaceId: "w-1",
    workspace: "F:/demo",
    scope: "local",
    createdAt: 0,
    updatedAt: 0,
    permissionMode: "ask",
  },
  {
    id: "s-2",
    title: "会话二",
    status: "idle",
    model: "prism-demo",
    projectId: "p-1",
    workspaceId: "w-1",
    workspace: "F:/demo",
    scope: "local",
    createdAt: 0,
    updatedAt: 0,
    permissionMode: "ask",
  },
];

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

let schedules: Schedule[];
let calls: Array<{ url: string; method: string; body: Record<string, unknown> }>;

function fetchRouter(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  const body: Record<string, unknown> =
    typeof init?.body === "string" ? JSON.parse(init.body) : {};
  calls.push({ url, method, body });
  if (url === "/api/schedules" && method === "GET") {
    return Promise.resolve(jsonResponse({ ok: true, data: { schedules } }));
  }
  if (url === "/api/schedules" && method === "POST") {
    const schedule: Schedule = {
      id: "sc-new",
      sessionId: String(body.sessionId),
      cron: String(body.cron),
      enabled: true,
      goal: String(body.goal),
      lastFiredAt: null,
      createdAt: 1,
      updatedAt: 1,
    };
    schedules = [...schedules, schedule];
    return Promise.resolve(jsonResponse({ ok: true, data: { schedule } }, true, 201));
  }
  const match = /^\/api\/schedules\/([^/]+)$/.exec(url);
  const id = match ? decodeURIComponent(match[1] ?? "") : "";
  if (match && method === "PATCH") {
    const schedule = schedules.find((item) => item.id === id);
    if (!schedule) return Promise.resolve(jsonResponse({ ok: false }, false, 404));
    const updated: Schedule = {
      ...schedule,
      ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
      ...(typeof body.goal === "string" ? { goal: body.goal } : {}),
      ...(typeof body.cron === "string" ? { cron: body.cron } : {}),
    };
    schedules = schedules.map((item) => (item.id === id ? updated : item));
    return Promise.resolve(jsonResponse({ ok: true, data: { schedule: updated } }));
  }
  if (match && method === "DELETE") {
    schedules = schedules.filter((item) => item.id !== id);
    return Promise.resolve(jsonResponse({ ok: true, data: { deleted: true } }));
  }
  return Promise.resolve(
    jsonResponse({ ok: false, error: { code: "unexpected", message: url } }, false, 404),
  );
}

beforeEach(() => {
  schedules = [
    {
      id: "sc-1",
      sessionId: "s-2",
      cron: "0 9 * * 1-5",
      enabled: true,
      goal: "现有计划的目标",
      lastFiredAt: null,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  calls = [];
  vi.stubGlobal("fetch", fetchRouter);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SchedulesView 连接内核 /api/schedules", () => {
  it("列出内核计划，并可创建、暂停与删除", async () => {
    const user = userEvent.setup();
    render(<SchedulesView sessions={sessions} activeId="s-1" />);
    expect(await screen.findByText("现有计划的目标")).toBeInTheDocument();
    expect(screen.getAllByText(/会话二/).length).toBeGreaterThan(0);

    await user.type(screen.getByLabelText("Cron（UTC）"), "0 9 * * 1-5");
    expect(await screen.findByText(/下次触发：UTC/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("调度目标"), "新计划的目标");
    await user.click(screen.getByRole("button", { name: "添加计划" }));

    expect(await screen.findByText("新计划的目标")).toBeInTheDocument();
    const post = calls.find((call) => call.url === "/api/schedules" && call.method === "POST");
    expect(post?.body).toMatchObject({
      sessionId: "s-1",
      cron: "0 9 * * 1-5",
      goal: "新计划的目标",
    });

    let row = screen.getByText("新计划的目标").closest("article") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "暂停计划" }));
    await waitFor(() => expect(within(row).getByRole("button", { name: "启用计划" })).toBeInTheDocument());

    row = screen.getByText("新计划的目标").closest("article") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "删除计划" }));
    await waitFor(() => expect(screen.queryByText("新计划的目标")).not.toBeInTheDocument());
    expect(schedules.some((item) => item.goal === "新计划的目标")).toBe(false);
  });

  it("cron 非法时即时提示并禁用添加，点预设后恢复并出现预览", async () => {
    const user = userEvent.setup();
    render(<SchedulesView sessions={sessions} activeId="s-1" />);
    await screen.findByText("现有计划的目标");

    const cronInput = screen.getByLabelText("Cron（UTC）");
    await user.type(cronInput, "0 9 * *");
    expect(screen.getByRole("alert")).toHaveTextContent("需要恰好 5 个字段");
    expect(screen.getByRole("button", { name: "添加计划" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "每天 09:00 UTC" }));
    expect(cronInput).toHaveValue("0 9 * * *");
    expect(screen.getByText(/下次触发：UTC/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "添加计划" })).toBeEnabled();
  });
});
