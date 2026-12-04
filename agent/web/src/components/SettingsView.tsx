import { useEffect, useState } from "react";
import type { Health, Session } from "../lib/types.js";
import type { AppView } from "../lib/ui-types.js";
import { desktopApi } from "../lib/desktop.js";
import { compactPath } from "../lib/format.js";
import {
  ACCENTS,
  DENSITIES,
  THEME_MODES,
  WALLPAPERS,
  applyTheme,
  loadTheme,
  saveTheme,
  type DensityId,
  type ThemePrefs,
  type WallpaperId,
} from "../lib/theme.js";
import { Icon, type IconName } from "./Icon.js";

interface SettingsViewProps {
  health: Health | null;
  session: Session | null;
  connection: "connecting" | "live" | "offline";
  onOpenView: (view: AppView) => void;
  onOpenCommand: () => void;
  onOpenUser: () => void;
  onRefreshSession: () => void;
  onBack: () => void;
}

interface SettingsItem {
  id: string;
  name: string;
  desc: string;
  icon: IconName;
  status?: string;
  action?: () => void;
  ready?: boolean;
  /** 行内控件：有 control 的行不是导航项，直接改主题。 */
  control?: "mode" | "accent" | "wallpaper" | "density";
}

interface SettingsDataGroup {
  id: string;
  title: string;
  hint: string;
  items: SettingsItem[];
}

interface SettingsCategory {
  id: string;
  section: "基础设置" | "Agent 能力" | "数据与统计" | "其他";
  title: string;
  itemIds: string[];
}

