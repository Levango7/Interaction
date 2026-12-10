import { render, screen, within } from "@testing-library/react";import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/components/SettingsView.js";
import type { Health } from "../src/lib/types.js";

const health: Health = {
  name: "prism-agent",
  version: "0.1.0",
  model: { name: "prism-demo", demo: true },
  defaultModel: "prism-demo",
  models: [{ name: "prism-demo", demo: true }],
  workspace: "F:/Nexus/Interaction/agent/workspace",
  uptimeMs: 1234,
};

type SettingsProps = ComponentProps<typeof SettingsView>;

function renderSettings(overrides: Partial<SettingsProps> = {}) {
  const props: SettingsProps = {
    health,
    onOpenView: vi.fn(),
    onOpenCommand: vi.fn(),
    onOpenUser: vi.fn(),
    onBack: vi.fn(),
    ...overrides,
  };
  render(<SettingsView {...props} />);
  return props;
}

async function openGroup(title: string): Promise<void> {
  const nav = screen.getByRole("navigation", { name: "设置分类" });
  const button = Array.from(nav.querySelectorAll("button")).find(
    (item) => item.querySelector("span")?.textContent === title,
  );
  if (!button) throw new Error("settings nav not found: " + title);
  await userEvent.click(button);
}

function groups(): HTMLElement[] {
  return Array.from(document.querySelectorAll(".settings-group")) as HTMLElement[];
}

function items(): HTMLElement[] {
  return Array.from(document.querySelectorAll(".settings-item")) as HTMLElement[];
}

function findItem(name: string): HTMLElement {
  const item = items().find(
    (element) => element.querySelector("strong")?.textContent === name,
  );
  if (!item) throw new Error("settings item not found: " + name);
  return item;
}

afterEach(() => {
  localStorage.clear();
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.accent;
  delete root.dataset.wallpaper;
  delete root.dataset.density;
  delete root.dataset.fontCjk;
  delete root.dataset.fontLatin;
  delete root.dataset.fontSize;
  delete root.dataset.codeFont;
  delete root.dataset.codeSize;
  delete root.dataset.motion;
  delete root.dataset.sendKey;
  delete root.dataset.agentMode;
});

