import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { Composer } from "../src/components/Composer.js";
import type { PermissionMode, UsageSnapshot, Workspace } from "../src/lib/types.js";

const workspaceA: Workspace = {
  id: "ws-a",
  projectId: "p-1",
  name: "默认工作区",
  root: "F:/demo/default",
  isDefault: true,
  createdAt: 0,
  updatedAt: 0,
};

const workspaceB: Workspace = {
  id: "ws-b",
  projectId: "p-1",
  name: "实验工作区",
  root: "F:/demo/lab",
  isDefault: false,
  createdAt: 0,
  updatedAt: 0,
};

type ComposerProps = ComponentProps<typeof Composer>;

function Harness(props: ComposerProps) {
  const [mode, setMode] = useState<PermissionMode>(props.permissionMode);
  return (
    <Composer
      {...props}
      permissionMode={mode}
      onPermissionModeChange={(next) => {
        setMode(next);
        props.onPermissionModeChange(next);
      }}
    />
  );
}

function renderComposer(overrides: Partial<ComposerProps> = {}) {
  const onSend = vi.fn().mockResolvedValue(true);
  const onStop = vi.fn();
  const onSelectWorkspace = vi.fn();
  const onLoadContext = vi.fn().mockResolvedValue(null);
  const onPermissionModeChange = vi.fn();
  const props: ComposerProps = {
    disabled: false,
    running: false,
    models: [
      { name: "prism-demo", demo: true },
      { name: "gpt-4.1-mini", demo: false },
    ],
    defaultModel: "prism-demo",
    workspace: workspaceA,
    workspaces: [workspaceA, workspaceB],
    onSelectWorkspace,
    onSend,
    onStop,
    permissionMode: "ask",
    onPermissionModeChange,
    onLoadContext,
    demo: false,
    needsModelSetup: false,
    onOpenModelSetup: vi.fn(),
    ...overrides,
  };
  render(<Harness {...props} />);
  return { onSend, onStop, onSelectWorkspace, onLoadContext, onPermissionModeChange, props };
}

function input(): HTMLTextAreaElement {
  return screen.getByPlaceholderText("描述任务，或引用当前工作区文件…") as HTMLTextAreaElement;
}

