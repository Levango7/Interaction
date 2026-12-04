import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/components/SettingsView.js";
import type { Health, Session } from "../src/lib/types.js";

const health: Health = {
  name: "prism-agent",
  version: "0.1.0",
  model: { name: "prism-demo", demo: true },
  defaultModel: "prism-demo",
  models: [{ name: "prism-demo", demo: true }],
  workspace: "F:/Nexus/Interaction/agent/workspace",
  uptimeMs: 1234,
};

const session: Session = {
  id: "s-1",
  title: "重构内核",
  status: "running",
  model: "prism-demo",
  projectId: "p-1",
  workspaceId: "ws-a",
  workspace: "默认工作区",
  scope: "local",
  createdAt: 0,
  updatedAt: 0,
};

type SettingsProps = ComponentProps<typeof SettingsView>;

function renderSettings(overrides: Partial<SettingsProps> = {}) {
  const props: SettingsProps = {
    health,
    session,
    connection: "live",
    onOpenView: vi.fn(),
    onOpenCommand: vi.fn(),
    onOpenUser: vi.fn(),
    onRefreshSession: vi.fn(),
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

function stubClipboard(writeText: () => Promise<void>): void {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  localStorage.clear();
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.accent;
  delete root.dataset.wallpaper;
  delete root.dataset.density;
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
    expect(items()).toHaveLength(2);

    await openGroup("外观");
    expect(items()).toHaveLength(4);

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
    expect(memory.className).toContain("is-unavailable");
  });

  it("没有动作的设置项明确标为只读，不再像可点的按钮", async () => {
    renderSettings();
    /* 「模式 / 版本更新」没有行为：div（不是按钮）+ is-readonly +
       状态胶囊带「只读」+ title 解释。外观/主题色/壁纸/布局已变成真控件。 */
    const mode = findItem("模式");
    expect(mode.tagName).toBe("DIV");
    expect(mode.className).toContain("is-readonly");
    expect(mode.className).not.toContain("is-action");
    expect(mode.getAttribute("aria-disabled")).toBe("true");
    expect(mode.getAttribute("title")).toContain("只读");
    expect(mode.textContent).toContain("只读");
    expect(mode.querySelectorAll("svg")).toHaveLength(1);

    await openGroup("版本");
    const version = findItem("版本更新");
    expect(version.className).toContain("is-readonly");
    expect(version.textContent).toContain("只读");

    await openGroup("模型设置");
    /* 浏览器态的大模型只读（没有桌面宿主可打开模型配置） */
    expect(findItem("大模型").textContent).toContain("只读");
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
    renderSettings({ health: null, session: null });
    await openGroup("版本");
    expect(findItem("版本更新").textContent).toContain("未连接");
    expect(document.body.textContent).toContain("版本 —");
  });

  it("刷新会话按钮回调上层", async () => {
    const props = renderSettings();
    await userEvent.click(screen.getByRole("button", { name: /刷新会话/ }));
    expect(props.onRefreshSession).toHaveBeenCalledTimes(1);
  });

  it("指令行入口打开指令行", async () => {
    const props = renderSettings();
    await openGroup("命令");
    await userEvent.click(findItem("指令行"));
    expect(props.onOpenCommand).toHaveBeenCalledTimes(1);
  });

  it("远程控制与定时任务分别跳到对应页面", async () => {
    const props = renderSettings();
    await openGroup("远程设备");
    await userEvent.click(findItem("远程控制"));
    expect(props.onOpenView).toHaveBeenCalledWith("remote");

    await openGroup("行为与工具");
    await userEvent.click(findItem("定时任务"));
    expect(props.onOpenView).toHaveBeenCalledWith("scheduled");
  });

  it("用户入口打开用户面板", async () => {
    const props = renderSettings();
    await userEvent.click(findItem("用户"));
    expect(props.onOpenUser).toHaveBeenCalledTimes(1);
  });

  it("复制诊断写进剪贴板并给出反馈", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderSettings();

    await userEvent.click(screen.getByRole("button", { name: "复制诊断" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "已复制" })).toBeInTheDocument();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(writeText.mock.calls[0]?.[0] as string) as {
      kernel: Health | null;
      session: { id: string; status: string; model: string } | null;
      connection: string;
    };
    expect(payload.kernel?.version).toBe("0.1.0");
    expect(payload.session?.status).toBe("running");
    expect(payload.connection).toBe("live");
  });

  it("剪贴板不可用时不谎报成功", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    stubClipboard(writeText);
    renderSettings();

    await userEvent.click(screen.getByRole("button", { name: "复制诊断" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("button", { name: "复制诊断" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "已复制" })).toBeNull();
  });
});
