import { useEffect, useRef, useState, type JSX } from "react";
import type {
  Health,
  ProjectWithWorkspaces,
  Workspace,
} from "../lib/types.js";
import type { AppView } from "../lib/ui-types.js";
import { desktopApi, type DesktopModelConfig } from "../lib/desktop.js";
import { compactPath } from "../lib/format.js";
import {
  ACCENTS,
  CODE_FONTS,
  CODE_SIZES,
  DENSITIES,
  FONT_CJK,
  FONT_LATIN,
  FONT_SIZES,
  MOTIONS,
  SEND_KEYS,
  THEME_MODES,
  WALLPAPERS,
  applyTheme,
  loadTheme,
  saveTheme,
  type CodeFontId,
  type CodeSizeId,
  type DensityId,
  type FontCjkId,
  type FontLatinId,
  type FontSizeId,
  type MotionId,
  type SendKeyId,
  type ThemePrefs,
  type WallpaperId,
} from "../lib/theme.js";
import {
  AGENT_MODES,
  applyMode,
  loadMode,
  saveMode,
  type AgentModeId,
} from "../lib/mode.js";
import { Icon, type IconName } from "./Icon.js";
import { UsageView } from "./UsageView.js";

interface SettingsViewProps {
  health: Health | null;
  projects?: ProjectWithWorkspaces[];
  currentProject?: ProjectWithWorkspaces | null;
  currentWorkspace?: Workspace | null;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: (
    name: string,
    root: string,
    isDefault?: boolean,
  ) => Promise<Workspace | null>;
  onCreateProject?: (
    name: string,
    root?: string,
  ) => Promise<{ id: string; name: string } | null>;
  onOpenView: (view: AppView) => void;
  onOpenCommand: () => void;
  onOpenUser: () => void;
  onBack: () => void;
  /** 引导条「去模型设置」带入的初始分类；不传则打开常规。 */
  initialCategoryId?: string;
  /** bootstrap.needsModelSetup 且引导条未关闭：高亮「模型设置」分类。 */
  modelSetupHint?: boolean;
}