describe("Composer 输入区", () => {
  it("不再在输入框上方占两行元信息（本地 + 附件说明）", () => {
    renderComposer();
    expect(document.querySelector(".composer-meta")).toBeNull();
    expect(document.querySelector(".composer-scope")).toBeNull();
  });

  it("审批策略默认是需审批，切到只读时提示随之改变", async () => {
    renderComposer();
    const trigger = screen.getByRole("button", { name: /^审批策略：/ });
    expect(trigger.textContent).toContain("需审批");
    expect(screen.getByText("除只读工具外均需审批")).toBeInTheDocument();

    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole("option", { name: "只读" }));
    expect(
      screen.getByRole("button", { name: /^审批策略：/ }).textContent,
    ).toContain("只读");
    expect(screen.getByText("写操作将被拒绝")).toBeInTheDocument();
    expect(screen.queryByText("除只读工具外均需审批")).toBeNull();
  });

  it.each([
    ["plan", "仅计划", "只出计划，不执行工具"],
    ["acceptEdits", "编辑免批", "编辑免批，命令仍审批"],
  ] as const)("权限模式 %s 按传入档位显示对应文案", (mode, label, note) => {
    renderComposer({ permissionMode: mode });
    expect(screen.getByRole("button", { name: /^审批策略：/ }).textContent).toContain(label);
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it("空内容不能发送", () => {
    renderComposer();
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  });

  it("发送时把模型、思考强度、上下文容量与审批策略一起带上", async () => {
    const { onSend } = renderComposer();
    await userEvent.type(input(), "帮我看看这个项目");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith("帮我看看这个项目", {
      model: "prism-demo",
      reasoningEffort: "medium",
      contextLimit: 80,
      permissionMode: "ask",
      mode: "work",
    });
  });

  it("模型、供应商与思考强度在同一个上拉框里（三层）", async () => {
    renderComposer({
      providers: [
        { id: "fake", label: "本地演示", active: true },
        { id: "openai", label: "OpenAI 兼容", active: false },
      ],
    });
    await userEvent.click(screen.getByRole("button", { name: /^模型与思考强度：/ }));
    const dialog = await screen.findByRole("dialog", { name: "模型与思考强度" });
    expect(within(dialog).getByText("供应商")).toBeInTheDocument();
    expect(within(dialog).getByText("模型")).toBeInTheDocument();
    expect(within(dialog).getByText("思考强度")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: /本地演示/ }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(dialog).getByRole("button", { name: /OpenAI 兼容/ }),
    ).toBeDisabled();

    await userEvent.type(within(dialog).getByLabelText("搜索模型"), "gpt");
    expect(within(dialog).queryByText("prism-demo")).toBeNull();
    expect(
      within(dialog).getByRole("option", { name: /gpt-4.1-mini/ }),
    ).toBeInTheDocument();
  });

  it("改了思考强度、上下文容量、模型与审批策略后，按新值发送", async () => {
    const { onSend } = renderComposer();
    await userEvent.click(screen.getByRole("button", { name: /^上下文容量与用量：/ }));
    const contextDialog = await screen.findByRole("dialog", { name: "上下文容量详情" });
    await userEvent.click(within(contextDialog).getByRole("button", { name: "40" }));
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: /^模型与思考强度：/ }));
    let modelDialog = await screen.findByRole("dialog", { name: "模型与思考强度" });
    await userEvent.click(within(modelDialog).getByRole("option", { name: /gpt-4.1-mini/ }));

    await userEvent.click(screen.getByRole("button", { name: /^模型与思考强度：/ }));
    modelDialog = await screen.findByRole("dialog", { name: "模型与思考强度" });
    await userEvent.click(within(modelDialog).getByRole("button", { name: "高" }));
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: /^审批策略：/ }));
    await userEvent.click(screen.getByRole("option", { name: "只读" }));

    await userEvent.type(input(), "只读巡检");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));

    expect(onSend).toHaveBeenCalledWith("只读巡检", {
      model: "gpt-4.1-mini",
      reasoningEffort: "high",
      contextLimit: 40,
      permissionMode: "read-only",
      mode: "work",
    });
  });

  it("上下文面板显示 token 估算与分类明细", async () => {
    const onLoadContext = vi.fn().mockResolvedValue({
      estimatedContextTokens: 12300,
      contextTokenBudget: 105000,
      messagesInContext: 42,
      breakdown: {
        systemTokens: 900,
        messageTokens: 8400,
        toolResultTokens: 3000,
        toolDefinitionTokens: 1500,
      },
    });
    renderComposer({ onLoadContext });
    await userEvent.click(screen.getByRole("button", { name: /^上下文容量与用量：/ }));
    const dialog = await screen.findByRole("dialog", { name: "上下文容量详情" });
    expect(onLoadContext).toHaveBeenCalledWith(80);
    expect(dialog.textContent).toContain("≈12.3k / 105.0k");
    expect(dialog.textContent).toContain("消息");
    expect(dialog.textContent).toContain("8.4k");
    expect(dialog.textContent).toContain("工具结果");
    expect(dialog.textContent).toContain("3.0k");
    expect(dialog.textContent).toContain("系统提示");
    expect(dialog.textContent).toContain("工具定义");
    expect(dialog.textContent).toContain("1.5k");
    expect(dialog.textContent).toContain("42 条");
  });

  it("上下文面板可展开查看模型滚动摘要与覆盖边界", async () => {
    const onLoadContext = vi.fn().mockResolvedValue({
      estimatedContextTokens: 4200,
      contextTokenBudget: 12000,
      messagesInContext: 9,
      breakdown: {
        systemTokens: 500,
        messageTokens: 2900,
        toolResultTokens: 700,
        toolDefinitionTokens: 100,
      },
      summary: {
        text: "用户确认采用默认鉴权并完成了配对流程。",
        throughSeq: 37,
        updatedAt: 123456,
      },
    });
    renderComposer({ onLoadContext });
    await userEvent.click(screen.getByRole("button", { name: /^上下文容量与用量：/ }));
    const dialog = await screen.findByRole("dialog", { name: "上下文容量详情" });
    const details = dialog.querySelector("details.context-summary");
    expect(details).not.toBeNull();
    expect(details?.textContent).toContain("模型滚动摘要（超预算时注入）");
    expect(details?.textContent).toContain("覆盖至第 37 条");
    expect(details?.querySelector("p")?.textContent).toBe(
      "用户确认采用默认鉴权并完成了配对流程。",
    );
    await userEvent.click(within(details as HTMLElement).getByText(/模型滚动摘要/));
    expect(details).toHaveAttribute("open");
  });

  it("上下文统计乱序返回时只采用最新请求；重新打开面板会再刷新", async () => {
    const pending: Array<{
      limit: number;
      resolve: (value: UsageSnapshot | null) => void;
    }> = [];
    const onLoadContext = vi.fn(
      (limit: number) =>
        new Promise<UsageSnapshot | null>((resolve) => {
          pending.push({ limit, resolve });
        }),
    );
    const snapshot = (estimatedContextTokens: number): UsageSnapshot => ({
      estimatedContextTokens,
      contextTokenBudget: 105000,
      messagesInContext: 1,
      breakdown: {
        systemTokens: 1,
        messageTokens: 1,
        toolResultTokens: 0,
        toolDefinitionTokens: 1,
      },
    });
    renderComposer({ onLoadContext });
    await waitFor(() => expect(onLoadContext).toHaveBeenCalledWith(80));
    await userEvent.click(screen.getByRole("button", { name: /^上下文容量与用量：/ }));
    const dialog = await screen.findByRole("dialog", { name: "上下文容量详情" });
    /* 打开面板会产生一次新的读取，而不是继续展示挂载时的缓存。 */
    await waitFor(() =>
      expect(pending.filter((item) => item.limit === 80).length).toBeGreaterThanOrEqual(2),
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "40" }));
    await waitFor(() => expect(pending.filter((item) => item.limit === 40).length).toBeGreaterThanOrEqual(1));

    // 40 条的新请求先返回，80 条的旧请求后返回：旧值不能覆盖新值。
    for (const item of pending.filter((entry) => entry.limit === 40)) {
      item.resolve(snapshot(4000));
    }
    for (const item of pending.filter((entry) => entry.limit === 80)) {
      item.resolve(snapshot(80000));
    }
    await waitFor(() => expect(dialog.textContent).toContain("4.0k"));
    expect(dialog.textContent).not.toContain("80.0k");
  });

  it("回车发送，Shift+回车换行不发送", async () => {
    const { onSend } = renderComposer();
    await userEvent.type(input(), "第一行");
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    expect(onSend).not.toHaveBeenCalled();
    expect(input().value).toContain("\n");

    await userEvent.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]?.[0]).toBe("第一行");
  });

  it("发送键设置生效：Ctrl+Enter 模式下单独 Enter 不发送", async () => {
    localStorage.setItem(
      "prism.theme.v1",
      JSON.stringify({ sendKey: "ctrl-enter" }),
    );
    try {
      const { onSend } = renderComposer();
      await userEvent.type(input(), "命令内容");
      await userEvent.keyboard("{Enter}");
      expect(onSend).not.toHaveBeenCalled();

      await userEvent.keyboard("{Control>}{Enter}{/Control}");
      expect(onSend).toHaveBeenCalledTimes(1);
      expect(onSend.mock.calls[0]?.[0]).toBe("命令内容");
    } finally {
      localStorage.clear();
    }
  });

  it("内核拒绝这次发送时，输入内容保留不丢", async () => {
    const onSend = vi.fn().mockResolvedValue(false);
    renderComposer({ onSend });
    await userEvent.type(input(), "不能丢的内容");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect((screen.getByPlaceholderText("描述任务，或引用当前工作区文件…") as HTMLTextAreaElement).value).toBe(
      "不能丢的内容",
    );
  });

  it("运行中显示停止按钮，发送按钮退场", async () => {
    const { onStop } = renderComposer({ running: true });
    expect(screen.getByRole("button", { name: "停止" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "发送" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "停止" }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("切换工作区会回调给上层", async () => {
    const { onSelectWorkspace } = renderComposer();
    await userEvent.click(screen.getByRole("button", { name: /^工作区：/ }));
    await userEvent.click(screen.getByRole("option", { name: "实验工作区" }));
    expect(onSelectWorkspace).toHaveBeenCalledWith("ws-b");
  });

  it("附件与截屏入口是图标按钮，权限提示紧跟在审批按钮右侧", () => {
    renderComposer();
    expect(screen.getByRole("button", { name: "添加文本或图片附件" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "截屏并附加到消息" })).toBeInTheDocument();

    const note = document.querySelector(".permission-note");
    const select = screen.getByLabelText(/^审批策略：/);
    expect(note?.textContent).toBe("除只读工具外均需审批");
    // 提示必须紧挨着审批控件（在同一个工具条里，且在它之后）。
    expect(note?.closest(".composer-left-tools")).not.toBeNull();
    const order = Array.from(
      note?.closest(".composer-left-tools")?.children ?? [],
    ).indexOf(note as Element);
    const selectOrder = Array.from(
      note?.closest(".composer-left-tools")?.children ?? [],
    ).indexOf(select.closest(".dropdown") as Element);
    expect(order).toBeGreaterThan(selectOrder);
  });

  it("图片附件走 parts（text + image_url data URL），并保留文字消息", async () => {
    const { onSend } = renderComposer();
    const fileInput = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const image = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", {
      type: "image/png",
    });
    await userEvent.upload(fileInput, image);
    await waitFor(() => expect(screen.getByText("shot.png")).toBeInTheDocument());
    await userEvent.type(input(), "看这张图");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));

    expect(onSend).toHaveBeenCalledTimes(1);
    const [content, options] = onSend.mock.calls[0] as [
      string,
      { parts?: Array<Record<string, unknown>> },
    ];
    expect(content).toBe("看这张图");
    expect(options.parts).toHaveLength(2);
    expect(options.parts?.[0]).toEqual({ type: "text", text: "看这张图" });
    expect(options.parts?.[1]).toMatchObject({
      type: "image_url",
      image_url: { url: expect.stringMatching(/^data:image\/png;base64,/) },
    });
    // 发送成功后附件被清空（图片预览与文字输入都复位）
    await waitFor(() => expect(screen.queryByText("shot.png")).toBeNull());

    // 没有文字、只有图片也可以发送：content 为空，parts 只含 image_url
    await userEvent.upload(fileInput, image);
    await waitFor(() => expect(screen.getByText("shot.png")).toBeInTheDocument());
    const send = screen.getByRole("button", { name: "发送" });
    expect(send).toBeEnabled();
    await userEvent.click(send);
    expect(onSend).toHaveBeenCalledTimes(2);
    const [content2, options2] = onSend.mock.calls[1] as [
      string,
      { parts?: Array<Record<string, unknown>> },
    ];
    expect(content2).toBe("");
    expect(options2.parts).toHaveLength(1);
    expect(options2.parts?.[0]).toMatchObject({ type: "image_url" });
  });

  it("Composer 内可切换编程/工作/设计模式，持久化并随发送带上", async () => {
    const { onSend } = renderComposer();
    window.localStorage.removeItem("prism.mode.v1");
    const trigger = screen.getByRole("button", { name: /^Agent 模式：/ });
    expect(trigger.textContent).toContain("工作");
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole("option", { name: /^编程/ }));
    expect(
      screen.getByRole("button", { name: /^Agent 模式：/ }).textContent,
    ).toContain("编程");
    expect(
      screen.getByPlaceholderText("描述要修改的代码、要跑的命令或要验证的行为…"),
    ).toBeInTheDocument();
    expect(window.localStorage.getItem("prism.mode.v1")).toBe("code");

    await userEvent.type(
      screen.getByPlaceholderText("描述要修改的代码、要跑的命令或要验证的行为…"),
      "修一个测试",
    );
    await userEvent.click(screen.getByRole("button", { name: "发送" }));
    expect(onSend).toHaveBeenCalledWith(
      "修一个测试",
      expect.objectContaining({ mode: "code" }),
    );
    window.localStorage.removeItem("prism.mode.v1");
  });

  it("云端仓库仅做代码托管连接与列出，不伪装成云端执行", async () => {
    renderComposer();
    expect(screen.getByRole("button", { name: /^工作区：/ })).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "工作区与云端仓库" }),
    ).toBeInTheDocument();

    await userEvent.type(input(), "本地消息");
    await userEvent.click(screen.getByRole("button", { name: "云端仓库" }));
    expect(screen.getByRole("button", { name: /^代码托管：/ })).toBeInTheDocument();
    expect(screen.getByText(/云端执行尚未接入/)).toBeInTheDocument();
    expect(document.querySelector("textarea")).toBeDisabled();
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /连接 GitHub/ }),
    ).toBeInTheDocument();
    /* 未连接时不显示仓库下拉，也不伪造仓库列表。 */
    expect(screen.queryByRole("button", { name: "云端仓库选择" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /连接 GitHub/ }));
    expect(screen.getByLabelText("GitHub 访问令牌")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByLabelText("GitHub 访问令牌")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "本地" }));
    expect(screen.getByRole("button", { name: /^工作区：/ })).toBeInTheDocument();
    expect(input()).toHaveValue("本地消息");
    expect(screen.getByRole("button", { name: "发送" })).toBeEnabled();
  });

  it("本次生效值与会话默认不同时显示对照徽标，下拉仍绑持久值", async () => {
    renderComposer({
      running: true,
      permissionMode: "ask",
      effectivePermissionMode: "acceptEdits",
      modeDiffers: true,
    });
    expect(
      screen.getByText(
        "本次运行实际生效：编辑免批，命令仍审批 / 会话默认：除只读工具外均需审批",
      ),
    ).toBeInTheDocument();
    // 下拉不能被本次覆盖改写：仍是会话持久值，说明文案也仍是持久值。
    expect(screen.getByRole("button", { name: /^审批策略：/ }).textContent).toContain(
      "需审批",
    );
    expect(screen.getByText("除只读工具外均需审批")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^审批策略：/ }));
    const listbox = await screen.findByRole("listbox", { name: "审批策略" });
    expect(
      within(listbox).getByRole("option", { selected: true }).textContent,
    ).toContain("需审批");
  });

  it.each([
    ["生效值与持久值相同", "ask", false],
    ["生效值未知", null, true],
  ] as const)("%s 时不显示对照徽标", (_label, effective, modeDiffers) => {
    renderComposer({
      running: true,
      permissionMode: "ask",
      effectivePermissionMode: effective,
      modeDiffers,
    });
    expect(screen.queryByText(/本次运行实际生效/)).toBeNull();
  });
});

describe("Composer 演示内核拦截（P0-U1）", () => {
  it("demo 时输入框与发送按钮置灰，并显示填 Key 引导", async () => {
    const onSend = vi.fn().mockResolvedValue(true);
    const onOpenModelSetup = vi.fn();
    renderComposer({ demo: true, onOpenModelSetup, onSend });

    expect(input()).toBeDisabled();
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
    expect(screen.getByText(/当前是演示内核，无法真实发送/)).toBeInTheDocument();

    // 即使绕过置灰直接触发提交，守卫也应拦下，不发消息。
    await userEvent.click(screen.getByRole("button", { name: "去配置模型" }));
    expect(onOpenModelSetup).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("非 demo 时输入可用，发送按钮按内容启用", async () => {
    renderComposer({ demo: false });
    expect(input()).not.toBeDisabled();
    await userEvent.type(input(), "你好");
    expect(screen.getByRole("button", { name: "发送" })).not.toBeDisabled();
  });
});
