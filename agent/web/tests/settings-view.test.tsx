import { render, screen, waitFor } from "@testing-library/react";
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
    ...overrides,
  };
  render(<SettingsView {...props} />);
  return props;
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
  it("按通用、功能、Agent、数据四组铺开，合计 26 项", () => {
    renderSettings();
    expect(groups()).toHaveLength(4);
    expect(groups().map((group) => group.querySelector("h2")?.textContent)).toEqual([
      "通用",
      "功能",
      "Agent",
      "数据",
    ]);
    expect(
      groups().map((group) => group.querySelector(".settings-group-count")?.textContent),
    ).toEqual(["6", "5", "10", "5"]);
    expect(items()).toHaveLength(26);
  });

  it("未接入的能力明确标注，不做成看起来能点的按钮", () => {
    renderSettings();
    const browser = findItem("浏览器");
    expect(browser.className).toContain("is-unavailable");
    expect(browser.getAttribute("aria-disabled")).toBe("true");
    expect(browser.tagName).toBe("DIV");
    expect(screen.queryByRole("button", { name: /浏览器/ })).toBeNull();

    const memory = findItem("记忆");
    expect(memory.className).toContain("is-unavailable");
  });

  it("没有动作的设置项明确标为只读，不再像可点的按钮", () => {
    renderSettings();
    /* 「模式 / 版本更新」没有行为：div（不是按钮）+ is-readonly +
       状态胶囊带「只读」+ title 解释。外观/主题色/壁纸/布局已变成真控件。 */
    for (const name of ["模式", "版本更新"]) {
      const item = findItem(name);
      expect(item.tagName).toBe("DIV");
      expect(item.className).toContain("is-readonly");
      expect(item.className).not.toContain("is-action");
      expect(item.getAttribute("aria-disabled")).toBe("true");
      expect(item.getAttribute("title")).toContain("只读");
      expect(item.textContent).toContain("只读");
      /* 只有左侧图标，没有可点入口的箭头（第二个 svg） */
      expect(item.querySelectorAll("svg")).toHaveLength(1);
    }
    /* 浏览器态的大模型只读（没有桌面宿主可打开模型配置） */
    expect(findItem("大模型").textContent).toContain("只读");
  });

  it("外观 / 主题色 / 壁纸 / 布局是直接生效并持久化的真控件", async () => {
    renderSettings();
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

  it("主题控件行不是导航项：无 chevron、无 aria-disabled、不是 button 行", () => {
    renderSettings();
    for (const name of ["外观", "主题色", "壁纸", "布局"]) {
      const item = findItem(name);
      expect(item.tagName).toBe("DIV");
      expect(item.className).toContain("is-control");
      expect(item.className).not.toContain("is-action");
      expect(item.getAttribute("aria-disabled")).toBeNull();
      expect(item.querySelectorAll("svg")).toHaveLength(1);
    }
  });

  it("有去向但未配置的项仍可点，不因未配置而置灰", () => {
    renderSettings();
    for (const name of ["远程控制", "MCP"]) {
      const item = findItem(name);
      expect(item.tagName).toBe("BUTTON");
      expect(item.className).toContain("is-action");
      expect(item.className).not.toContain("is-unavailable");
    }
  });

  it("版本取自内核健康检查，页脚同时报出会话状态", () => {
    renderSettings();
    expect(findItem("版本更新").textContent).toContain("v0.1.0");
    expect(document.body.textContent).toContain("本地内核版本 0.1.0");
    expect(document.body.textContent).toContain("运行中");
  });

  it("内核未连接时版本显示为未连接", () => {
    renderSettings({ health: null, session: null });
    expect(findItem("版本更新").textContent).toContain("未连接");
    expect(document.body.textContent).toContain("本地内核版本 —");
  });

  it("刷新会话按钮回调上层", async () => {
    const props = renderSettings();
    await userEvent.click(screen.getByRole("button", { name: /刷新会话/ }));
    expect(props.onRefreshSession).toHaveBeenCalledTimes(1);
  });

  it("指令行入口打开指令行", async () => {
    const props = renderSettings();
    await userEvent.click(findItem("指令行"));
    expect(props.onOpenCommand).toHaveBeenCalledTimes(1);
  });

  it("远程控制与定时任务分别跳到对应页面", async () => {
    const props = renderSettings();
    await userEvent.click(findItem("远程控制"));
    expect(props.onOpenView).toHaveBeenCalledWith("remote");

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