interface SettingsItem {
  id: string;
  name: string;
  desc: string;
  icon: IconName;
  status?: string;
  action?: () => void;
  ready?: boolean;
  /** 行内控件：有 control 的行不是导航项，直接改设置。 */
  control?:
    | "mode"
    | "accent"
    | "wallpaper"
    | "density"
    | "font-cjk"
    | "font-latin"
    | "font-size"
    | "code-font"
    | "code-size"
    | "motion"
    | "send-key"
    | "agent-mode"
    | "workspace-select"
    | "workspace-create"
    | "project-create"
    | "model-config";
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

function formatUptime(ms: number): string {
  if (ms < 60_000) return "不足 1 分钟";
  if (ms < 3_600_000) return Math.floor(ms / 60_000) + " 分钟";
  if (ms < 86_400_000) {
    const hours = Math.floor(ms / 3_600_000);
    const minutes = Math.floor((ms % 3_600_000) / 60_000);
    return hours + " 小时 " + minutes + " 分钟";
  }
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  return days + " 天 " + hours + " 小时";
}

/** 9 项无能力分类共用一句诚实说明；唯一文案来源是 item.desc。 */
function placeholderReason(desc: string): string {
  return "当前版本尚未接入" + desc.replace(/[。.]$/, "") + "，属于后续规划。";
}

const PLACEHOLDER_CATEGORY_IDS = [
  "browser",
  "device",
  "memory",
  "subagent",
  "hooks",
  "vector",
  "sync",
  "archive",
  "worktrees",
] as const;

function SettingsPlaceholderNote({
  icon,
  title,
  reason,
  categoryId,
}: {
  icon: IconName;
  title: string;
  reason: string;
  categoryId: string;
}): JSX.Element {
  return (
    <div
      className="settings-placeholder-note"
      data-testid="placeholder-note"
      data-category={categoryId}
      aria-disabled="true"
    >
      <span className="settings-placeholder-note-icon">
        <Icon name={icon} size={16} />
      </span>
      <div>
        <strong>{title}</strong>
        <p>{reason}</p>
      </div>
    </div>
  );
}

function VersionPanel({ health }: { health: Health | null }): JSX.Element {
  return (
    <div className="version-panel" data-testid="version-panel">
      <div className="usage-head">
        <h2>环境信息</h2>
      </div>
      {!health ? (
        <p className="version-offline" data-testid="version-offline">
          未连接内核，无法读取环境信息
        </p>
      ) : (
        <dl className="version-list">
          <div className="version-row">
            <dt>应用版本</dt>
            <dd data-testid="version-app">v{health.version}</dd>
          </div>
          <div className="version-row">
            <dt>内核名称</dt>
            <dd data-testid="version-kernel">{health.name}</dd>
          </div>
          <div className="version-row">
            <dt>当前模型</dt>
            <dd data-testid="version-model">
              {health.model.name}
              {health.model.demo ? "（演示内核）" : ""}
            </dd>
          </div>
          <div className="version-row">
            <dt>默认模型</dt>
            <dd>{health.defaultModel}</dd>
          </div>
          <div className="version-row">
            <dt>模型列表</dt>
            <dd data-testid="version-models">
              {health.models.length ? (
                <ul className="version-models">
                  {health.models.map((model, index) => (
                    <li key={index}>
                      {model.name}
                      {model.demo ? "（演示内核）" : ""}
                    </li>
                  ))}
                </ul>
              ) : (
                "暂无模型"
              )}
            </dd>
          </div>
          <div className="version-row">
            <dt>提供商</dt>
            <dd data-testid="version-provider">
              {health.provider?.label ?? "未配置"}
            </dd>
          </div>
          <div className="version-row">
            <dt>工作区路径</dt>
            <dd data-testid="version-workspace">
              {compactPath(
                health.workspaceRoot ?? health.workspace ?? "未连接内核",
                44,
              )}
            </dd>
          </div>
          <div className="version-row">
            <dt>运行时长</dt>
            <dd data-testid="version-uptime">{formatUptime(health.uptimeMs)}</dd>
          </div>
        </dl>
      )}
    </div>
  );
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
  currentProject = null,
  currentWorkspace = null,
  onSelectWorkspace,
  onCreateWorkspace,
  onCreateProject,
  onOpenView,
  onOpenCommand,
  onOpenUser,
  onBack,
  initialCategoryId,
  modelSetupHint = false,
}: SettingsViewProps) {
  const [activeCategoryId, setActiveCategoryId] = useState(
    initialCategoryId ?? "general",
  );
  const [query, setQuery] = useState("");
  const [desktopModel, setDesktopModel] = useState<DesktopModelConfig | null>(null);
  /* 模型设置表单：Key 输入永远是单次写入值，回填时不回显真实 Key。 */
  const [modelBase, setModelBase] = useState("");
  const [modelName, setModelName] = useState("");
  const [modelKey, setModelKey] = useState("");
  const [modelPriceInput, setModelPriceInput] = useState("");
  const [modelPriceOutput, setModelPriceOutput] = useState("");
  const [modelCurrency, setModelCurrency] = useState("¥");
  const [busyAction, setBusyAction] = useState<"save" | "test" | "clear" | null>(
    null,
  );
  const [encryptionUnavailable, setEncryptionUnavailable] = useState(false);
  const modelRetryRef = useRef<Parameters<
    NonNullable<ReturnType<typeof desktopApi>>["setModelConfig"]
  >[0] | null>(null);
  const desktop = desktopApi();
  const [theme, setTheme] = useState<ThemePrefs>(() => loadTheme());
  const [agentMode, setAgentMode] = useState<AgentModeId>(() => loadMode());
  const [wsName, setWsName] = useState("");
  const [wsRoot, setWsRoot] = useState("");
  const [wsDefault, setWsDefault] = useState(false);
  const [projName, setProjName] = useState("");
  const [projRoot, setProjRoot] = useState("");
  const [formNote, setFormNote] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [formBusy, setFormBusy] = useState(false);

  const updateTheme = (patch: Partial<ThemePrefs>) => {
    const next = { ...theme, ...patch };
    setTheme(next);
    saveTheme(next);
  };

  const updateAgentMode = (mode: AgentModeId) => {
    setAgentMode(mode);
    saveMode(mode);
    applyMode(mode);
  };

  const submitWorkspace = async () => {
    if (!onCreateWorkspace) {
      setFormNote({ kind: "error", text: "需要连接内核后才能创建工作区" });
      return;
    }
    const name = wsName.trim();
    const root = wsRoot.trim();
    if (!name || !root) {
      setFormNote({ kind: "error", text: "名称与路径都要填写" });
      return;
    }
    setFormBusy(true);
    try {
      const created = await onCreateWorkspace(name, root, wsDefault);
      if (created) {
        setWsName("");
        setWsRoot("");
        setWsDefault(false);
        setFormNote({ kind: "ok", text: "已创建工作区：" + created.name });
      } else {
        setFormNote({ kind: "error", text: "创建失败：检查路径是否在内核允许的范围内" });
      }
    } finally {
      setFormBusy(false);
    }
  };

  const submitProject = async () => {
    if (!onCreateProject) {
      setFormNote({ kind: "error", text: "需要连接内核后才能创建项目" });
      return;
    }
    const name = projName.trim();
    if (!name) {
      setFormNote({ kind: "error", text: "项目名称不能为空" });
      return;
    }
    setFormBusy(true);
    try {
      const created = await onCreateProject(name, projRoot.trim() || undefined);
      if (created) {
        setProjName("");
        setProjRoot("");
        setFormNote({ kind: "ok", text: "已创建项目：" + created.name });
      } else {
        setFormNote({ kind: "error", text: "创建失败：检查路径是否在内核允许的范围内" });
      }
    } finally {
      setFormBusy(false);
    }
  };

  /* 主题改动立刻落到 <html>；单独挂载设置页（不经 main.tsx）时也保持一致。 */
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void desktop.getModelConfig().then((config) => {
      if (cancelled) return;
      setDesktopModel(config);
      setModelBase(config.base ?? "");
      setModelName(config.model ?? "");
      setModelPriceInput(config.priceInput == null ? "" : String(config.priceInput));
      setModelPriceOutput(
        config.priceOutput == null ? "" : String(config.priceOutput),
      );
      setModelCurrency(config.currency || "¥");
      setModelKey("");
    });
    return () => {
      cancelled = true;
    };
  }, [desktop]);

  const setBusy = (action: "save" | "test" | "clear" | null) => {
    setBusyAction(action);
    setFormBusy(action !== null);
  };

  const priceIncomplete =
    Boolean(modelPriceInput.trim()) !== Boolean(modelPriceOutput.trim());
  const priceNote = "输入价和输出价要一起填，才会显示估算花费";

  const onPriceChange = (side: "input" | "output", value: string) => {
    const nextInput = side === "input" ? value : modelPriceInput;
    const nextOutput = side === "output" ? value : modelPriceOutput;
    if (side === "input") setModelPriceInput(value);
    else setModelPriceOutput(value);
    const incomplete = Boolean(nextInput.trim()) !== Boolean(nextOutput.trim());
    if (incomplete) setFormNote({ kind: "error", text: priceNote });
    else if (formNote?.text === priceNote) setFormNote(null);
  };

  const saveModel = async (cfg: Parameters<
    NonNullable<ReturnType<typeof desktopApi>>["setModelConfig"]
  >[0]) => {
    if (!desktop) return;
    modelRetryRef.current = cfg;
    setEncryptionUnavailable(false);
    setFormNote(null);
    setBusy("save");
    try {
      const result = await desktop.setModelConfig(cfg);
      if (!result.ok) {
        if (result.code === "encryption_unavailable") {
          setEncryptionUnavailable(true);
        }
        setFormNote({
          kind: "error",
          text: result.message || "保存失败，请重试",
        });
        return;
      }
      setDesktopModel((current) => ({
        base: cfg.base ?? current?.base ?? "",
        model: cfg.model ?? current?.model ?? "",
        temperature: current?.temperature ?? 0,
        hasKey: result.hasKey ?? true,
        priceInput: cfg.priceInput ?? null,
        priceOutput: cfg.priceOutput ?? null,
        currency: cfg.currency ?? "¥",
      }));
      setModelKey("");
      setFormNote({
        kind: "ok",
        text: "已保存并生效；内核在后台重启。",
      });
    } catch (error) {
      setFormNote({
        kind: "error",
        text: error instanceof Error ? error.message : "保存失败，请重试",
      });
    } finally {
      setBusy(null);
    }
  };

  const submitModel = () => {
    if (!desktop || formBusy || encryptionUnavailable) return;
    if (priceIncomplete) {
      setFormNote({ kind: "error", text: priceNote });
      return;
    }
    const key = modelKey.trim();
    void saveModel({
      base: modelBase.trim(),
      model: modelName.trim(),
      ...(key ? { key } : {}),
      priceInput: modelPriceInput.trim(),
      priceOutput: modelPriceOutput.trim(),
      currency: modelCurrency.trim() || "¥",
    });
  };

  const testModel = async () => {
    if (!desktop || formBusy) return;
    setFormNote(null);
    setBusy("test");
    try {
      const result = await desktop.testModelConnection({
        base: modelBase.trim(),
        model: modelName.trim(),
        key: modelKey.trim() || undefined,
      });
      setFormNote({
        kind: result.ok ? "ok" : "error",
        text: result.message || (result.ok ? "连接成功" : "连接失败"),
      });
    } catch (error) {
      setFormNote({
        kind: "error",
        text: error instanceof Error ? error.message : "连接失败",
      });
    } finally {
      setBusy(null);
    }
  };

  const clearModelKey = () => {
    if (!desktop || formBusy || encryptionUnavailable) return;
    setBusy("clear");
    setFormNote(null);
    void desktop
      .setModelConfig({ key: null })
      .then((result) => {
        if (!result.ok) {
          if (result.code === "encryption_unavailable") {
            setEncryptionUnavailable(true);
          }
          setFormNote({
            kind: "error",
            text: result.message || "清除失败，请重试",
          });
          return;
        }
        setDesktopModel((current) => ({
          ...(current ?? {
            base: "",
            model: "",
            temperature: 0,
            priceInput: null,
            priceOutput: null,
            currency: "¥",
          }),
          hasKey: false,
        }));
        setModelKey("");
        setFormNote({
          kind: "ok",
          text: "已清除密钥，正在使用演示内核；内核在后台重启。",
        });
      })
      .catch((error: unknown) => {
        setFormNote({
          kind: "error",
          text: error instanceof Error ? error.message : "清除失败，请重试",
        });
      })
      .finally(() => setBusy(null));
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
          id: "font-cjk",
          name: "中文字体",
          desc: "系统默认 / 黑体 / 宋体 / 楷体",
          icon: "edit",
          control: "font-cjk",
        },
        {
          id: "font-latin",
          name: "英文字体",
          desc: "系统默认 / 无衬线 / 人文衬线 / 等宽",
          icon: "edit",
          control: "font-latin",
        },
        {
          id: "font-size",
          name: "字号",
          desc: "小 / 标准 / 大 / 特大（整页缩放）",
          icon: "edit",
          control: "font-size",
        },
        {
          id: "code-font",
          name: "代码字体",
          desc: "代码块与终端使用的等宽字体",
          icon: "terminal",
          control: "code-font",
        },
        {
          id: "code-size",
          name: "代码字号",
          desc: "代码块字号：小 / 标准 / 大",
          icon: "terminal",
          control: "code-size",
        },
        {
          id: "motion",
          name: "动效",
          desc: "标准 / 精简（关闭过渡与动画）",
          icon: "zap",
          control: "motion",
        },
        {
          id: "send-key",
          name: "发送键",
          desc: "Enter 直接发送，或 Ctrl+Enter 发送",
          icon: "chevron",
          control: "send-key",
        },
        {
          id: "mode",
          name: "模式",
          desc: "编程 / 工作 / 设计共用同一内核；模式影响系统提示词与输入提示",
          icon: "layers",
          control: "agent-mode",
        },
        {
          id: "shortcuts",
          name: "键盘快捷键",
          desc: "Ctrl K 搜索 · Ctrl N 新建会话（设置页除外） · Esc 关闭面板",
          icon: "terminal",
          status: "内置",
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
          name: "终端",
          desc: "命令执行未启用；输入转发当前会话",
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
        { id: "subagent", name: "Subagent", desc: "多代理编排与并行执行", icon: "layers", status: "可用" },
        { id: "worktree", name: "Worktree", desc: "隔离工作树与并行修改", icon: "file", status: "未接入" },
        { id: "memory", name: "记忆", desc: "跨会话长期记忆", icon: "search", status: "可用" },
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
          status: "前往扩展页",
          action: () => onOpenView("extensions"),
        },
        {
          id: "skills",
          name: "技能",
          desc: "技能包与提示词扩展",
          icon: "zap",
          status: "前往扩展页",
          action: () => onOpenView("extensions"),
        },
        {
          id: "mcp",
          name: "MCP",
          desc: "Model Context Protocol 连接器",
          icon: "grid",
          status: "前往扩展页",
          action: () => onOpenView("extensions"),
        },
        { id: "hooks", name: "钩子", desc: "生命周期事件与拦截器", icon: "alert", status: "未接入" },
        { id: "vector", name: "向量搜索", desc: "语义检索与索引", icon: "search", status: "可用" },
        {
          id: "model",
          name: "大模型",
          desc: desktop
            ? "桌面端可配置模型与密钥"
            : "浏览器态只读；由内核启动配置决定",
          icon: "zap",
          status:
            modelSetupHint && desktop
              ? "待配置"
              : desktopModel?.model || health?.model.name || "未配置",
          ready: Boolean(desktop),
          control: desktop ? "model-config" : undefined,
        },
      ],
    },
    {
      id: "workspace",
      title: "工作空间",
      hint: "项目、工作区与路径",
      items: [
        {
          id: "workspace-current",
          name: "当前工作区",
          desc: currentWorkspace
            ? compactPath(currentWorkspace.root, 44)
            : "未配置工作区",
          icon: "folder",
          status: currentWorkspace?.name ?? "未配置",
        },
        {
          id: "workspace-switch",
          name: "切换工作区",
          desc: currentProject
            ? "在当前项目的 " +
              String(currentProject.workspaces.length) +
              " 个工作区之间切换"
            : "连接内核后可用",
          icon: "grid",
          control: "workspace-select",
        },
        {
          id: "workspace-create",
          name: "新建工作区",
          desc: "为当前项目登记一个新的根目录",
          icon: "folder",
          control: "workspace-create",
        },
        {
          id: "project-create",
          name: "新建项目",
          desc: "项目聚合多个工作区；路径可留空使用默认目录",
          icon: "sparkles",
          control: "project-create",
        },
        {
          id: "workspace-root",
          name: "内核工作区根",
          desc: compactPath(
            health?.workspaceRoot ?? health?.workspace ?? "未连接内核",
            44,
          ),
          icon: "file",
          status: "启动配置",
        },
      ],
    },
    {
      id: "data",
      title: "数据",
      hint: "同步、用量、存储与版本",
      items: [
        { id: "sync", name: "云端同步", desc: "跨设备同步会话与设置", icon: "globe", status: "未接入" },
        {
          id: "usage",
          name: "用量统计",
          desc: "按内核真实回报累计 token；金额显示为估算",
          icon: "gauge",
          status: "在本页查看",
          action: () => {
            setActiveCategoryId("usage");
            setQuery("");
          },
        },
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
    { id: "general", section: "基础设置", title: "常规", itemIds: ["user"] },
    {
      id: "appearance",
      section: "基础设置",
      title: "外观",
      itemIds: [
        "appearance",
        "theme",
        "wallpaper",
        "layout",
        "font-cjk",
        "font-latin",
        "font-size",
        "code-font",
        "code-size",
        "motion",
      ],
    },
    {
      id: "workspaces",
      section: "基础设置",
      title: "工作空间",
      itemIds: [
        "workspace-current",
        "workspace-switch",
        "workspace-create",
        "project-create",
        "workspace-root",
      ],
    },
    { id: "chat", section: "基础设置", title: "对话", itemIds: ["send-key"] },
    { id: "model", section: "基础设置", title: "模型设置", itemIds: ["model"] },
    { id: "browser", section: "基础设置", title: "浏览器控制", itemIds: ["browser"] },
    { id: "device", section: "基础设置", title: "电脑控制", itemIds: ["device"] },
    { id: "remote", section: "基础设置", title: "远程设备", itemIds: ["remote"] },
    { id: "automation", section: "基础设置", title: "自动化", itemIds: ["schedules"] },
    {
      id: "shortcuts",
      section: "基础设置",
      title: "键盘快捷键",
      itemIds: ["shortcuts"],
    },
    { id: "persona", section: "Agent 能力", title: "个性化", itemIds: ["mode"] },
    {
      id: "behavior",
      section: "Agent 能力",
      title: "行为与工具",
      itemIds: ["tools"],
    },
    { id: "memory", section: "Agent 能力", title: "记忆", itemIds: ["memory"] },
    { id: "subagent", section: "Agent 能力", title: "子智能体", itemIds: ["subagent"] },
    { id: "plugins", section: "Agent 能力", title: "插件", itemIds: ["plugins"] },
    { id: "mcp", section: "Agent 能力", title: "MCP 服务器", itemIds: ["mcp"] },
    { id: "skills", section: "Agent 能力", title: "技能", itemIds: ["skills"] },
    { id: "command", section: "Agent 能力", title: "命令", itemIds: ["command"] },
    { id: "hooks", section: "Agent 能力", title: "钩子", itemIds: ["hooks"] },
    { id: "vector", section: "Agent 能力", title: "向量搜索", itemIds: ["vector"] },
    { id: "sync", section: "数据与统计", title: "数据同步", itemIds: ["sync"] },
    { id: "usage", section: "数据与统计", title: "使用统计", itemIds: ["usage"] },
    { id: "projects", section: "数据与统计", title: "项目管理", itemIds: ["local"] },
    { id: "worktrees", section: "数据与统计", title: "Worktrees", itemIds: ["worktree"] },
    { id: "archive", section: "数据与统计", title: "归档", itemIds: ["archive"] },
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
  /* 用量不是主导航视图：仅在设置页「使用统计」分类内承载同一个 UsageView。 */
  const showUsagePanel = !query.trim() && activeCategoryId === "usage";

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
    if (control === "density") {
      return (
        <Segmented
          label="界面密度"
          options={DENSITIES}
          value={theme.density}
          onSelect={(id: DensityId) => updateTheme({ density: id })}
        />
      );
    }
    if (control === "font-cjk") {
      return (
        <Segmented
          label="中文字体"
          options={FONT_CJK}
          value={theme.fontCjk}
          onSelect={(id: FontCjkId) => updateTheme({ fontCjk: id })}
        />
      );
    }
    if (control === "font-latin") {
      return (
        <Segmented
          label="英文字体"
          options={FONT_LATIN}
          value={theme.fontLatin}
          onSelect={(id: FontLatinId) => updateTheme({ fontLatin: id })}
        />
      );
    }
    if (control === "font-size") {
      return (
        <Segmented
          label="字号"
          options={FONT_SIZES}
          value={theme.fontSize}
          onSelect={(id: FontSizeId) => updateTheme({ fontSize: id })}
        />
      );
    }
    if (control === "code-font") {
      return (
        <Segmented
          label="代码字体"
          options={CODE_FONTS}
          value={theme.codeFont}
          onSelect={(id: CodeFontId) => updateTheme({ codeFont: id })}
        />
      );
    }
    if (control === "code-size") {
      return (
        <Segmented
          label="代码字号"
          options={CODE_SIZES}
          value={theme.codeSize}
          onSelect={(id: CodeSizeId) => updateTheme({ codeSize: id })}
        />
      );
    }
    if (control === "motion") {
      return (
        <Segmented
          label="动效"
          options={MOTIONS}
          value={theme.motion}
          onSelect={(id: MotionId) => updateTheme({ motion: id })}
        />
      );
    }
    if (control === "send-key") {
      return (
        <Segmented
          label="发送键"
          options={SEND_KEYS}
          value={theme.sendKey}
          onSelect={(id: SendKeyId) => updateTheme({ sendKey: id })}
        />
      );
    }
    if (control === "agent-mode") {
      return (
        <Segmented
          label="Agent 模式"
          options={AGENT_MODES.map((item) => ({ id: item.id, label: item.label }))}
          value={agentMode}
          onSelect={(id: AgentModeId) => updateAgentMode(id)}
        />
      );
    }
    if (control === "workspace-select") {
      const options = currentProject?.workspaces ?? [];
      return (
        <div className="settings-form">
          <select
            className="settings-select"
            aria-label="切换工作区"
            value={currentWorkspace?.id ?? ""}
            disabled={!onSelectWorkspace || options.length === 0}
            onChange={(event) => {
              if (event.target.value) onSelectWorkspace?.(event.target.value);
            }}
          >
            {options.length === 0 && <option value="">未配置工作区</option>}
            {options.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.root}
              </option>
            ))}
          </select>
        </div>
      );
    }
    if (control === "workspace-create") {
      return (
        <form
          className="settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submitWorkspace();
          }}
        >
          <input
            aria-label="工作区名称"
            placeholder="名称"
            value={wsName}
            disabled={formBusy}
            onChange={(event) => setWsName(event.target.value)}
          />
          <input
            aria-label="工作区路径"
            placeholder={"F:\\work\\project"}
            value={wsRoot}
            disabled={formBusy}
            onChange={(event) => setWsRoot(event.target.value)}
          />
          <label className="settings-form-check">
            <input
              type="checkbox"
              checked={wsDefault}
              disabled={formBusy}
              onChange={(event) => setWsDefault(event.target.checked)}
            />
            设为默认
          </label>
          <button type="submit" disabled={formBusy}>
            新建
          </button>
          {formNote && (
            <span
              className={
                "settings-form-note " +
                (formNote.kind === "ok" ? "is-ok" : "is-error")
              }
            >
              {formNote.text}
            </span>
          )}
        </form>
      );
    }
    if (control === "project-create") {
      return (
        <form
          className="settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submitProject();
          }}
        >
          <input
            aria-label="项目名称"
            placeholder="项目名称"
            value={projName}
            disabled={formBusy}
            onChange={(event) => setProjName(event.target.value)}
          />
          <input
            aria-label="项目路径"
            placeholder="路径可留空"
            value={projRoot}
            disabled={formBusy}
            onChange={(event) => setProjRoot(event.target.value)}
          />
          <button type="submit" disabled={formBusy}>
            创建
          </button>
          {formNote && (
            <span
              className={
                "settings-form-note " +
                (formNote.kind === "ok" ? "is-ok" : "is-error")
              }
            >
              {formNote.text}
            </span>
          )}
        </form>
      );
    }
    if (control === "model-config") {
      const configured = Boolean(desktopModel?.hasKey);
      const note =
        formNote && !encryptionUnavailable ? (
          <span
            className={
              "settings-form-note " +
              (formNote.kind === "ok" ? "is-ok" : "is-error")
            }
          >
            {formNote.text}
          </span>
        ) : null;
      const progressText = formBusy
        ? busyAction === "test"
          ? "正在连接…"
          : busyAction === "clear"
            ? "正在清除密钥…"
            : "正在保存…"
        : null;
      const noteSlot = (show: boolean, showProgress = false) => (
        <div className="model-setup-note-slot">
          {showProgress && progressText ? (
            <span className="model-setup-progress">{progressText}</span>
          ) : show ? (
            note
          ) : null}
        </div>
      );
      return (
        <div className="model-setup">
          <div className="model-setup-status">
            <span
              className={
                "model-setup-badge" + (configured ? " is-ready" : "")
              }
            >
              {configured ? "已配置 API Key" : "未配置 API Key"}
            </span>
            <span className="model-setup-hint">
              填完 Key 才会调用你的模型；留空则继续用演示内核。
            </span>
          </div>

          <section className="settings-group">
            <header className="settings-group-head">
              <div>
                <h2>连接信息</h2>
              </div>
            </header>
            <div className="model-setup-fields">
              <div className="model-setup-field">
                <span>Base URL</span>
                <input
                  aria-label="Base URL"
                  placeholder="https://api.openai.com/v1"
                  value={modelBase}
                  onChange={(event) => setModelBase(event.target.value)}
                />
                <span className="model-setup-hint">
                  OpenAI 兼容端点，填到 /v1 为止
                </span>
              </div>
              <div className="model-setup-field">
                <span>模型</span>
                <input
                  aria-label="模型"
                  placeholder="gpt-4.1-mini"
                  value={modelName}
                  onChange={(event) => setModelName(event.target.value)}
                />
                <span className="model-setup-hint">
                  填模型 id；留空由端点决定默认模型
                </span>
              </div>
            </div>
          </section>

          <section className="settings-group">
            <header className="settings-group-head">
              <div>
                <h2>凭据</h2>
              </div>
            </header>
            <div className="model-setup-fields">
              <div className="model-setup-field">
                <span>API Key</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  aria-label="API Key"
                  placeholder={configured ? "留空表示不更换" : "sk-…"}
                  value={modelKey}
                  onChange={(event) => setModelKey(event.target.value)}
                />
                <span className="model-setup-hint">
                  只写进本机密钥库，不进日志、不参与云同步
                </span>
              </div>
            </div>
          </section>

          <section className="settings-group">
            <header className="settings-group-head">
              <div>
                <h2 className={priceIncomplete ? "model-setup-price-error" : ""}>
                  单价（可选）
                </h2>
              </div>
            </header>
            <div className="model-setup-prices">
              <input
                aria-label="输入价"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                placeholder="输入价"
                value={modelPriceInput}
                onChange={(event) => onPriceChange("input", event.target.value)}
              />
              <input
                aria-label="输出价"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                placeholder="输出价"
                value={modelPriceOutput}
                onChange={(event) => onPriceChange("output", event.target.value)}
              />
              <input
                aria-label="金额币种符号"
                maxLength={8}
                placeholder="¥"
                value={modelCurrency}
                onChange={(event) => setModelCurrency(event.target.value)}
              />
            </div>
            <span className="model-setup-hint">
              每百万 token，两档都填才显示估算金额
            </span>
            {noteSlot(formNote?.text === priceNote)}
          </section>

          {encryptionUnavailable && (
            <div className="model-setup-crypto-error error-banner" role="alert">
              <Icon name="alert" size={15} />
              <span>
                本机密钥库不可用，Key 无法安全保存。请检查系统钥匙串权限后重试。
              </span>
              <button
                type="button"
                onClick={() => {
                  if (modelRetryRef.current) void saveModel(modelRetryRef.current);
                  else setEncryptionUnavailable(false);
                }}
              >
                重试
              </button>
            </div>
          )}

          <div className="model-setup-actions">
            <button
              type="button"
              className="button primary"
              disabled={formBusy || encryptionUnavailable}
              onClick={submitModel}
            >
              {formBusy && busyAction === "save" ? "保存中…" : "保存并生效"}
            </button>
            <button
              type="button"
              className="button"
              disabled={formBusy}
              onClick={() => void testModel()}
            >
              {formBusy && busyAction === "test" ? "测试中…" : "测试连接"}
            </button>
            <button
              type="button"
              className="button subtle"
              disabled={formBusy}
              onClick={clearModelKey}
            >
              清除密钥，用演示内核
            </button>
          </div>
          {noteSlot(formNote?.text !== priceNote, true)}
        </div>
      );
    }
    return null;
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
                {list.map((category) => {
                  const pending = modelSetupHint && category.id === "model";
                  return (
                    <button
                      key={category.id}
                      type="button"
                      className={pending ? "model-setup-pending" : ""}
                      aria-current={
                        !query && activeCategoryId === category.id ? "page" : undefined
                      }
                      onClick={() => {
                        setActiveCategoryId(category.id);
                        setQuery("");
                      }}
                    >
                      <span>
                        {pending && (
                          <i className="model-setup-dot" aria-hidden="true" />
                        )}
                        {category.title}
                      </span>
                      {category.itemIds.length > 1 && (
                        <em>{category.itemIds.length}</em>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <div className="settings-side-foot">
          <span>版本 {health?.version ?? "—"}</span>
        </div>
      </aside>

      <main className="settings-main">
        {!showUsagePanel && (
          <header className="settings-main-head">
            <div>
              <h1>{query.trim() ? "搜索结果" : activeTitle}</h1>
              {query.trim() && (
                <p>
                  {matched.reduce((sum, entry) => sum + entry.items.length, 0)} 项匹配
                </p>
              )}
            </div>
          </header>
        )}

        <div className="settings-groups">
          {showUsagePanel ? (
            <UsageView demo={Boolean(health?.model.demo)} />
          ) : (
            matched.map(({ category, items: categoryItems }) => {
          /* 非搜索态：usage 整块换成 UsageView；version 整块换成真面板。
             9 个无能力分类保留灰显行 + 说明卡；搜索态一律走普通 item 行。 */
          const isSearching = Boolean(query.trim());
          const isVersion = !isSearching && category.id === "version";
          const placeholderItem =
            !isSearching && PLACEHOLDER_CATEGORY_IDS.includes(category.id as (typeof PLACEHOLDER_CATEGORY_IDS)[number])
              ? categoryItems[0]
              : undefined;
          return (
          <section
            className={
              "settings-group" + (isVersion ? " settings-group-panel" : "")
            }
            key={category.id}
          >
            {isSearching && (
              <header className="settings-group-head">
                <div>
                  <h2>{category.title}</h2>
                </div>
                <span className="settings-group-count">{categoryItems.length}</span>
              </header>
            )}
            {isVersion ? (
              <VersionPanel health={health} />
            ) : (
            <div className="settings-items">
              {categoryItems.map((item) => {
                /* 三种行：action = 真入口；control = 行内主题控件；其余 = 只读展示。
                   is-unavailable 只作用于只读且未接入/未配置的项 —— 有 action 的项
                   （远程控制 / 插件 / 技能 / MCP）保持可点外观，不被误灰显。 */
                const unavailable = item.status === "未接入" || item.status === "未配置";
                const readonlyStatus = !item.action && !item.control && !unavailable;
                const className =
                  "settings-item" +
                  (item.action ? " is-action" : "") +
                  (item.control ? " is-control" : "") +
                  (item.control === "model-config" ? " model-setup-row" : "") +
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
                    {item.control && item.control !== "model-config" ? null : (
                      <em
                        className={
                          item.id === "model" && modelSetupHint
                            ? "model-setup-status-text"
                            : item.ready
                              ? "is-ready"
                              : ""
                        }
                      >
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
              {placeholderItem && (
                <SettingsPlaceholderNote
                  icon={placeholderItem.icon}
                  title={placeholderItem.name}
                  reason={placeholderReason(placeholderItem.desc)}
                  categoryId={category.id}
                />
              )}
            </div>
            )}
          </section>
          );
            })
          )}
        </div>

      {matched.length === 0 && (
        <p className="settings-empty">没有匹配的设置。</p>
      )}
      </main>
    </div>
  );
}
