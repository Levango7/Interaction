import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "../src/components/SettingsView.js";
import { exportBackupData, getAuditEvents, getUsageSummary } from "../src/lib/api.js";
import type {
  DesktopApi,
  DesktopModelConfig,
  DesktopModelProfileInput,
  UpdateCheckResult,
} from "../src/lib/desktop.js";
import type { Health, ToolCatalogEntry } from "../src/lib/types.js";

vi.mock("../src/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/api.js")>();
  return { ...actual, getUsageSummary: vi.fn(), getAuditEvents: vi.fn(), exportBackupData: vi.fn() };
});
const mockGetUsageSummary = vi.mocked(getUsageSummary);
const mockGetAuditEvents = vi.mocked(getAuditEvents);
const mockExportBackupData = vi.mocked(exportBackupData);

const health: Health = {
  name: "prism-agent",
  version: "0.1.0",
  model: { name: "prism-demo", demo: true },
  defaultModel: "prism-demo",
  models: [{ name: "prism-demo", demo: true }],
  workspace: "F:/Nexus/Interaction/agent/workspace",
  uptimeMs: 1234,
};

const onlineHealth: Health = {
  ...health,
  model: { name: "gpt-4.1-mini", demo: false },
  defaultModel: "gpt-4.1-mini",
  models: [{ name: "gpt-4.1-mini", demo: false }],
  provider: { id: "openai", label: "OpenAI" },
};

const defaultTools: ToolCatalogEntry[] = [
  "workspace_read",
  "workspace_write",
  "spawn_agent",
  "git_worktree_add",
  "remember",
  "web_search",
].map((name) => ({
  name,
  description: name,
  requiresApproval: false,
  readOnly: false,
  parallelSafe: false,
  autoApproveInAcceptEdits: false,
  source: "builtin",
  modes: {},
}));

beforeEach(() => {
  mockGetUsageSummary.mockReset();
  mockGetUsageSummary.mockResolvedValue({
    summary: {
      hasUsage: true,
      inputTokens: 1200,
      outputTokens: 300,
      totalTokens: 1500,
      modelCalls: 3,
    },
  });
  mockGetAuditEvents.mockReset();
  mockGetAuditEvents.mockResolvedValue({ events: [], total: 0 });
});

type SettingsProps = ComponentProps<typeof SettingsView>;

function renderSettings(overrides: Partial<SettingsProps> = {}) {
  const props: SettingsProps = {
    health,
    tools: defaultTools,
    onOpenView: vi.fn(),
    onOpenCommand: vi.fn(),
    onOpenUser: vi.fn(),
    onBack: vi.fn(),
    ...overrides,
  };
  render(<SettingsView {...props} />);
  return props;
}

/* 26 个单项目分类按 groups 合并成 5 组后，旧用例里的分类名映射到所属分组；
   usage / version 仍是面板态，由分组内 item action 进入。 */
const GROUP_FOR: Record<string, string> = {
  "常规": "通用",
  "外观": "通用",
  "对话": "通用",
  "键盘快捷键": "通用",
  "浏览器控制": "功能",
  "电脑控制": "功能",
  "远程设备": "功能",
  "自动化": "功能",
  "命令": "功能",
  "个性化": "通用",
  "模型设置": "Agent",
  "行为与工具": "Agent",
  "记忆": "Agent",
  "子智能体": "Agent",
  "插件": "Agent",
  "MCP 服务器": "Agent",
  "技能": "Agent",
  "钩子": "Agent",
  "向量搜索": "Agent",
  "数据同步": "数据",
  "使用统计": "数据",
  "项目管理": "工作空间",
  "Worktrees": "Agent",
  "归档": "数据",
  "版本": "数据",
};

async function openGroup(title: string): Promise<void> {
  const nav = screen.getByRole("navigation", { name: "设置分类" });
  const groupTitle = GROUP_FOR[title] ?? title;
  const button = Array.from(nav.querySelectorAll("button")).find(
    (item) => item.querySelector("span")?.textContent === groupTitle,
  );
  if (!button) throw new Error("settings nav not found: " + groupTitle);
  await userEvent.click(button);
}

async function openUsagePanel(): Promise<void> {
  await openGroup("数据");
  await userEvent.click(findItem("用量统计"));
}