describe("设置独立页面", () => {
  it("是全屏独立页：左栏按四段分组，默认显示常规", async () => {
    renderSettings();
    const nav = screen.getByRole("navigation", { name: "设置分类" });
    expect(
      Array.from(nav.querySelectorAll(".settings-nav-title")).map(
        (item) => item.textContent,
      ),
    ).toEqual(["基础设置", "Agent 能力", "数据与统计", "其他"]);
    expect(screen.getByRole("button", { name: /返回工作区/ })).toBeInTheDocument();
    expect(groups()).toHaveLength(1);
    expect(document.querySelector(".settings-group h2")).toBeNull();
    expect(items()).toHaveLength(1);

    await openGroup("外观");
    expect(items()).toHaveLength(10);

    await openGroup("版本");
    expect(items()).toHaveLength(1);
  });

  it("搜索跨分组过滤，并显示结果计数", async () => {
    renderSettings();
    await userEvent.type(screen.getByLabelText("搜索设置"), "壁纸");
    expect(screen.getByRole("heading", { name: "搜索结果" })).toBeInTheDocument();
    expect(screen.getByText("1 项匹配")).toBeInTheDocument();
    expect(items()).toHaveLength(1);
    expect(items()[0]?.textContent).toContain("壁纸");
  });

  it("返回工作区回调上层；页面上没有多余的偏好/分组副标题", async () => {
    const props = renderSettings();
    expect(screen.queryByText("偏好")).toBeNull();
    expect(screen.queryByText("用户、外观与工作模式")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /返回工作区/ }));
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });

  it("未接入的能力明确标注，不做成看起来能点的按钮", async () => {
    renderSettings();
    await openGroup("浏览器控制");
    const browser = findItem("浏览器");
    expect(browser.className).toContain("is-unavailable");
    expect(browser.getAttribute("aria-disabled")).toBe("true");
    expect(browser.tagName).toBe("DIV");
    const list = document.querySelector(".settings-items") as HTMLElement;
    expect(within(list).queryByRole("button", { name: /浏览器/ })).toBeNull();

    await openGroup("记忆");
    const memory = findItem("记忆");
    /* 记忆三件套已迁入内核（PR-007），不再标「未接入」。 */
    expect(memory.className).not.toContain("is-unavailable");
    expect(memory.textContent).toContain("可用");
  });

  it("用量统计显示本次会话真读数，不做成未接入死行", async () => {
    renderSettings({
      usageStats: { inputTokens: 1200, outputTokens: 340, toolCalls: 5, runs: 2 },
    });
    await openGroup("使用统计");
    const usage = findItem("用量统计");
    expect(usage.className).not.toContain("is-unavailable");
    expect(usage.textContent).toContain("in 1.2k");
    expect(usage.textContent).toContain("out 340");
    expect(usage.textContent).toContain("工具 5 次");
    expect(usage.tagName).toBe("DIV");
  });

  it("没有动作的设置项明确标为只读，不再像可点的按钮", async () => {
    renderSettings();
    await openGroup("版本");
    const version = findItem("版本更新");
    expect(version.className).toContain("is-readonly");
    expect(version.textContent).toContain("只读");

    await openGroup("模型设置");
    /* 浏览器态的大模型只读（没有桌面宿主可打开模型配置） */
    expect(findItem("大模型").textContent).toContain("只读");
  });

  it("模式是编程/工作/设计的真控件：切换即持久化并写到 <html>", async () => {
    renderSettings();
    await openGroup("个性化");
    const mode = findItem("模式");
    expect(mode.className).toContain("is-control");
    expect(mode.className).not.toContain("is-readonly");

    await userEvent.click(screen.getByRole("button", { name: "编程" }));
    expect(document.documentElement.dataset.agentMode).toBe("code");
    expect(localStorage.getItem("prism.mode.v1")).toBe("code");

    await userEvent.click(screen.getByRole("button", { name: "设计" }));
    expect(document.documentElement.dataset.agentMode).toBe("design");
    expect(localStorage.getItem("prism.mode.v1")).toBe("design");
  });

  it("中英字体 / 字号 / 代码样式 / 动效 / 发送键都是真控件", async () => {
    renderSettings();
    await openGroup("外观");
    const root = document.documentElement;

    await userEvent.click(screen.getByRole("button", { name: "宋体" }));
    expect(root.dataset.fontCjk).toBe("song");

    await userEvent.click(screen.getByRole("button", { name: "人文衬线" }));
    expect(root.dataset.fontLatin).toBe("georgia");

    await userEvent.click(
      within(findItem("字号")).getByRole("button", { name: "特大" }),
    );
    expect(root.dataset.fontSize).toBe("xlarge");

    await userEvent.click(screen.getByRole("button", { name: "Consolas" }));
    expect(root.dataset.codeFont).toBe("consolas");

    await userEvent.click(
      within(findItem("代码字号")).getByRole("button", { name: "大" }),
    );
    expect(root.dataset.codeSize).toBe("large");

    await userEvent.click(screen.getByRole("button", { name: "精简" }));
    expect(root.dataset.motion).toBe("reduced");

    await openGroup("对话");
    await userEvent.click(
      within(findItem("发送键")).getByRole("button", {
        name: "Ctrl+Enter 发送",
      }),
    );
    expect(root.dataset.sendKey).toBe("ctrl-enter");

    const saved = JSON.parse(localStorage.getItem("prism.theme.v1") ?? "{}") as Record<
      string,
      string
    >;
    expect(saved).toMatchObject({
      fontCjk: "song",
      fontLatin: "georgia",
      fontSize: "xlarge",
      codeFont: "consolas",
      codeSize: "large",
      motion: "reduced",
      sendKey: "ctrl-enter",
    });
  });

  it("工作空间：显示当前工作区、可切换、可新建工作区与项目", async () => {
    const workspace = {
      id: "w1",
      projectId: "p1",
      name: "主工作区",
      root: "F:/work/demo",
      isDefault: true,
      createdAt: 1,
      updatedAt: 1,
    };
    const second = {
      ...workspace,
      id: "w2",
      name: "副工作区",
      root: "F:/work/alt",
      isDefault: false,
    };
    const project = {
      id: "p1",
      name: "Demo",
      createdAt: 1,
      updatedAt: 1,
      workspaces: [workspace, second],
    };
    const onSelectWorkspace = vi.fn();
    const onCreateWorkspace = vi.fn(async () => second);
    const onCreateProject = vi.fn(async () => ({ id: "p2", name: "新项目" }));
    renderSettings({
      currentProject: project,
      currentWorkspace: workspace,
      onSelectWorkspace,
      onCreateWorkspace,
      onCreateProject,
    });

    await openGroup("工作空间");
    expect(findItem("当前工作区").textContent).toContain("主工作区");

    await userEvent.selectOptions(screen.getByLabelText("切换工作区"), "w2");
    expect(onSelectWorkspace).toHaveBeenCalledWith("w2");

    await userEvent.type(screen.getByLabelText("工作区名称"), "资料");
    await userEvent.type(screen.getByLabelText("工作区路径"), "F:/work/docs");
    await userEvent.click(screen.getByRole("button", { name: "新建" }));
    expect(onCreateWorkspace).toHaveBeenCalledWith("资料", "F:/work/docs", false);

    await userEvent.type(screen.getByLabelText("项目名称"), "新项目");
    await userEvent.click(screen.getByRole("button", { name: "创建" }));
    expect(onCreateProject).toHaveBeenCalledWith("新项目", undefined);
  });

  it("外观 / 主题色 / 壁纸 / 布局是直接生效并持久化的真控件", async () => {
    renderSettings();
    await openGroup("外观");
    const root = document.documentElement;

    await userEvent.click(screen.getByRole("button", { name: "亮色" }));
    expect(root.dataset.theme).toBe("light");

    await userEvent.click(screen.getByRole("button", { name: "天青" }));
    expect(root.dataset.accent).toBe("sky");

    await userEvent.click(screen.getByRole("button", { name: "网格" }));
    expect(root.dataset.wallpaper).toBe("grid");

    await userEvent.click(screen.getByRole("button", { name: "紧凑" }));
    expect(root.dataset.density).toBe("compact");

    const saved = JSON.parse(localStorage.getItem("prism.theme.v1") ?? "{}") as Record<
      string,
      string
    >;
    expect(saved).toMatchObject({
      mode: "light",
      accent: "sky",
      wallpaper: "grid",
      density: "compact",
    });
  });

  it("主题控件行不是导航项：无 chevron、无 aria-disabled、不是 button 行", async () => {
    renderSettings();
    await openGroup("外观");
    for (const name of ["外观", "主题色", "壁纸", "布局"]) {
      const item = findItem(name);
      expect(item.tagName).toBe("DIV");
      expect(item.className).toContain("is-control");
      expect(item.className).not.toContain("is-action");
      expect(item.getAttribute("aria-disabled")).toBeNull();
      expect(item.querySelectorAll("svg")).toHaveLength(1);
    }
  });

  it("有去向但未配置的项仍可点，不因未配置而置灰", async () => {
    renderSettings();
    await openGroup("远程设备");
    const remote = findItem("远程控制");
    expect(remote.tagName).toBe("BUTTON");
    expect(remote.className).toContain("is-action");
    expect(remote.className).not.toContain("is-unavailable");

    await openGroup("MCP 服务器");
    const mcp = findItem("MCP");
    expect(mcp.tagName).toBe("BUTTON");
    expect(mcp.className).toContain("is-action");
    expect(mcp.className).not.toContain("is-unavailable");
  });

  it("版本取自内核健康检查", async () => {
    renderSettings();
    await openGroup("版本");
    expect(findItem("版本更新").textContent).toContain("v0.1.0");
    expect(document.body.textContent).toContain("版本 0.1.0");
  });

  it("内核未连接时版本显示为未连接", async () => {
    renderSettings({ health: null });
    await openGroup("版本");
    expect(findItem("版本更新").textContent).toContain("未连接");
    expect(document.body.textContent).toContain("版本 —");
  });

  it("终端入口打开终端", async () => {
    const props = renderSettings();
    await openGroup("命令");
    await userEvent.click(findItem("终端"));
    expect(props.onOpenCommand).toHaveBeenCalledTimes(1);
  });

  it("远程控制与定时任务分别跳到对应页面", async () => {
    const props = renderSettings();
    await openGroup("远程设备");
    await userEvent.click(findItem("远程控制"));
    expect(props.onOpenView).toHaveBeenCalledWith("remote");

    await openGroup("自动化");
    await userEvent.click(findItem("定时任务"));
    expect(props.onOpenView).toHaveBeenCalledWith("scheduled");
  });

  it("用户入口打开用户面板", async () => {
    const props = renderSettings();
    await userEvent.click(findItem("用户"));
    expect(props.onOpenUser).toHaveBeenCalledTimes(1);
  });
});
