import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/lib/api.js";
import { ApiError } from "../src/lib/api.js";
import type {
  AgentEvent,
  Health,
  ProjectWithWorkspaces,
  Session,
  SessionDetail,
  Workspace,
} from "../src/lib/types.js";
import { useAgent } from "../src/lib/useAgent.js";

vi.mock("../src/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/api.js")>();
  return {
    ...actual,
    setAuthToken: vi.fn(),
    getHealth: vi.fn(),
    listSessions: vi.fn(),
    getProjects: vi.fn(),
    getTools: vi.fn(),
    getTasks: vi.fn(),
    getSession: vi.fn(),
    createSession: vi.fn(),
    sendMessage: vi.fn(),
    streamEvents: vi.fn(),
    updateSessionPermissionMode: vi.fn(),
    updateSessionArchived: vi.fn(),
    deleteSession: vi.fn(),
    resolveApproval: vi.fn(),
    resumeSession: vi.fn(),
    renameSession: vi.fn(),
    cancelRun: vi.fn(),
    createTask: vi.fn(),
    updateTask: vi.fn(),
    deleteTask: vi.fn(),
    createProject: vi.fn(),
    createWorkspace: vi.fn(),
    getContextUsage: vi.fn(),
  };
});

const WORKSPACE: Workspace = {
  id: "w1",
  projectId: "p1",
  name: "默认工作区",
  root: "F:/demo",
  isDefault: true,
  createdAt: 0,
  updatedAt: 0,
};

const PROJECT: ProjectWithWorkspaces = {
  id: "p1",
  name: "默认项目",
  createdAt: 0,
  updatedAt: 0,
  workspaces: [WORKSPACE],
};

const HEALTH: Health = {
  name: "prism-agent",
  version: "0.1.0",
  model: { name: "fake", demo: true },
  defaultModel: "fake",
  models: [{ name: "fake", demo: true }],
  workspace: "demo",
  uptimeMs: 1,
};

function makeSession(id: string, title: string, updatedAt: number): Session {
  return {
    id,
    title,
    status: "idle",
    model: "fake",
    projectId: "p1",
    workspaceId: "w1",
    workspace: "F:/demo",
    scope: "local",
    permissionMode: "ask",
    createdAt: updatedAt,
    updatedAt,
  };
}

const SESSION_A = makeSession("s1", "会话一", 1000);
const SESSION_B = makeSession("s2", "会话二", 2000);

function makeDetail(session: Session, lastSeq: number): SessionDetail {
  return {
    session,
    messages: [],
    plan: { sessionId: session.id, steps: [], updatedAt: 0 },
    approvals: [],
    lastSeq,
    activeRunId: null,
    activeRunPermissionMode: null,
  };
}

type StreamCall = {
  sessionId: string;
  after: number;
  onEvent: (event: AgentEvent) => void;
  signal: AbortSignal;
};

let streamCalls: StreamCall[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  streamCalls = [];
  window.localStorage.clear();
  vi.mocked(api.getHealth).mockResolvedValue(HEALTH);
  vi.mocked(api.listSessions).mockResolvedValue({ sessions: [SESSION_A, SESSION_B] });
  vi.mocked(api.getProjects).mockResolvedValue({
    projects: [PROJECT],
    defaultProjectId: "p1",
    defaultWorkspaceId: "w1",
  });
  vi.mocked(api.getTools).mockResolvedValue({ tools: [] });
  vi.mocked(api.getTasks).mockResolvedValue({ tasks: [] });
  vi.mocked(api.getSession).mockImplementation(async (id: string) =>
    id === SESSION_B.id ? makeDetail(SESSION_B, 9) : makeDetail(SESSION_A, 5),
  );
  vi.mocked(api.streamEvents).mockImplementation(
    (sessionId, after, signal, onEvent, onOpen) => {
      streamCalls.push({ sessionId, after, onEvent, signal });
      onOpen?.();
      return new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  );
});

async function boot() {
  const hook = renderHook(() => useAgent());
  await waitFor(() => expect(hook.result.current.booting).toBe(false));
  await waitFor(() => expect(streamCalls.length).toBeGreaterThan(0));
  return hook;
}