async function openVersionPanel(): Promise<void> {
  await openGroup("数据");
  await userEvent.click(findItem("版本更新"));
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

/** 桌面宿主桥是可选全局；每个用例自行安装，结束后移除，避免影响浏览器态用例。 */
function installDesktop(
  overrides: {
    config?: Record<string, unknown>;
    setResult?: Record<string, unknown>;
    testResult?: Record<string, unknown>;
  } = {},
) {
  const api = {
    isDesktop: true,
    bootstrap: vi.fn(async () => ({ needsModelSetup: false })),
    getModelConfig: vi.fn(async () => ({
      base: "",
      model: "",
      temperature: 0,
      hasKey: false,
      priceInput: null,
      priceOutput: null,
      currency: "¥",
      ...overrides.config,
    })),
    setModelConfig: vi.fn(async () => ({
      ok: true,
      hasKey: true,
      ...overrides.setResult,
    })),
    setModelProfile: vi.fn(async (_cfg: DesktopModelProfileInput) => ({
      ok: true,
      restarted: false,
      profile: { savedProfileId: "p-new" } as DesktopModelConfig,
      ...overrides.setResult,
    })),
    setActiveModelProfile: vi.fn(async (_id: string) => ({
      ok: true,
      profile: {} as DesktopModelConfig,
      ...overrides.setResult,
    })),
    deleteModelProfile: vi.fn(async (_id: string) => ({
      ok: true,
      profile: {} as DesktopModelConfig,
      ...overrides.setResult,
    })),
    listModelProfiles: vi.fn(async () => ({ activeId: "default", profiles: [] })),
    testModelConnection: vi.fn(async () => ({
      ok: true,
      code: "ok",
      message: "连接成功，模型可用。",
      ...overrides.testResult,
    })),
    saveGitToken: vi.fn(),
    clearGitToken: vi.fn(),
    openExternal: vi.fn(),
    openModelSetup: vi.fn(),
    getAutoLaunch: vi.fn(async () => ({ openAtLogin: false })),
    setAutoLaunch: vi.fn(async (on: boolean) => ({ openAtLogin: Boolean(on) })),
    checkForUpdates: vi.fn(
      async (): Promise<UpdateCheckResult> => ({
        ok: true,
        updateAvailable: false,
        currentVersion: "0.1.0",
        latestVersion: null,
        message: "当前已是最新版本（v0.1.0）",
      }),
    ),
  };
  Object.defineProperty(window, "prismDesktop", {
    configurable: true,
    value: api as unknown as DesktopApi,
  });
  return api;
}

afterEach(() => {
  Reflect.deleteProperty(window, "prismDesktop");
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
  it("是全屏独立页：左栏按三段分组、五个分组页，默认显示通用", async () => {
    renderSettings();
    const skipLink = screen.getByRole("link", { name: "跳到主要内容" });
    expect(skipLink).toHaveAttribute("href", "#settings-main");
    expect(document.getElementById("settings-main")).not.toBeNull();
    const nav = screen.getByRole("navigation", { name: "设置分类" });
    expect(
      Array.from(nav.querySelectorAll(".settings-nav-title")).map(
        (item) => item.textContent,
      ),
    ).toEqual(["基础设置", "Agent 能力", "数据与统计"]);
    expect(
      Array.from(nav.querySelectorAll("button > span")).map(
        (item) => item.textContent,
      ),
    ).toEqual(["通用", "功能", "工作空间", "Agent", "数据"]);
    expect(nav.querySelectorAll("button")).toHaveLength(5);
    const generalButton = Array.from(nav.querySelectorAll("button")).find(
      (item) => item.querySelector("span")?.textContent === "通用",
    );
    expect(generalButton?.getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("heading", { name: "通用", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /返回工作区/ })).toBeInTheDocument();
    expect(groups()).toHaveLength(1);
    expect(document.querySelector(".settings-group h2")).toBeNull();
    expect(items()).toHaveLength(15);

    await openVersionPanel();
    /* 页面形态变了：版本行改成真面板，不再是单行 item（功能未退化）。 */
    expect(items()).toHaveLength(0);
    expect(screen.getByTestId("version-panel")).toBeInTheDocument();
  });

  it("model 深链落到 Agent 分组，模型项置顶且导航高亮正确", () => {
    renderSettings({ initialCategoryId: "model" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Agent");
    expect(items()[0]?.querySelector("strong")?.textContent).toBe("大模型");
    const nav = screen.getByRole("navigation", { name: "设置分类" });
    const agentButton = Array.from(nav.querySelectorAll("button")).find(
      (item) => item.querySelector("span")?.textContent === "Agent",
    );
    expect(agentButton?.getAttribute("aria-current")).toBe("page");
    expect(
      Array.from(nav.querySelectorAll("button")).filter(
        (item) => item.getAttribute("aria-current") === "page",
      ),
    ).toHaveLength(1);
  });

  it("initialCategoryId=usage 直接进入用量面板", async () => {
    renderSettings({ initialCategoryId: "usage", health: onlineHealth });
    expect(await screen.findByTestId("usage-page")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "用量统计", level: 1 })).toBeInTheDocument();
  });

  it("initialCategoryId=version 直接进入版本面板且主标题正确", () => {
    renderSettings({ initialCategoryId: "version" });
    expect(screen.getByTestId("version-panel")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("版本更新");
    expect(screen.queryByRole("heading", { name: "通用", level: 1 })).toBeNull();
  });

  it("搜索跨分组过滤，并显示结果计数", async () => {
    renderSettings();
    await userEvent.type(screen.getByLabelText("搜索设置"), "工作");
    expect(screen.getByRole("heading", { name: "搜索结果" })).toBeInTheDocument();
    expect(document.querySelectorAll(".settings-group").length).toBeGreaterThan(1);
    expect(screen.getByText(/\d+ 项匹配/)).toBeInTheDocument();
    expect(items().length).toBeGreaterThan(1);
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
    /* 灰显 item 行保留，旁边补一张不可点的诚实说明卡。 */
    const note = document.querySelector(
      '[data-testid="placeholder-note"][data-category="browser"]',
    ) as HTMLElement;
    expect(note).not.toBeNull();
    expect(note.querySelector("p")?.textContent).toBe(
      "当前版本尚未接入内置网页浏览与页面操作，属于后续规划。",
    );
    expect(note.getAttribute("role")).toBeNull();
    expect(note).not.toHaveAttribute("onclick");
    expect(note.textContent).not.toMatch(/可用|即将|敬请期待|\d{4}|\d{1,2}[-/]\d{1,2}/);

    await openGroup("记忆");
    const memory = findItem("记忆");
    /* 记忆三件套已迁入内核（PR-007），不再标「未接入」。 */
    expect(memory.className).not.toContain("is-unavailable");
    expect(memory.textContent).toContain("可用");
  });

  it("用量统计是设置分类：进入后在主区承载用量页，不再跳主导航", async () => {
    const props = renderSettings({ health: onlineHealth });
    await openUsagePanel();
    expect(await screen.findByTestId("usage-page")).toBeInTheDocument();
    expect(await screen.findByTestId("usage-total")).toHaveTextContent("1,500");
    expect(
      screen.getByRole("heading", { name: "用量统计", level: 1 }),
    ).toBeInTheDocument();
    expect(document.querySelector(".settings-main-head")).toBeNull();
    expect(() => findItem("用量统计")).toThrow();
    expect(props.onOpenView).not.toHaveBeenCalled();
  });

  it("安全审计是设置中的只读面板：从数据分组进入，不跳主导航", async () => {
    const props = renderSettings({ health: onlineHealth });
    await openGroup("数据");
    const auditItem = findItem("安全审计");
    expect(auditItem.tagName).toBe("BUTTON");
    await userEvent.click(auditItem);
    expect(await screen.findByTestId("audit-page")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "安全审计", level: 1 }),
    ).toBeInTheDocument();
    expect(await screen.findByTestId("audit-empty")).toHaveTextContent(
      "还没有审计事件",
    );
    expect(document.querySelector(".settings-main-head")).toBeNull();
    expect(() => findItem("安全审计")).toThrow();
    expect(props.onOpenView).not.toHaveBeenCalled();
  });

  it("没有动作的设置项明确标为只读，不再像可点的按钮", async () => {
    renderSettings();
    await openVersionPanel();
    /* 版本页已改成只读事实面板：无 button / role=button / 「只读」字样。 */
    const panel = screen.getByTestId("version-panel");
    expect(panel.textContent).toMatch(/应用版本\s*v0\.1\.0/);
    expect(panel.querySelectorAll("button")).toHaveLength(0);
    expect(panel.querySelector('[role="button"]')).toBeNull();
    expect(panel.textContent).not.toContain("只读");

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
    expect(mcp.querySelector("em")?.textContent).toBe("前往扩展页");
  });

  it("版本取自内核健康检查", async () => {
    renderSettings();
    await openVersionPanel();
    expect(screen.getByTestId("version-app").textContent).toBe("v0.1.0");
    expect(document.body.textContent).toContain("版本 0.1.0");
  });

  it("内核未连接时版本显示为未连接", async () => {
    renderSettings({ health: null });
    await openVersionPanel();
    expect(screen.getByTestId("version-offline")).toHaveTextContent(
      "未连接内核，无法读取环境信息",
    );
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

  it("工作区与项目表单的提示按 scope 隔离，不串台", async () => {
    renderSettings({
      onCreateWorkspace: vi.fn(async () => null),
      onCreateProject: vi.fn(async () => null),
    });
    await openGroup("工作空间");
    const workspaceForm = screen.getByLabelText("工作区名称").closest("form")!;
    const projectForm = screen.getByLabelText("项目名称").closest("form")!;

    await userEvent.click(within(workspaceForm).getByRole("button", { name: "新建" }));
    expect(within(workspaceForm).getByText("名称与路径都要填写")).toBeInTheDocument();
    expect(within(projectForm).queryByText("名称与路径都要填写")).toBeNull();

    await userEvent.click(within(projectForm).getByRole("button", { name: "创建" }));
    expect(within(projectForm).getByText("项目名称不能为空")).toBeInTheDocument();
    expect(within(workspaceForm).queryByText("项目名称不能为空")).toBeNull();
    expect(within(workspaceForm).getByText("名称与路径都要填写")).toBeInTheDocument();
  });
});

describe("模型设置就地字段组", () => {
  it("桌面态用 control 展开连接/凭据/单价三段，Key 不回显", async () => {
    installDesktop({
      config: {
        base: "https://api.example.com/v1",
        model: "gpt-4.1-mini",
        hasKey: true,
        priceInput: 1,
        priceOutput: 2,
        currency: "¥",
      },
    });
    renderSettings({ initialCategoryId: "model" });
    await waitFor(() =>
      expect(screen.getByText("已配置 API Key")).toBeInTheDocument(),
    );

    expect(findItem("大模型").className).toContain("is-control");
    expect(findItem("大模型").tagName).toBe("DIV");
    expect(
      Array.from(document.querySelectorAll(".settings-group h2")).map(
        (node) => node.textContent,
      ),
    ).toEqual(["模型配置", "连接信息", "凭据", "单价（可选）"]);
    expect((screen.getByLabelText("Base URL") as HTMLInputElement).value).toBe(
      "https://api.example.com/v1",
    );
    const key = screen.getByLabelText("API Key") as HTMLInputElement;
    expect(key.type).toBe("password");
    expect(key.value).toBe("");
    expect(key.placeholder).toBe("留空表示不更换");
    expect(screen.queryByText("未配置 API Key")).toBeNull();
  });

  it("半配单价就地报错且不提交；补齐后保存并生效，Key 不清空回显", async () => {
    const api = installDesktop();
    renderSettings({ initialCategoryId: "model" });
    await waitFor(() =>
      expect(screen.getByText("未配置 API Key")).toBeInTheDocument(),
    );
    expect((screen.getByLabelText("Base URL") as HTMLInputElement).placeholder).toBe(
      "https://api.openai.com/v1",
    );
    expect((screen.getByLabelText("模型") as HTMLInputElement).placeholder).toBe(
      "gpt-4.1-mini",
    );

    await userEvent.type(screen.getByLabelText("Base URL"), "https://api.example.com/v1");
    await userEvent.type(screen.getByLabelText("模型"), "gpt-4.1-mini");
    await userEvent.type(screen.getByLabelText("API Key"), "sk-test");
    await userEvent.type(screen.getByLabelText("输入价"), "1");
    expect(
      screen.getByText("输入价和输出价要一起填，才会显示估算花费"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "保存并生效" }));
    expect(api.setModelConfig).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText("输出价"), "2");
    await userEvent.click(screen.getByRole("button", { name: "保存并生效" }));
    await waitFor(() =>
      expect(api.setModelConfig).toHaveBeenCalledWith({
        base: "https://api.example.com/v1",
        model: "gpt-4.1-mini",
        key: "sk-test",
        priceInput: "1",
        priceOutput: "2",
        currency: "¥",
      }),
    );
    expect(
      await screen.findByText("已保存并生效；内核在后台重启。"),
    ).toBeInTheDocument();
    expect((screen.getByLabelText("API Key") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("输入价") as HTMLInputElement).value).toBe("1");
  });

  it("测试连接与清除密钥都就地反馈，清除只传 key:null", async () => {
    const api = installDesktop();
    renderSettings({ initialCategoryId: "model" });
    await waitFor(() =>
      expect(screen.getByText("未配置 API Key")).toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole("button", { name: "测试连接" }));
    expect(
      await screen.findByText("连接成功，模型可用。"),
    ).toBeInTheDocument();
    expect(api.testModelConnection).toHaveBeenCalledTimes(1);

    await userEvent.click(
      screen.getByRole("button", { name: "清除密钥，用演示内核" }),
    );
    await waitFor(() =>
      expect(api.setModelConfig).toHaveBeenCalledWith({ key: null }),
    );
    expect(
      await screen.findByText(/已清除密钥，正在使用演示内核/),
    ).toBeInTheDocument();
  });

  it("多模型 profile：选择切换表单、设为当前、删除配置", async () => {
    const p1 = {
      id: "p-1",
      name: "默认模型",
      base: "https://a.example.com/v1",
      model: "model-a",
      temperature: 0.2,
      hasKey: false,
      active: true,
      priceInput: null as number | null,
      priceOutput: null as number | null,
      currency: "¥",
    };
    const p2 = {
      id: "p-2",
      name: "DeepSeek",
      base: "https://ds.example.com/v1",
      model: "deepseek-flash",
      temperature: 0.4,
      hasKey: true,
      active: false,
      priceInput: 1,
      priceOutput: 2,
      currency: "¥",
    };
    const api = installDesktop({
      config: {
        profileId: "p-1",
        profileName: "默认模型",
        base: p1.base,
        model: p1.model,
        temperature: 0.2,
        hasKey: false,
        activeId: "p-1",
        profiles: [p1, p2],
      },
    });
    api.setActiveModelProfile.mockResolvedValueOnce({
      ok: true,
      profile: {
        activeId: "p-2",
        base: p2.base,
        model: p2.model,
        temperature: p2.temperature,
        hasKey: true,
        profiles: [{ ...p1, active: false }, { ...p2, active: true }],
      },
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    api.deleteModelProfile.mockResolvedValueOnce({
      ok: true,
      profile: {
        activeId: "p-1",
        base: p1.base,
        model: p1.model,
        temperature: 0.2,
        hasKey: false,
        profiles: [p1],
      },
    });
    renderSettings({ initialCategoryId: "model" });
    await waitFor(() =>
      expect(screen.getByLabelText("Base URL")).toHaveValue(p1.base),
    );
    const select = screen.getByLabelText("模型配置");
    expect(select).toHaveValue("p-1");

    await userEvent.selectOptions(select, "p-2");
    expect(screen.getByLabelText("Base URL")).toHaveValue("https://ds.example.com/v1");
    expect(screen.getByLabelText("模型")).toHaveValue("deepseek-flash");
    expect(screen.getByLabelText("配置名称")).toHaveValue("DeepSeek");
    expect(screen.getByText("已配置 API Key")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "设为当前" }));
    expect(api.setActiveModelProfile).toHaveBeenCalledWith("p-2");
    expect(
      await screen.findByText("已切换当前模型配置；内核在后台重启。"),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "删除配置" }));
    expect(confirm).toHaveBeenCalled();
    expect(api.deleteModelProfile).toHaveBeenCalledWith("p-2");
    await waitFor(() => expect(screen.getByLabelText("模型配置")).toHaveValue("p-1"));
    expect(screen.getByLabelText("Base URL")).toHaveValue(p1.base);
    expect(screen.queryByRole("button", { name: "删除配置" })).toBeNull();
    confirm.mockRestore();
  });

  it("新建 profile 走 setModelProfile（不传 id）并回填选中", async () => {
    const api = installDesktop();
    const defaultProfile = {
      id: "default",
      name: "默认模型",
      base: "",
      model: "",
      temperature: 0.2,
      hasKey: false,
      active: true,
      priceInput: null,
      priceOutput: null,
      currency: "¥",
    };
    const newProfile = {
      ...defaultProfile,
      id: "p-new",
      name: "新配置",
      base: "https://new.example.com/v1",
      model: "new-model",
      active: false,
    };
    api.setModelProfile.mockResolvedValueOnce({
      ok: true,
      restarted: false,
      profile: {
        savedProfileId: "p-new",
        activeId: "default",
        base: defaultProfile.base,
        model: defaultProfile.model,
        temperature: defaultProfile.temperature,
        hasKey: defaultProfile.hasKey,
        profiles: [defaultProfile, newProfile],
      },
    });
    renderSettings({ initialCategoryId: "model" });
    await waitFor(() =>
      expect(screen.getByLabelText("模型配置")).toHaveValue("default"),
    );

    await userEvent.selectOptions(screen.getByLabelText("模型配置"), "__new__");
    expect(screen.getByLabelText("配置名称")).toHaveValue("模型 2");
    await userEvent.clear(screen.getByLabelText("配置名称"));
    await userEvent.type(screen.getByLabelText("配置名称"), "新配置");
    await userEvent.type(
      screen.getByLabelText("Base URL"),
      "https://new.example.com/v1",
    );
    await userEvent.type(screen.getByLabelText("模型"), "new-model");
    await userEvent.type(screen.getByLabelText("API Key"), "sk-new");
    await userEvent.click(screen.getByRole("button", { name: "保存配置" }));

    await waitFor(() =>
      expect(api.setModelProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "新配置",
          base: "https://new.example.com/v1",
          model: "new-model",
          key: "sk-new",
          priceInput: "",
          priceOutput: "",
          currency: "¥",
        }),
      ),
    );
    expect(api.setModelProfile.mock.calls[0]?.[0]).not.toHaveProperty("id");
    expect(
      await screen.findByText("已保存模型配置「新配置」。"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("模型配置")).toHaveValue("p-new");
    expect(screen.getByRole("button", { name: "设为当前" })).toBeInTheDocument();
  });

  it("加密不可用时整条 danger 提示 + 重试，保存按钮禁用", async () => {
    installDesktop({
      setResult: {
        ok: false,
        code: "encryption_unavailable",
        message: "safeStorage not available",
      },
    });
    renderSettings({ initialCategoryId: "model" });
    await waitFor(() =>
      expect(screen.getByText("未配置 API Key")).toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole("button", { name: "保存并生效" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "本机密钥库不可用，Key 无法安全保存。请检查系统钥匙串权限后重试。",
    );
    expect(screen.getByRole("button", { name: "保存并生效" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
  });

  it("未配 Key 时分类以圆点 + 待配置弱强调", async () => {
    installDesktop();
    renderSettings({ initialCategoryId: "model", modelSetupHint: true });
    expect(screen.getByRole("heading", { name: "Agent" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "设置分类" });
    const button = Array.from(nav.querySelectorAll("button")).find(
      (item) => item.querySelector("span")?.textContent === "Agent",
    );
    expect(button?.className).toContain("model-setup-pending");
    expect(button?.querySelector(".model-setup-dot")).not.toBeNull();
    expect(screen.getByText("待配置")).toBeInTheDocument();
  });

  it("关闭引导后圆点与待配置文案撤销", () => {
    installDesktop();
    renderSettings({ initialCategoryId: "model", modelSetupHint: false });
    expect(document.querySelector(".model-setup-dot")).toBeNull();
    expect(findItem("大模型").textContent).toContain("prism-demo");
    expect(screen.queryByText("待配置")).toBeNull();
  });

  it("保存 Key 成功后待配置圆点与文案撤销", async () => {
    installDesktop();
    renderSettings({ initialCategoryId: "model", modelSetupHint: true });
    await waitFor(() =>
      expect(screen.getByText("未配置 API Key")).toBeInTheDocument(),
    );
    expect(document.querySelector(".model-setup-dot")).not.toBeNull();
    expect(screen.getByText("待配置")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "保存并生效" }));
    await waitFor(() =>
      expect(screen.getByText("已配置 API Key")).toBeInTheDocument(),
    );
    expect(document.querySelector(".model-setup-dot")).toBeNull();
    expect(screen.queryByText("待配置")).toBeNull();
  });
});

describe("用量页归位设置页", () => {
  it("使用统计分类承载同一 UsageView：真实 token 与账单脚注同屏，侧栏无用量入口", async () => {
    mockGetUsageSummary.mockResolvedValueOnce({
      summary: {
        hasUsage: true,
        inputTokens: 38000,
        outputTokens: 2000,
        totalTokens: 40000,
        modelCalls: 7,
        cost: {
          currency: "¥",
          input: 0.0304,
          output: 0.0304,
          total: 0.0608,
          priceInputPerMillion: 2,
          priceOutputPerMillion: 8,
          estimated: true,
        },
      },
    });
    const props = renderSettings({ health: onlineHealth });
    await openUsagePanel();
    expect(await screen.findByTestId("usage-total")).toHaveTextContent("40,000");
    expect(screen.getByTestId("usage-cost-row")).toHaveTextContent("≈ ¥0.0608");
    expect(screen.getByTestId("usage-cost-note")).toHaveTextContent(
      "估算，以供应商账单为准",
    );
    expect(screen.getByTestId("usage-cache-section")).toBeInTheDocument();
    expect(props.onOpenView).not.toHaveBeenCalled();
    expect(() => findItem("用量统计")).toThrow();
  });

  it("离线仍显示用量页自身错误态，不再回到设置页重复一套统计口径", async () => {
    mockGetUsageSummary.mockRejectedValueOnce(new Error("kernel down"));
    renderSettings({ health });
    await openUsagePanel();
    expect(await screen.findByTestId("usage-error")).toHaveTextContent(
      "无法连接内核，暂不显示用量",
    );
    expect(screen.getByTestId("usage-demo-banner")).toBeInTheDocument();
    expect(screen.getByTestId("usage-cache-section")).toBeInTheDocument();
    expect(screen.queryByTestId("usage-total")).toBeNull();
  });

  it("搜索态命中用量项后点击，留在设置页内打开使用统计分类", async () => {
    const props = renderSettings();
    await userEvent.type(screen.getByLabelText("搜索设置"), "用量");
    const item = findItem("用量统计");
    expect(item.textContent).toContain("在本页查看");
    expect(item.textContent).not.toContain("未接入");
    await userEvent.click(item);
    expect(await screen.findByTestId("usage-page")).toBeInTheDocument();
    expect(props.onOpenView).not.toHaveBeenCalled();
  });
});

describe("版本真面板", () => {
  it("用 health 真值填满字段，不虚构界面版本、无假交互", async () => {
    const rich: Health = {
      ...onlineHealth,
      version: "2.3.4",
      name: "prism-kernel",
      workspaceRoot: "F:/work/root",
      uptimeMs: 9_000_000,
    };
    renderSettings({ health: rich });
    await openVersionPanel();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("版本更新");
    expect(screen.queryByRole("heading", { name: "通用", level: 1 })).toBeNull();
    const panel = screen.getByTestId("version-panel");
    expect(screen.getByTestId("version-app")).toHaveTextContent("v2.3.4");
    expect(screen.getByTestId("version-kernel")).toHaveTextContent("prism-kernel");
    expect(screen.getByTestId("version-model")).toHaveTextContent("gpt-4.1-mini");
    expect(screen.getByTestId("version-model").textContent).not.toContain("演示内核");
    expect(screen.getByTestId("version-models")).toHaveTextContent("gpt-4.1-mini");
    expect(screen.getByTestId("version-provider")).toHaveTextContent("OpenAI");
    expect(screen.getByTestId("version-workspace")).toHaveTextContent("F:/work/root");
    expect(screen.getByTestId("version-uptime")).toHaveTextContent("2 小时 30 分钟");
    expect(panel.textContent).not.toContain("界面版本");
    expect(panel.querySelectorAll("button")).toHaveLength(0);
    expect(panel.querySelector('[role="button"]')).toBeNull();
  });

  it("demo 模型追加演示内核标记，provider 缺失显示未配置", async () => {
    renderSettings({ health });
    await openVersionPanel();
    expect(screen.getByTestId("version-model")).toHaveTextContent("prism-demo（演示内核）");
    expect(screen.getByTestId("version-models")).toHaveTextContent("prism-demo（演示内核）");
    expect(screen.getByTestId("version-provider")).toHaveTextContent("未配置");
  });

  it("模型列表为空时显示暂无模型", async () => {
    renderSettings({
      health: { ...onlineHealth, models: [], provider: undefined },
    });
    await openVersionPanel();
    expect(screen.getByTestId("version-models")).toHaveTextContent("暂无模型");
    expect(screen.getByTestId("version-provider")).toHaveTextContent("未配置");
  });

  it.each([
    [30_000, "不足 1 分钟"],
    [5 * 60_000, "5 分钟"],
    [2 * 3_600_000 + 30 * 60_000, "2 小时 30 分钟"],
    [26 * 3_600_000, "1 天 2 小时"],
  ])("运行时长 %i ms 显示为 %s", async (ms, label) => {
    renderSettings({ health: { ...onlineHealth, uptimeMs: ms } });
    await openVersionPanel();
    expect(screen.getByTestId("version-uptime")).toHaveTextContent(label);
  });
});

describe("桌面更新检查", () => {
  it("无 Prism 发布记录时如实说明，不误报旧工坊版本", async () => {
    const api = installDesktop();
    api.checkForUpdates.mockResolvedValueOnce({
      ok: true,
      updateAvailable: false,
      currentVersion: "0.1.0",
      latestVersion: null,
      message:
        "尚无 Prism Agent 桌面版发布记录（旧 v3.7.x 属于旧工坊，不会误报为更新）",
    });
    renderSettings({ health: onlineHealth });
    await openVersionPanel();
    await userEvent.click(screen.getByRole("button", { name: "检查更新" }));
    await waitFor(() => expect(api.checkForUpdates).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("update-result")).toHaveTextContent(
      "尚无 Prism Agent 桌面版发布记录",
    );
    expect(screen.queryByRole("button", { name: "打开下载页" })).toBeNull();
  });

  it("发现新版本时展示版本号并可打开下载页（仍手动安装）", async () => {
    const api = installDesktop();
    const url =
      "https://github.com/Levango7/Interaction/releases/tag/prism-agent-v0.2.0";
    api.checkForUpdates.mockResolvedValueOnce({
      ok: true,
      updateAvailable: true,
      currentVersion: "0.1.0",
      latestVersion: "0.2.0",
      url,
    });
    renderSettings({ health: onlineHealth });
    await openVersionPanel();
    await userEvent.click(screen.getByRole("button", { name: "检查更新" }));
    expect(await screen.findByTestId("update-result")).toHaveTextContent(
      "发现新版本 v0.2.0（当前 v0.1.0）",
    );
    await userEvent.click(screen.getByRole("button", { name: "打开下载页" }));
    expect(api.openExternal).toHaveBeenCalledWith(url);
  });

  it("检查失败就地报错，不伪装成最新", async () => {
    const api = installDesktop();
    api.checkForUpdates.mockResolvedValueOnce({
      ok: false,
      error: "更新服务返回 HTTP 503",
    });
    renderSettings({ health: onlineHealth });
    await openVersionPanel();
    await userEvent.click(screen.getByRole("button", { name: "检查更新" }));
    const result = await screen.findByRole("alert");
    expect(result).toHaveTextContent("更新服务返回 HTTP 503");
    expect(screen.queryByText(/最新版本/)).toBeNull();
  });
});

describe("诚实占位说明卡", () => {
  it.each([
    ["浏览器控制", "browser", "内置网页浏览与页面操作"],
    ["电脑控制", "device", "本机设备与系统级操作"],
    ["钩子", "hooks", "生命周期事件与拦截器"],
    ["数据同步", "sync", "跨设备同步会话与设置"],
    ["归档", "archive", "历史会话与交付物归档"],
  ])("%s 分类有说明卡且文案来自 desc", async (title, categoryId, desc) => {
    renderSettings();
    await openGroup(title);
    const note = document.querySelector(
      `[data-testid="placeholder-note"][data-category="${categoryId}"]`,
    ) as HTMLElement;
    expect(note).not.toBeNull();
    expect(note.querySelector("p")).toHaveTextContent(
      `当前版本尚未接入${desc}，属于后续规划。`,
    );
    expect(note.querySelector(".settings-placeholder-note-icon svg")).not.toBeNull();
    expect(note.tagName).toBe("DIV");
    expect(note.querySelectorAll("button")).toHaveLength(0);
    expect(note.getAttribute("role")).toBeNull();
    expect(note.textContent).not.toMatch(/可用|即将|敬请期待|\d{4}年/);
    const row = Array.from(document.querySelectorAll(".settings-item")).find((el) =>
      el.textContent?.includes(desc),
    );
    expect(row).toBeDefined();
    expect(row?.className).toContain("is-unavailable");
    expect(row?.querySelector("em")?.textContent ?? "").toContain("未接入");
  });

  it("能力真值派生：记忆/子代理/Worktree 可用，向量搜索诚实标未接入", async () => {
    renderSettings();
    await openGroup("Agent");
    for (const [id, name] of [
      ["memory", "记忆"],
      ["subagent", "Subagent"],
      ["worktree", "Worktree"],
    ] as const) {
      expect(
        document.querySelector(
          `[data-testid="placeholder-note"][data-category="${id}"]`,
        ),
      ).toBeNull();
      expect(findItem(name).className).not.toContain("is-unavailable");
      expect(findItem(name).textContent).toContain("可用");
    }
    expect(findItem("向量搜索").className).toContain("is-unavailable");
    expect(findItem("向量搜索").textContent).toContain("未接入");
  });

  it("shell 已启用时终端描述如实说明逐次审批", async () => {
    renderSettings({ health: { ...onlineHealth, shell: { enabled: true } } });
    await openGroup("功能");
    expect(findItem("终端").textContent).toContain("本机 shell 已启用");
  });

  it("shell 未启用时终端描述保持转发当前会话", async () => {
    renderSettings({ health: { ...onlineHealth, shell: { enabled: false } } });
    await openGroup("功能");
    expect(findItem("终端").textContent).toContain("命令执行未启用");
  });

  it("hooks 已配置时钩子项显示可用、不再挂未接入占位卡", async () => {
    renderSettings({
      health: { ...onlineHealth, hooks: { enabled: true, count: 2 } },
    });
    await openGroup("Agent");
    expect(
      document.querySelector(
        '[data-testid="placeholder-note"][data-category="hooks"]',
      ),
    ).toBeNull();
    const item = findItem("钩子");
    expect(item.className).not.toContain("is-unavailable");
    expect(item.textContent).toContain("可用");
  });

  it("hooks 未配置时钩子项仍诚实标未接入", async () => {
    renderSettings();
    await openGroup("Agent");
    expect(findItem("钩子").textContent).toContain("未接入");
    expect(
      document.querySelector(
        '[data-testid="placeholder-note"][data-category="hooks"]',
      ),
    ).not.toBeNull();
  });
});

describe("跳转文案统一", () => {
  it.each([
    ["插件", "插件"],
    ["技能", "技能"],
    ["MCP 服务器", "MCP"],
  ])("%s 显示前往扩展页，仍可点且守卫不误灰显", async (navTitle, itemName) => {
    const props = renderSettings();
    await openGroup(navTitle);
    const item = findItem(itemName);
    expect(item.querySelector("em")?.textContent).toBe("前往扩展页");
    expect(item.className).toContain("is-action");
    expect(item.className).not.toContain("is-unavailable");
    expect(item.tagName).toBe("BUTTON");
    expect(item.querySelector("svg")).not.toBeNull();
    await userEvent.click(item);
    expect(props.onOpenView).toHaveBeenCalledWith("extensions");
    const rowText = item.textContent ?? "";
    expect(rowText).not.toContain("未接入");
    expect(rowText).not.toContain("未配置");
  });
});

describe("数据备份导出", () => {
  it("设置页点击导出备份：调用 /api/export 并触发 JSON 下载", async () => {
    mockExportBackupData.mockResolvedValueOnce({
      schemaVersion: 1,
      exportedAt: 123,
      sessions: [{ id: "s1" }],
      messages: [{ id: "m1" }, { id: "m2" }],
    });
    const createObjectURL = vi.fn(() => "blob:prism-backup");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(globalThis.URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(globalThis.URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL,
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    try {
      renderSettings();
      await openGroup("数据");
      await userEvent.click(screen.getByRole("button", { name: "导出备份" }));
      await waitFor(() => expect(mockExportBackupData).toHaveBeenCalledTimes(1));
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(click).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByText(
          "已导出备份：会话 1 个、消息 2 条（不含密钥与凭据）。",
        ),
      ).toBeInTheDocument();
    } finally {
      click.mockRestore();
    }
  });
});

describe("桌面开机自启设置", () => {
  it("浏览器态明确标注仅桌面版，不渲染开关", () => {
    renderSettings();
    const item = findItem("开机自启");
    expect(item.textContent).toContain("仅桌面版");
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.querySelectorAll("button")).toHaveLength(0);
  });

  it("桌面端读取真实状态，切换调用 IPC 并反馈结果", async () => {
    const api = installDesktop();
    api.getAutoLaunch.mockResolvedValue({ openAtLogin: false });
    api.setAutoLaunch
      .mockResolvedValueOnce({ openAtLogin: true })
      .mockResolvedValueOnce({ openAtLogin: false });
    renderSettings();
    const item = findItem("开机自启");
    const group = await waitFor(() =>
      within(item).getByRole("group", { name: "开机自启" }),
    );
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: "关闭" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(api.getAutoLaunch).toHaveBeenCalledTimes(1);

    await userEvent.click(within(group).getByRole("button", { name: "开启" }));
    await waitFor(() => expect(api.setAutoLaunch).toHaveBeenCalledWith(true));
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: "开启" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(item.textContent).toContain("已开启");

    await userEvent.click(within(group).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(api.setAutoLaunch).toHaveBeenLastCalledWith(false));
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: "关闭" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(item.textContent).toContain("已关闭开机自启");
  });

  it("设置失败时保持原状态并显示错误", async () => {
    const api = installDesktop();
    api.getAutoLaunch.mockResolvedValue({ openAtLogin: false });
    api.setAutoLaunch.mockRejectedValue(new Error("登录项被系统拒绝"));
    renderSettings();
    const item = findItem("开机自启");
    const group = await waitFor(() =>
      within(item).getByRole("group", { name: "开机自启" }),
    );
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: "关闭" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    await userEvent.click(within(group).getByRole("button", { name: "开启" }));
    await waitFor(() =>
      expect(item.textContent).toContain("设置失败：登录项被系统拒绝"),
    );
    expect(within(group).getByRole("button", { name: "关闭" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("系统回读未生效时提示并回到实际状态", async () => {
    const api = installDesktop();
    api.getAutoLaunch.mockResolvedValue({ openAtLogin: false });
    api.setAutoLaunch.mockResolvedValue({ openAtLogin: false });
    renderSettings();
    const item = findItem("开机自启");
    const group = await waitFor(() =>
      within(item).getByRole("group", { name: "开机自启" }),
    );
    await waitFor(() =>
      expect(within(group).getByRole("button", { name: "关闭" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    await userEvent.click(within(group).getByRole("button", { name: "开启" }));
    await waitFor(() =>
      expect(item.textContent).toContain("系统未接受该设置"),
    );
    expect(within(group).getByRole("button", { name: "关闭" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});

describe("设置中心的信息密度（UI-1）", () => {
  it("首屏聚焦常用项，更多选项默认收起并可按需展开", async () => {
    renderSettings();
    const details = document.querySelector(".settings-advanced") as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    const summary = details.querySelector("summary") as HTMLElement;
    expect(summary.textContent).toContain("字体、排版、动效与 Agent 模式");
    await userEvent.click(summary);
    expect(details.open).toBe(true);
    expect(findItem("字号")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "特大" })).toBeInTheDocument();
  });
});
