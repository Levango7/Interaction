import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { Composer } from "../src/components/Composer.js";
import type { Workspace } from "../src/lib/types.js";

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

function renderComposer(overrides: Partial<ComposerProps> = {}) {
  const onSend = vi.fn().mockResolvedValue(true);
  const onStop = vi.fn();
  const onSelectWorkspace = vi.fn();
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
    ...overrides,
  };
  render(<Composer {...props} />);
  return { onSend, onStop, onSelectWorkspace, props };
}

function input(): HTMLTextAreaElement {
  return screen.getByPlaceholderText("描述任务，或引用当前工作区文件…") as HTMLTextAreaElement;
}

function effortGroup(): HTMLElement {
  return screen.getByRole("group", { name: "思考强度" });
}

describe("Composer 输入区", () => {
  it("本地/云端范围标记放在输入区元信息行上", () => {
    renderComposer();
    const scope = document.querySelector(".composer-scope");
    expect(scope).not.toBeNull();
    expect(scope?.textContent).toContain("本地");
    // 范围标记属于输入区，不在顶栏或侧栏里。
    expect(scope?.closest(".composer-meta")).not.toBeNull();
  });

  it("审批策略默认是需审批，切到只读时提示随之改变", async () => {
    renderComposer();
    const select = screen.getByLabelText("审批策略") as HTMLSelectElement;
    expect(select.value).toBe("ask");
    expect(screen.getByText("写操作需审批")).toBeInTheDocument();

    await userEvent.selectOptions(select, "read-only");
    expect((screen.getByLabelText("审批策略") as HTMLSelectElement).value).toBe("read-only");
    expect(screen.getByText("写操作将被拒绝")).toBeInTheDocument();
    expect(screen.queryByText("写操作需审批")).toBeNull();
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
    });
  });

  it("改了思考强度、上下文容量、模型与审批策略后，按新值发送", async () => {
    const { onSend } = renderComposer();
    await userEvent.selectOptions(screen.getByLabelText("上下文容量"), "40");
    await userEvent.selectOptions(screen.getByLabelText("大模型"), "gpt-4.1-mini");
    await userEvent.click(within(effortGroup()).getByRole("button", { name: "高" }));
    await userEvent.selectOptions(screen.getByLabelText("审批策略"), "read-only");

    await userEvent.type(input(), "只读巡检");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));

    expect(onSend).toHaveBeenCalledWith("只读巡检", {
      model: "gpt-4.1-mini",
      reasoningEffort: "high",
      contextLimit: 40,
      permissionMode: "read-only",
    });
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
    await userEvent.selectOptions(screen.getByLabelText("工作区"), "ws-b");
    expect(onSelectWorkspace).toHaveBeenCalledWith("ws-b");
  });

  it("附件与截屏入口是图标按钮，权限提示紧跟在审批按钮右侧", () => {
    renderComposer();
    expect(screen.getByRole("button", { name: "添加文本附件" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "截屏并下载 PNG" })).toBeInTheDocument();

    const note = document.querySelector(".permission-note");
    const select = screen.getByLabelText("审批策略");
    expect(note?.textContent).toBe("写操作需审批");
    // 提示必须紧挨着审批控件（在同一个工具条里，且在它之后）。
    expect(note?.closest(".composer-left-tools")).not.toBeNull();
    const order = Array.from(
      note?.closest(".composer-left-tools")?.children ?? [],
    ).indexOf(note as Element);
    const selectOrder = Array.from(
      note?.closest(".composer-left-tools")?.children ?? [],
    ).indexOf(select.closest("label") as Element);
    expect(order).toBeGreaterThan(selectOrder);
  });
});