describe("useAgent", () => {
  it("启动后加载健康/项目/会话，选中首个会话并从 lastSeq 接 SSE", async () => {
    const { result } = await boot();
    expect(result.current.health?.version).toBe("0.1.0");
    expect(result.current.activeId).toBe("s1");
    expect(result.current.activeSession?.title).toBe("会话一");
    expect(result.current.connection).toBe("live");
    expect(streamCalls[0]?.sessionId).toBe("s1");
    expect(streamCalls[0]?.after).toBe(5);
  });

  it("send 走真实 runId，SSE 增量与 run.started 生效模式进入状态", async () => {
    const { result } = await boot();
    vi.mocked(api.sendMessage).mockResolvedValue({ runId: "run-1" });

    await act(async () => {
      const ok = await result.current.send("你好");
      expect(ok).toBe(true);
    });
    expect(api.sendMessage).toHaveBeenCalledWith(
      "s1",
      "你好",
      expect.objectContaining({ mode: expect.any(String) }),
    );
    expect(result.current.runId).toBe("run-1");

    const onEvent = streamCalls[0]!.onEvent;
    await act(async () => {
      onEvent({
        seq: 6,
        sessionId: "s1",
        type: "message.delta",
        payload: { messageId: "a1", delta: "你" },
        createdAt: 0,
      });
      onEvent({
        seq: 7,
        sessionId: "s1",
        type: "message.delta",
        payload: { messageId: "a1", delta: "好" },
        createdAt: 0,
      });
    });
    expect(result.current.messages.find((item) => item.id === "a1")?.content).toBe(
      "你好",
    );

    await act(async () => {
      onEvent({
        seq: 8,
        sessionId: "s1",
        type: "run.started",
        payload: { runId: "run-1", permissionMode: "acceptEdits" },
        createdAt: 0,
      });
    });
    expect(result.current.activeRunPermissionMode).toBe("acceptEdits");

    await act(async () => {
      onEvent({
        seq: 9,
        sessionId: "s1",
        type: "message.completed",
        payload: {
          message: {
            id: "a1",
            sessionId: "s1",
            seq: 1,
            role: "assistant",
            content: "你好",
            createdAt: 0,
          },
        },
        createdAt: 0,
      });
      onEvent({
        seq: 10,
        sessionId: "s1",
        type: "run.completed",
        payload: { runId: "run-1" },
        createdAt: 0,
      });
    });
    expect(result.current.activeRunPermissionMode).toBeNull();
    expect(result.current.runId).toBeNull();
    expect(result.current.messages.find((item) => item.id === "a1")?.content).toBe(
      "你好",
    );
  });

  it("切换审批策略失败时回滚到上一档并给出中文错误", async () => {
    const { result } = await boot();
    vi.mocked(api.updateSessionPermissionMode).mockResolvedValueOnce({
      session: { ...SESSION_A, permissionMode: "acceptEdits" },
    });
    await act(async () => {
      expect(await result.current.setPermissionMode("acceptEdits")).toBe(true);
    });
    expect(result.current.activeSession?.permissionMode).toBe("acceptEdits");

    vi.mocked(api.updateSessionPermissionMode).mockRejectedValueOnce(
      new ApiError(400, "bad_request", "bad"),
    );
    await act(async () => {
      expect(await result.current.setPermissionMode("read-only")).toBe(false);
    });
    expect(result.current.activeSession?.permissionMode).toBe("acceptEdits");
    expect(result.current.error).toBe("请求参数有误");
  });

  it("删除当前会话后切到最近会话，删光后清空 activeId", async () => {
    const { result } = await boot();
    vi.mocked(api.deleteSession).mockResolvedValue({ deleted: true });

    await act(async () => {
      expect(await result.current.removeSession("s1")).toBe(true);
    });
    await waitFor(() => expect(result.current.activeId).toBe("s2"));
    expect(result.current.sessions.map((item) => item.id)).toEqual(["s2"]);

    await act(async () => {
      expect(await result.current.removeSession("s2")).toBe(true);
    });
    expect(result.current.activeId).toBeNull();
    expect(result.current.sessions).toEqual([]);
  });

  it("只有图片 parts 没有文字时 send 仍会放行并透传 parts", async () => {
    const { result } = await boot();
    vi.mocked(api.sendMessage).mockResolvedValue({ runId: "run-img" });
    const parts = [
      {
        type: "image_url" as const,
        image_url: { url: "data:image/png;base64,AAA" },
      },
    ];
    await act(async () => {
      expect(await result.current.send("", { parts })).toBe(true);
    });
    expect(api.sendMessage).toHaveBeenCalledWith(
      "s1",
      "",
      expect.objectContaining({ parts }),
    );
    expect(result.current.runId).toBe("run-img");
  });

  it("会话详情的 resumable 快照进入状态；resume 调用续跑接口并带上活动 run", async () => {
    vi.mocked(api.getSession).mockImplementation(async (id: string) => ({
      ...makeDetail(id === SESSION_B.id ? SESSION_B : SESSION_A, 5),
      resumable: {
        status: "failed",
        goal: "fix the build",
        lastError: "ECONNRESET",
        mode: "code",
        updatedAt: 1,
      },
    }));
    vi.mocked(api.resumeSession).mockResolvedValue({ runId: "run-resumed" });
    const { result } = await boot();
    expect(result.current.resumable?.status).toBe("failed");

    await act(async () => {
      expect(
        await result.current.resume({ permissionMode: "read-only", mode: "code" }),
      ).toBe(true);
    });
    expect(api.resumeSession).toHaveBeenCalledWith("s1", {
      permissionMode: "read-only",
      mode: "code",
    });
    expect(result.current.runId).toBe("run-resumed");
    expect(result.current.resumable).toBeNull();
  });

  it("run.failed 给出可续跑提示，run.completed 清空；续跑失败写中文错误", async () => {
    const { result } = await boot();
    const onEvent = streamCalls[0]!.onEvent;
    await act(async () => {
      onEvent({
        seq: 6,
        sessionId: "s1",
        type: "run.failed",
        payload: { runId: "r1", message: "ECONNRESET" },
        createdAt: 0,
      });
    });
    expect(result.current.resumable?.status).toBe("failed");
    expect(result.current.error).toBeTruthy();

    vi.mocked(api.resumeSession).mockRejectedValueOnce(
      new ApiError(409, "not_resumable", "no resumable checkpoint"),
    );
    await act(async () => {
      expect(await result.current.resume()).toBe(false);
    });
    expect(result.current.resumable?.status).toBe("failed");
    expect(result.current.error).toBe("没有可继续的运行（缺少未完成检查点）");

    vi.mocked(api.resumeSession).mockResolvedValueOnce({ runId: "r2" });
    await act(async () => {
      expect(await result.current.resume()).toBe(true);
    });
    await act(async () => {
      onEvent({
        seq: 7,
        sessionId: "s1",
        type: "run.completed",
        payload: { runId: "r2" },
        createdAt: 0,
      });
    });
    expect(result.current.resumable).toBeNull();
  });

  it("切换会话时立即清空上一会话的可续跑状态", async () => {
    vi.mocked(api.getSession).mockImplementation(async (id: string) => ({
      ...makeDetail(id === SESSION_B.id ? SESSION_B : SESSION_A, 5),
      resumable:
        id === SESSION_A.id
          ? {
              status: "failed",
              goal: "fix the build",
              lastError: "ECONNRESET",
              mode: "code",
              updatedAt: 1,
            }
          : null,
    }));
    const { result } = await boot();
    expect(result.current.resumable?.status).toBe("failed");
    await act(async () => {
      await result.current.selectSession("s2");
    });
    expect(result.current.resumable).toBeNull();
  });

  it("autoResume 等待窗口不显示继续横幅；并发点击继续只发一次请求", async () => {
    const { result } = await boot();
    const onEvent = streamCalls[0]!.onEvent;
    await act(async () => {
      onEvent({
        seq: 6,
        sessionId: "s1",
        type: "run.failed",
        payload: {
          runId: "r1",
          message: "ECONNRESET",
          autoResume: { attempt: 1, delayMs: 2000 },
        },
        createdAt: 0,
      });
    });
    expect(result.current.resumable).toBeNull();

    await act(async () => {
      onEvent({
        seq: 7,
        sessionId: "s1",
        type: "run.failed",
        payload: { runId: "r2", message: "bad" },
        createdAt: 0,
      });
    });
    expect(result.current.resumable?.status).toBe("failed");
    let resolveResume: (value: { runId: string }) => void = () => undefined;
    vi.mocked(api.resumeSession).mockImplementationOnce(
      () =>
        new Promise<{ runId: string }>((resolve) => {
          resolveResume = resolve;
        }),
    );
    let first: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      first = result.current.resume();
      expect(await result.current.resume()).toBe(false);
    });
    expect(api.resumeSession).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveResume({ runId: "r3" });
      expect(await first).toBe(true);
    });
    expect(result.current.runId).toBe("r3");
  });

  it("setArchived 同步会话列表与当前详情；拒绝时返回 false 并给出错误", async () => {
    const { result } = await boot();
    vi.mocked(api.updateSessionArchived).mockResolvedValueOnce({
      session: { ...SESSION_A, archived: true },
    });
    await act(async () => {
      expect(await result.current.setArchived("s1", true)).toBe(true);
    });
    expect(api.updateSessionArchived).toHaveBeenCalledWith("s1", true);
    expect(result.current.allSessions.find((item) => item.id === "s1")?.archived).toBe(
      true,
    );
    expect(result.current.activeSession?.archived).toBe(true);

    vi.mocked(api.updateSessionArchived).mockRejectedValueOnce(
      new ApiError(409, "busy", "cannot archive an active session"),
    );
    await act(async () => {
      expect(await result.current.setArchived("s1", true)).toBe(false);
    });
    expect(result.current.error).toBeTruthy();
  });

  it("startTask 返回承载会话 id；linkTaskSession 把任务关联到该会话", async () => {
    const created = makeSession("s-task", "新会话", 3000);
    vi.mocked(api.createSession).mockResolvedValue({ session: created });
    vi.mocked(api.getSession).mockImplementation(async (id: string) =>
      makeDetail(id === "s-task" ? created : SESSION_A, 7),
    );
    vi.mocked(api.sendMessage).mockResolvedValue({ runId: "run-task" });
    vi.mocked(api.updateTask).mockResolvedValue({
      task: {
        id: "t1",
        projectId: "p1",
        workspaceId: "w1",
        title: "写报告",
        status: "doing",
        scheduleAt: null,
        sessionId: "s-task",
        createdAt: 1,
        updatedAt: 2,
      },
    });
    const { result } = await boot();
    let sessionId: string | null = null;
    await act(async () => {
      sessionId = await result.current.startTask("写报告");
    });
    expect(sessionId).toBe("s-task");
    expect(result.current.runId).toBe("run-task");
    await act(async () => {
      expect(await result.current.linkTaskSession("t1", "s-task")).toBe(true);
    });
    expect(api.updateTask).toHaveBeenCalledWith("t1", { sessionId: "s-task" });
  });
});