function Segmented<T extends string>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onSelect: (id: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => onSelect(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function SettingsView({
  health,
  session,
  connection,
  onOpenView,
  onOpenCommand,
  onOpenUser,
  onRefreshSession,
  onBack,
}: SettingsViewProps) {
  const [copied, setCopied] = useState(false);
  const [activeCategoryId, setActiveCategoryId] = useState("general");
  const [query, setQuery] = useState("");
  const [desktopModel, setDesktopModel] = useState<{
    base: string;
    model: string;
    hasKey: boolean;
  } | null>(null);
  const desktop = desktopApi();
  const [theme, setTheme] = useState<ThemePrefs>(() => loadTheme());

  const updateTheme = (patch: Partial<ThemePrefs>) => {
    const next = { ...theme, ...patch };
    setTheme(next);
    saveTheme(next);
  };

  /* 主题改动立刻落到 <html>；单独挂载设置页（不经 main.tsx）时也保持一致。 */
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void desktop.getModelConfig().then((config) => {
      if (!cancelled) setDesktopModel(config);
    });
    return () => {
      cancelled = true;
    };
  }, [desktop]);

  const copyDiagnostics = async () => {
    const payload = {
      kernel: health,
      session: session
        ? { id: session.id, status: session.status, model: session.model }
        : null,
      connection,
      at: new Date().toISOString(),
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const groups: SettingsDataGroup[] = [
    {
      id: "general",
      title: "通用",
      hint: "用户、外观与工作模式",
      items: [
        {
          id: "user",
          name: "用户",
          desc: "本地用户 · 账号系统未启用",
          icon: "user",
          status: "本地",
          action: onOpenUser,
        },
        {
          id: "appearance",
          name: "外观",
          desc: "亮色 / 暗色 / 跟随系统",
          icon: "edit",
          control: "mode",
        },
        {
          id: "theme",
          name: "主题色",
          desc: "强调色与高亮",
          icon: "sparkles",
          control: "accent",
        },
        {
          id: "wallpaper",
          name: "壁纸",
          desc: "背景纹理与氛围",
          icon: "layers",
          control: "wallpaper",
        },
        {
          id: "layout",
          name: "布局",
          desc: "界面密度",
          icon: "grid",
          control: "density",
        },
        {
          id: "mode",
          name: "模式",
          desc: "工作模式；编程/设计模式未接入",
          icon: "layers",
          status: "工作",
        },
      ],
    },
    {
      id: "features",
      title: "功能",
      hint: "浏览器、控制与任务入口",
      items: [
        { id: "browser", name: "浏览器", desc: "内置网页浏览与页面操作", icon: "globe", status: "未接入" },
        { id: "device", name: "设备控制", desc: "本机设备与系统级操作", icon: "gauge", status: "未接入" },
        {
          id: "remote",
          name: "远程控制",
          desc: "查看远程内核与云端连接状态",
          icon: "globe",
          status: "未配置",
          action: () => onOpenView("remote"),
        },
        {
          id: "schedules",
          name: "定时任务",
          desc: "登记计划任务；尚未自动执行",
          icon: "clock",
          status: "可登记",
          action: () => onOpenView("scheduled"),
        },
        {
          id: "command",
          name: "指令行",
          desc: "转发给当前会话；本机命令执行未启用",
          icon: "terminal",
          status: "可用",
          ready: true,
          action: onOpenCommand,
        },
      ],
    },
    {
      id: "agent",
      title: "Agent",
      hint: "模型、工具、记忆与扩展",
      items: [
        { id: "subagent", name: "Subagent", desc: "多代理编排与并行执行", icon: "layers", status: "未接入" },
        { id: "worktree", name: "Worktree", desc: "隔离工作树与并行修改", icon: "file", status: "未接入" },
        { id: "memory", name: "记忆", desc: "跨会话长期记忆", icon: "search", status: "未接入" },
        {
          id: "tools",
          name: "工具",
          desc: "内核真实注册的工具",
          icon: "terminal",
          status: "内置",
          action: () => onOpenView("extensions"),
        },
        {
          id: "plugins",
          name: "插件",
          desc: "插件注册与加载",
          icon: "sparkles",
          status: "未接入",
          action: () => onOpenView("extensions"),
        },
        {
          id: "skills",
          name: "技能",
          desc: "技能包与提示词扩展",
          icon: "zap",
          status: "未接入",
          action: () => onOpenView("extensions"),
        },
        {
          id: "mcp",
          name: "MCP",
          desc: "Model Context Protocol 连接器",
          icon: "grid",
          status: "未配置",
          action: () => onOpenView("extensions"),
        },
        { id: "hooks", name: "钩子", desc: "生命周期事件与拦截器", icon: "alert", status: "未接入" },
        { id: "vector", name: "向量搜索", desc: "语义检索与索引", icon: "search", status: "未接入" },
        {
          id: "model",
          name: "大模型",
          desc: desktop
            ? "桌面端可配置模型与密钥"
            : "浏览器态只读；由内核启动配置决定",
          icon: "zap",
          status: desktopModel?.model || health?.model.name || "未配置",
          ready: Boolean(desktop),
          action: desktop ? () => void desktop.openModelSetup() : undefined,
        },
      ],
    },
    {
      id: "data",
      title: "数据",
      hint: "同步、用量、存储与版本",
      items: [
        { id: "sync", name: "云端同步", desc: "跨设备同步会话与设置", icon: "globe", status: "未接入" },
        { id: "usage", name: "用量统计", desc: "Token、调用次数与成本", icon: "gauge", status: "未接入" },
        { id: "archive", name: "归档存储", desc: "历史会话与交付物归档", icon: "copy", status: "未接入" },
        {
          id: "local",
          name: "本地数据",
          desc: compactPath(health?.workspace ?? "工作区", 32),
          icon: "folder",
          status: "工作区",
          action: () => onOpenView("library"),
        },
        {
          id: "version",
          name: "版本更新",
          desc: "内核与界面版本",
          icon: "refresh",
          status: health ? "v" + health.version : "未连接",
        },
      ],
    },
  ];

  /* 26 个设置项按「基础设置 / Agent 能力 / 数据与统计 / 其他」重组为 21 个分类页；
     分组标题与分类名对齐主流桌面应用的设置结构，而不是只给四个大分组。 */
  const catalog: SettingsCategory[] = [
    { id: "general", section: "基础设置", title: "常规", itemIds: ["user", "mode"] },
    {
      id: "appearance",
      section: "基础设置",
      title: "外观",
      itemIds: ["appearance", "theme", "wallpaper", "layout"],
    },
    { id: "model", section: "基础设置", title: "模型设置", itemIds: ["model"] },
    { id: "browser", section: "基础设置", title: "浏览器控制", itemIds: ["browser"] },
    { id: "device", section: "基础设置", title: "电脑控制", itemIds: ["device"] },
    { id: "remote", section: "基础设置", title: "远程设备", itemIds: ["remote"] },
    {
      id: "behavior",
      section: "Agent 能力",
      title: "行为与工具",
      itemIds: ["tools", "schedules"],
    },
    { id: "memory", section: "Agent 能力", title: "记忆", itemIds: ["memory"] },
    { id: "subagent", section: "Agent 能力", title: "子智能体", itemIds: ["subagent"] },
    { id: "plugins", section: "Agent 能力", title: "插件", itemIds: ["plugins"] },
    { id: "mcp", section: "Agent 能力", title: "MCP 服务器", itemIds: ["mcp"] },
    { id: "skills", section: "Agent 能力", title: "技能", itemIds: ["skills"] },
    { id: "command", section: "Agent 能力", title: "命令", itemIds: ["command"] },
    { id: "hooks", section: "Agent 能力", title: "钩子", itemIds: ["hooks"] },
    { id: "sync", section: "数据与统计", title: "数据同步", itemIds: ["sync"] },
    { id: "usage", section: "数据与统计", title: "使用统计", itemIds: ["usage"] },
    { id: "projects", section: "数据与统计", title: "项目管理", itemIds: ["local"] },
    { id: "worktrees", section: "数据与统计", title: "Worktrees", itemIds: ["worktree"] },
    { id: "archive", section: "数据与统计", title: "归档", itemIds: ["archive"] },
    { id: "vector", section: "其他", title: "向量搜索", itemIds: ["vector"] },
    { id: "version", section: "其他", title: "版本", itemIds: ["version"] },
  ];
  const sections: SettingsCategory["section"][] = [
    "基础设置",
    "Agent 能力",
    "数据与统计",
    "其他",
  ];
  const itemIndex = new Map<string, SettingsItem>(
    groups.flatMap((group) =>
      group.items.map((item) => [item.id, item] as const),
    ),
  );
  const activeCategory = (catalog.find((item) => item.id === activeCategoryId) ??
    catalog[0])!;

  const renderControl = (control: NonNullable<SettingsItem["control"]>) => {
    if (control === "mode") {
      return (
        <Segmented
          label="外观模式"
          options={THEME_MODES}
          value={theme.mode}
          onSelect={(id) => updateTheme({ mode: id })}
        />
      );
    }
    if (control === "accent") {
      return (
        <div className="swatches" role="group" aria-label="主题色">
          {ACCENTS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={"swatch swatch-" + item.id}
              aria-label={item.label}
              title={item.label}
              aria-pressed={theme.accent === item.id}
              onClick={() => updateTheme({ accent: item.id })}
            />
          ))}
        </div>
      );
    }
    if (control === "wallpaper") {
      return (
        <Segmented
          label="壁纸"
          options={WALLPAPERS}
          value={theme.wallpaper}
          onSelect={(id: WallpaperId) => updateTheme({ wallpaper: id })}
        />
      );
    }
    return (
      <Segmented
        label="界面密度"
        options={DENSITIES}
        value={theme.density}
        onSelect={(id: DensityId) => updateTheme({ density: id })}
      />
    );
  };

  const matched = query.trim()
    ? catalog
        .map((category) => ({
          category,
          items: category.itemIds
            .map((id) => itemIndex.get(id))
            .filter((item): item is SettingsItem => Boolean(item))
            .filter((item) =>
              (item.name + " " + item.desc)
                .toLowerCase()
                .includes(query.trim().toLowerCase()),
            ),
        }))
        .filter((entry) => entry.items.length > 0)
    : [
        {
          category: activeCategory,
          items: activeCategory.itemIds
            .map((id) => itemIndex.get(id))
            .filter((item): item is SettingsItem => Boolean(item)),
        },
      ];
  const activeTitle = activeCategory.title;

  return (
    <div className="settings-page">
      <aside className="settings-side">
        <button className="settings-back" onClick={onBack}>
          <Icon name="chevron" className="flip-x" size={14} /> 返回工作区
        </button>
        <label className="settings-search">
          <Icon name="search" size={14} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索设置"
            aria-label="搜索设置"
          />
        </label>
        <nav className="settings-nav" aria-label="设置分类">
          {sections.map((section) => {
            const list = catalog.filter((category) => category.section === section);
            if (list.length === 0) return null;
            return (
              <div className="settings-nav-section" key={section}>
                <span className="settings-nav-title">{section}</span>
                {list.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    aria-current={
                      !query && activeCategoryId === category.id ? "page" : undefined
                    }
                    onClick={() => {
                      setActiveCategoryId(category.id);
                      setQuery("");
                    }}
                  >
                    <span>{category.title}</span>
                    {category.itemIds.length > 1 && (
                      <em>{category.itemIds.length}</em>
                    )}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="settings-side-foot">
          <span>版本 {health?.version ?? "—"}</span>
        </div>
      </aside>

      <main className="settings-main">
        <header className="settings-main-head">
          <div>
            <h1>{query.trim() ? "搜索结果" : activeTitle}</h1>
            {query.trim() && (
              <p>
                {matched.reduce((sum, entry) => sum + entry.items.length, 0)} 项匹配
              </p>
            )}
          </div>
          <div className="settings-head-actions">
            <button className="button" onClick={onRefreshSession}>
              <Icon name="refresh" size={15} />
              刷新会话
            </button>
            <button className="button" onClick={() => void copyDiagnostics()}>
              <Icon name="copy" size={15} />
              {copied ? "已复制" : "复制诊断"}
            </button>
          </div>
        </header>

        <div className="settings-groups">
          {matched.map(({ category, items: categoryItems }) => (
          <section className="settings-group" key={category.id}>
            {query.trim() && (
              <header className="settings-group-head">
                <div>
                  <h2>{category.title}</h2>
                </div>
                <span className="settings-group-count">{categoryItems.length}</span>
              </header>
            )}
            <div className="settings-items">
              {categoryItems.map((item) => {
                /* 三种行：action = 真入口；control = 行内主题控件；其余 = 只读展示。
                   is-unavailable 只作用于只读且未接入/未配置的项 —— 有去向但未配置
                   的项（远程控制 / MCP）保持可点外观，避免「看着不能点其实能点」。 */
                const unavailable = item.status === "未接入" || item.status === "未配置";
                const readonlyStatus = !item.action && !item.control && !unavailable;
                const className =
                  "settings-item" +
                  (item.action ? " is-action" : "") +
                  (item.control ? " is-control" : "") +
                  (readonlyStatus ? " is-readonly" : "") +
                  (unavailable && !item.action && !item.control ? " is-unavailable" : "");
                const content = (
                  <>
                    <span className="settings-item-icon">
                      <Icon name={item.icon} size={16} />
                    </span>
                    <span className="settings-item-copy">
                      <strong>{item.name}</strong>
                      <span>{item.desc}</span>
                    </span>
                    {item.control ? null : (
                      <em className={item.ready ? "is-ready" : ""}>
                        {item.status ?? ""}
                        {readonlyStatus ? " · 只读" : ""}
                      </em>
                    )}
                    {item.action && <Icon name="chevron" size={13} />}
                  </>
                );
                if (item.action) {
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={className}
                      onClick={item.action}
                    >
                      {content}
                    </button>
                  );
                }
                if (item.control) {
                  return (
                    <div key={item.id} className={className}>
                      {content}
                      <span className="settings-item-control">
                        {renderControl(item.control)}
                      </span>
                    </div>
                  );
                }
                return (
                  <div
                    key={item.id}
                    className={className}
                    aria-disabled="true"
                    title={
                      unavailable
                        ? "该能力尚未接入，暂不可用"
                        : "只读展示：该设置暂不可更改"
                    }
                  >
                    {content}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {matched.length === 0 && (
        <p className="settings-empty">没有匹配的设置。</p>
      )}
      </main>
    </div>
  );
}
