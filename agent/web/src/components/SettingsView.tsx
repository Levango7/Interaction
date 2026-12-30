import { useEffect, useRef, useState, type JSX } from "react";
import type {
  Health,
  ProjectWithWorkspaces,
  ToolCatalogEntry,
  Workspace,
} from "../lib/types.js";
import { deriveCapabilities } from "../lib/capabilities.js";
import type { AppView } from "../lib/ui-types.js";
import {
  desktopApi,
  type DesktopModelConfig,
  type DesktopModelProfileInput,
  type DesktopModelProfileSummary,
  type UpdateCheckResult,
} from "../lib/desktop.js";
import { exportBackupData } from "../lib/api.js";
import { errorMessage } from "../lib/errorMessage.js";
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
import { BrandMark } from "./BrandMark.js";
import { Icon, type IconName } from "./Icon.js";
import { UsageView } from "./UsageView.js";
import { AuditLogPanel } from "../ui/AuditLogPanel.js";

interface SettingsViewProps {
  health: Health | null;
  /** 内核真实工具清单，用于派生能力状态（不传则按未启用展示）。 */
  tools?: ToolCatalogEntry[];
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
  /** 引导条「去配置模型」带入的初始分类；不传则打开通用。 */
  initialCategoryId?: string;
  /** bootstrap.needsModelSetup 且引导条未关闭：高亮 Agent 分组（模型项置顶）。 */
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
    | "auto-launch"
    | "workspace-select"
    | "workspace-create"
    | "project-create"
    | "model-config"
    | "export-data";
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

/** 设置页的首屏只回答“最常用的那几件事”，其余选项按需展开。 */
const SETTINGS_PAGE_COPY: Record<string, { eyebrow: string; intro: string }> = {
  general: {
    eyebrow: "个人偏好",
    intro: "决定 Prism 的外观、输入方式和基本行为。偏好只保存在这台电脑上。",
  },
  features: {
    eyebrow: "能力与入口",
    intro: "Prism 能调用的功能和常用入口。还没有接入的能力会如实标注，不会伪装成可用。",
  },
  agent: {
    eyebrow: "模型与能力",
    intro: "选择驱动 Prism 的模型，查看它真正可用的记忆、工具和扩展。",
  },
  workspace: {
    eyebrow: "工作区",
    intro: "对话里能看到、读写的目录。更换工作区不会移动或复制原有文件。",
  },
  data: {
    eyebrow: "数据与关于",
    intro: "用量、备份和版本信息。数据默认留在这台电脑上，备份文件不包含密钥。",
  },
};

const SETTINGS_PRIMARY_IDS: Record<string, string[]> = {
  general: ["user", "appearance", "theme", "send-key", "autolaunch"],
  features: ["web-search", "remote", "schedules", "command"],
  agent: ["model", "tools", "plugins", "skills", "mcp"],
  workspace: [
    "workspace-current",
    "workspace-switch",
    "workspace-create",
    "project-create",
  ],
  data: ["usage", "audit-log", "local", "export", "version"],
};

const SETTINGS_ADVANCED_COPY: Record<string, string> = {
  general: "字体、排版、动效与 Agent 模式",
  features: "尚未接入的能力",
  agent: "更多能力与尚未接入项",
  workspace: "高级信息：内核工作区根目录",
  data: "尚未接入的能力",
};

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

/* 未接入项说明卡由 item.status === "未接入" 派生，避免可用项仍挂「尚未接入」文案。 */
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
  const desktop = desktopApi();
  const [checking, setChecking] = useState(false);
  const [update, setUpdate] = useState<UpdateCheckResult | null>(null);

  const checkUpdate = async () => {
    if (!desktop || checking) return;
    setChecking(true);
    try {
      const result = await desktop.checkForUpdates();
      setUpdate(result);
    } catch (error) {
      setUpdate({
        ok: false,
        error: error instanceof Error ? error.message : "检查更新失败",
      });
    } finally {
      setChecking(false);
    }
  };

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
      <div className="usage-head">
        <h2>更新检查</h2>
      </div>
      {desktop ? (
        <>
          <div className="version-update-row">
            <button
              type="button"
              className="button"
              disabled={checking}
              onClick={() => void checkUpdate()}
            >
              {checking ? "检查中…" : "检查更新"}
            </button>
            {update && (
              <span
                className={
                  update.ok && update.updateAvailable ? "is-ready" : ""
                }
                role={update.ok ? "status" : "alert"}
                data-testid="update-result"
              >
                {update.ok
                  ? update.updateAvailable
                    ? "发现新版本 v" +
                      String(update.latestVersion) +
                      "（当前 v" +
                      String(update.currentVersion) +
                      "）"
                    : update.message ?? "当前已是最新版本"
                  : update.error ?? "检查更新失败"}
              </span>
            )}
            {update?.ok && update.updateAvailable && update.url && (
              <button
                type="button"
                className="button subtle"
                onClick={() => void desktop.openExternal(update.url as string)}
              >
                打开下载页
              </button>
            )}
          </div>
          <p className="version-update-note">
            只检查 prism-agent-v* 发布记录；当前版本不自动下载/安装，请从下载页手动安装（未签名构建会在发布页说明）。
          </p>
        </>
      ) : (
        <p className="version-update-note">
          浏览器态不支持检查更新；桌面版可在设置 → 版本更新中检查（仅核对发布记录，不自动安装）。
        </p>
      )}
    </div>
  );
}

function Segmented<T extends string>({
  label,
  options,
  value,
  onSelect,
  disabled = false,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onSelect: (id: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          disabled={disabled}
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
  tools = [],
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
  const [profiles, setProfiles] = useState<DesktopModelProfileSummary[]>([]);
  /* "__new__" = 新建 profile；其他值为正在编辑的 profile id。 */
  const [editingProfileId, setEditingProfileId] = useState<string>("");
  const [profileName, setProfileName] = useState("");
  /* 模型设置表单：Key 输入永远是单次写入值，回填时不回显真实 Key。 */
  const [modelBase, setModelBase] = useState("");
  const [modelName, setModelName] = useState("");
  const [modelKey, setModelKey] = useState("");
  const [modelPriceInput, setModelPriceInput] = useState("");
  const [modelPriceOutput, setModelPriceOutput] = useState("");
  const [modelCurrency, setModelCurrency] = useState("¥");
  const [busyAction, setBusyAction] = useState<
    "save" | "test" | "clear" | "switch" | "delete" | null
  >(null);
  const [encryptionUnavailable, setEncryptionUnavailable] = useState(false);
  const modelRetryRef = useRef<DesktopModelProfileInput | null>(null);
  const modelRetryModeRef = useRef<"active" | "profile">("active");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportNote, setExportNote] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [autoLaunch, setAutoLaunch] = useState<boolean | null>(null);
  const [autoLaunchBusy, setAutoLaunchBusy] = useState(false);
  const [autoLaunchNote, setAutoLaunchNote] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const desktop = desktopApi();
  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    desktop
      .getAutoLaunch()
      .then((result) => {
        if (!cancelled) setAutoLaunch(Boolean(result?.openAtLogin));
      })
      .catch((error) => {
        if (!cancelled) {
          setAutoLaunch(false);
          setAutoLaunchNote({
            kind: "error",
            text: "读取开机自启状态失败：" + errorMessage(error),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [desktop]);
  const [theme, setTheme] = useState<ThemePrefs>(() => loadTheme());
  const [agentMode, setAgentMode] = useState<AgentModeId>(() => loadMode());
  const [wsName, setWsName] = useState("");
  const [wsRoot, setWsRoot] = useState("");
  const [wsDefault, setWsDefault] = useState(false);
  const [projName, setProjName] = useState("");
  const [projRoot, setProjRoot] = useState("");
  type FormScope = "workspace" | "project" | "model";
  type FormNote = { kind: "ok" | "error"; text: string };
  /* 5 组合并后工作区、项目、模型表单可能同页：按 scope 独立保存提示与 busy，互不覆盖。 */
  const [formNotes, setFormNotes] = useState<
    Record<FormScope, FormNote | null>
  >({ workspace: null, project: null, model: null });
  const [formBusy, setFormBusy] = useState<FormScope | null>(null);
  const setFormNoteFor = (scope: FormScope, note: FormNote | null) => {
    setFormNotes((current) => ({ ...current, [scope]: note }));
  };

  const capabilities = deriveCapabilities(health, tools);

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

  const toggleAutoLaunch = async (next: boolean) => {
    if (!desktop || autoLaunchBusy || autoLaunch === next) return;
    setAutoLaunchBusy(true);
    setAutoLaunchNote(null);
    try {
      const result = await desktop.setAutoLaunch(next);
      const actual = Boolean(result?.openAtLogin);
      setAutoLaunch(actual);
      if (actual !== next) {
        setAutoLaunchNote({
          kind: "error",
          text: "系统未接受该设置，请检查系统启动项后重试。",
        });
        return;
      }
      setAutoLaunchNote({
        kind: "ok",
        text: actual
          ? "已开启：登录系统后自动在托盘隐藏启动。"
          : "已关闭开机自启。",
      });
    } catch (error) {
      setAutoLaunchNote({
        kind: "error",
        text: "设置失败：" + errorMessage(error),
      });
    } finally {
      setAutoLaunchBusy(false);
    }
  };

  const submitWorkspace = async () => {
    if (!onCreateWorkspace) {
      setFormNoteFor("workspace", { kind: "error", text: "需要连接内核后才能创建工作区" });
      return;
    }
    const name = wsName.trim();
    const root = wsRoot.trim();
    if (!name || !root) {
      setFormNoteFor("workspace", { kind: "error", text: "名称与路径都要填写" });
      return;
    }
    setFormBusy("workspace");
    try {
      const created = await onCreateWorkspace(name, root, wsDefault);
      if (created) {
        setWsName("");
        setWsRoot("");
        setWsDefault(false);
        setFormNoteFor("workspace", { kind: "ok", text: "已创建工作区：" + created.name });
      } else {
        setFormNoteFor("workspace", { kind: "error", text: "创建失败：检查路径是否在内核允许的范围内" });
      }
    } finally {
      setFormBusy(null);
    }
  };

  const submitProject = async () => {
    if (!onCreateProject) {
      setFormNoteFor("project", { kind: "error", text: "需要连接内核后才能创建项目" });
      return;
    }
    const name = projName.trim();
    if (!name) {
      setFormNoteFor("project", { kind: "error", text: "项目名称不能为空" });
      return;
    }
    setFormBusy("project");
    try {
      const created = await onCreateProject(name, projRoot.trim() || undefined);
      if (created) {
        setProjName("");
        setProjRoot("");
        setFormNoteFor("project", { kind: "ok", text: "已创建项目：" + created.name });
      } else {
        setFormNoteFor("project", { kind: "error", text: "创建失败：检查路径是否在内核允许的范围内" });
      }
    } finally {
      setFormBusy(null);
    }
  };

  /* 主题改动立刻落到 <html>；单独挂载设置页（不经 main.tsx）时也保持一致。 */
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const fillProfileForm = (
    profile: DesktopModelProfileSummary | null,
    fallback?: DesktopModelConfig | null,
  ) => {
    setProfileName(profile?.name ?? fallback?.profileName ?? "");
    setModelBase(profile?.base ?? fallback?.base ?? "");
    setModelName(profile?.model ?? fallback?.model ?? "");
    const priceInput = profile ? profile.priceInput : fallback?.priceInput ?? null;
    const priceOutput = profile ? profile.priceOutput : fallback?.priceOutput ?? null;
    setModelPriceInput(priceInput == null ? "" : String(priceInput));
    setModelPriceOutput(priceOutput == null ? "" : String(priceOutput));
    setModelCurrency(profile?.currency ?? fallback?.currency ?? "¥");
    setModelKey("");
  };

  const applyLoadedConfig = (config: DesktopModelConfig) => {
    const list: DesktopModelProfileSummary[] = config.profiles?.length
      ? config.profiles
      : [
          {
            id: config.profileId ?? "default",
            name: config.profileName ?? "默认模型",
            base: config.base ?? "",
            model: config.model ?? "",
            temperature: config.temperature ?? 0.2,
            hasKey: Boolean(config.hasKey),
            active: true,
            priceInput: config.priceInput == null ? null : Number(config.priceInput),
            priceOutput:
              config.priceOutput == null ? null : Number(config.priceOutput),
            currency: config.currency ?? "¥",
          },
        ];
    const activeId =
      config.activeId ??
      list.find((profile) => profile.active)?.id ??
      list[0]?.id ??
      "";
    setDesktopModel({ ...config, profiles: list, activeId });
    setProfiles(list);
    const target =
      list.find((profile) => profile.id === activeId) ?? list[0] ?? null;
    setEditingProfileId(target?.id ?? "");
    fillProfileForm(target, config);
  };

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void desktop.getModelConfig().then((config) => {
      if (cancelled) return;
      applyLoadedConfig(config);
    });
    return () => {
      cancelled = true;
    };
    // fillProfileForm/applyLoadedConfig 都是纯 setter 包装，跟随 desktop 生命周期即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop]);

  const setBusy = (
    action: "save" | "test" | "clear" | "switch" | "delete" | null,
  ) => {
    setBusyAction(action);
    setFormBusy(action !== null ? "model" : null);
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
    if (incomplete) setFormNoteFor("model", { kind: "error", text: priceNote });
    else if (formNotes.model?.text === priceNote) {
      setFormNoteFor("model", null);
    }
  };

  const editingProfile =
    profiles.find((profile) => profile.id === editingProfileId) ?? null;
  const editingIsNew = editingProfileId === "__new__";

  const selectProfile = (id: string) => {
    setFormNoteFor("model", null);
    setEncryptionUnavailable(false);
    if (id === "__new__") {
      setEditingProfileId("__new__");
      setProfileName("模型 " + String(profiles.length + 1));
      setModelBase("");
      setModelName("");
      setModelPriceInput("");
      setModelPriceOutput("");
      setModelCurrency("¥");
      setModelKey("");
      return;
    }
    const target = profiles.find((profile) => profile.id === id);
    if (!target) return;
    setEditingProfileId(id);
    fillProfileForm(target);
  };

  const reportSaveFailure = (result: {
    code?: string;
    message?: string;
  }): void => {
    if (result.code === "encryption_unavailable") {
      setEncryptionUnavailable(true);
    } else {
      /* 只有密钥库不可用才需要保留重试；其他失败不把明文 Key 留在 ref 里。 */
      modelRetryRef.current = null;
    }
    setFormNoteFor("model", {
      kind: "error",
      text: result.message || "保存失败，请重试",
    });
  };

  const saveModel = async (
    cfg: DesktopModelProfileInput,
    mode: "active" | "profile" = "profile",
  ) => {
    if (!desktop) return;
    modelRetryRef.current = cfg;
    modelRetryModeRef.current = mode;
    setEncryptionUnavailable(false);
    setFormNoteFor("model", null);
    setBusy("save");
    try {
      if (mode === "active") {
        /* 兼容既有 IPC：保存当前生效 profile（只走 setModelConfig 的桩也适用）。 */
        const result = await desktop.setModelConfig(cfg);
        if (!result.ok) {
          reportSaveFailure(result);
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
          ...(current?.activeId ? { activeId: current.activeId } : {}),
          ...(current?.profiles ? { profiles: current.profiles } : {}),
        }));
        setProfiles((current) =>
          current.map((profile) =>
            profile.active
              ? {
                  ...profile,
                  ...(cfg.name ? { name: cfg.name } : {}),
                  base: cfg.base ?? profile.base,
                  model: cfg.model ?? profile.model,
                  hasKey: result.hasKey ?? profile.hasKey,
                  priceInput:
                    cfg.priceInput == null || cfg.priceInput === ""
                      ? null
                      : Number(cfg.priceInput),
                  priceOutput:
                    cfg.priceOutput == null || cfg.priceOutput === ""
                      ? null
                      : Number(cfg.priceOutput),
                  currency: cfg.currency ?? profile.currency,
                }
              : profile,
          ),
        );
        setModelKey("");
        modelRetryRef.current = null;
        setFormNoteFor("model", {
          kind: "ok",
          text: "已保存并生效；内核在后台重启。",
        });
        return;
      }
      const result = await desktop.setModelProfile(cfg);
      if (!result.ok) {
        reportSaveFailure(result);
        return;
      }
      const saved = result.profile;
      if (saved?.profiles) setProfiles(saved.profiles);
      setModelKey("");
      modelRetryRef.current = null;
      if (result.restarted) {
        setFormNoteFor("model", {
          kind: "ok",
          text: "已保存并生效；内核在后台重启。",
        });
        return;
      }
      const savedId = saved?.savedProfileId ?? cfg.id ?? editingProfileId;
      if (saved) {
        setDesktopModel((current) => ({
          ...(current ?? saved),
          activeId: saved.activeId ?? current?.activeId,
          profiles: saved.profiles ?? current?.profiles,
          hasKey: saved.hasKey,
        }));
      }
      if (savedId && savedId !== "__new__") {
        setEditingProfileId(savedId);
        const summary = saved?.profiles?.find((profile) => profile.id === savedId);
        if (summary) fillProfileForm(summary);
      }
      const savedName =
        saved?.profiles?.find((profile) => profile.id === savedId)?.name ??
        cfg.name ??
        profileName;
      setFormNoteFor("model", {
        kind: "ok",
        text: "已保存模型配置「" + savedName + "」。",
      });
    } catch (error) {
      modelRetryRef.current = null;
      setFormNoteFor("model", {
        kind: "error",
        text: error instanceof Error ? error.message : "保存失败，请重试",
      });
    } finally {
      setBusy(null);
    }
  };

  const submitModel = () => {
    if (!desktop || formBusy === "model" || encryptionUnavailable) return;
    if (priceIncomplete) {
      setFormNoteFor("model", { kind: "error", text: priceNote });
      return;
    }
    const key = modelKey.trim();
    const name = profileName.trim();
    const activeMode = !editingIsNew && editingProfile?.active === true;
    const includeName =
      editingIsNew || (Boolean(name) && name !== editingProfile?.name);
    void saveModel(
      {
        ...(activeMode || editingIsNew ? {} : { id: editingProfileId }),
        ...(includeName && name ? { name } : {}),
        base: modelBase.trim(),
        model: modelName.trim(),
        ...(key ? { key } : {}),
        priceInput: modelPriceInput.trim(),
        priceOutput: modelPriceOutput.trim(),
        currency: modelCurrency.trim() || "¥",
      },
      activeMode ? "active" : "profile",
    );
  };

  const activateEditingProfile = async () => {
    if (!desktop || !editingProfile || editingProfile.active || formBusy === "model") {
      return;
    }
    setEncryptionUnavailable(false);
    setFormNoteFor("model", null);
    setBusy("switch");
    try {
      const result = await desktop.setActiveModelProfile(editingProfile.id);
      if (!result.ok) {
        setFormNoteFor("model", {
          kind: "error",
          text: result.message || "切换失败，请重试",
        });
        return;
      }
      if (result.profile?.profiles) setProfiles(result.profile.profiles);
      setFormNoteFor("model", {
        kind: "ok",
        text: "已切换当前模型配置；内核在后台重启。",
      });
    } catch (error) {
      setFormNoteFor("model", {
        kind: "error",
        text: error instanceof Error ? error.message : "切换失败，请重试",
      });
    } finally {
      setBusy(null);
    }
  };

  const deleteEditingProfile = async () => {
    if (
      !desktop ||
      !editingProfile ||
      profiles.length <= 1 ||
      formBusy === "model"
    ) {
      return;
    }
    if (
      !window.confirm(
        "删除模型配置「" +
          editingProfile.name +
          "」？对应密钥也会删除，不可恢复。",
      )
    ) {
      return;
    }
    const wasActive = editingProfile.active;
    setEncryptionUnavailable(false);
    setFormNoteFor("model", null);
    setBusy("delete");
    try {
      const result = await desktop.deleteModelProfile(editingProfile.id);
      if (!result.ok) {
        setFormNoteFor("model", {
          kind: "error",
          text: result.message || "删除失败，请重试",
        });
        return;
      }
      const saved = result.profile;
      if (saved?.profiles) setProfiles(saved.profiles);
      if (saved) {
        setDesktopModel((current) => ({
          ...(current ?? saved),
          activeId: saved.activeId ?? current?.activeId,
          profiles: saved.profiles ?? current?.profiles,
          hasKey: saved.hasKey,
        }));
      }
      const next =
        saved?.profiles?.find((profile) => profile.active) ??
        saved?.profiles?.[0] ??
        null;
      if (next) {
        setEditingProfileId(next.id);
        fillProfileForm(next);
      }
      if (wasActive) {
        setFormNoteFor("model", {
          kind: "ok",
          text: "已删除模型配置；内核在后台重启。",
        });
        return;
      }
      setFormNoteFor("model", {
        kind: "ok",
        text: "已删除模型配置「" + editingProfile.name + "」。",
      });
    } catch (error) {
      setFormNoteFor("model", {
        kind: "error",
        text: error instanceof Error ? error.message : "删除失败，请重试",
      });
    } finally {
      setBusy(null);
    }
  };

  const testModel = async () => {
    if (!desktop || formBusy === "model") return;
    setFormNoteFor("model", null);
    setBusy("test");
    try {
      const result = await desktop.testModelConnection({
        ...(editingProfile && !editingIsNew
          ? { profileId: editingProfileId }
          : {}),
        base: modelBase.trim(),
        model: modelName.trim(),
        key: modelKey.trim() || undefined,
      });
      setFormNoteFor("model", {
        kind: result.ok ? "ok" : "error",
        text: result.message || (result.ok ? "连接成功" : "连接失败"),
      });
    } catch (error) {
      setFormNoteFor("model", {
        kind: "error",
        text: error instanceof Error ? error.message : "连接失败",
      });
    } finally {
      setBusy(null);
    }
  };

  const clearModelKey = () => {
    if (!desktop || formBusy === "model" || encryptionUnavailable) return;
    if (editingIsNew || !editingProfile) {
      setModelKey("");
      return;
    }
    const activeTarget = editingProfile.active === true;
    setBusy("clear");
    setFormNoteFor("model", null);
    const request = activeTarget
      ? desktop.setModelConfig({ key: null })
      : desktop.setModelProfile({ id: editingProfile.id, key: null });
    void request
      .then((result) => {
        if (!result.ok) {
          if (result.code === "encryption_unavailable") {
            setEncryptionUnavailable(true);
          }
          setFormNoteFor("model", {
            kind: "error",
            text: result.message || "清除失败，请重试",
          });
          return;
        }
        setProfiles((current) =>
          current.map((profile) =>
            profile.id === editingProfile.id
              ? { ...profile, hasKey: false }
              : profile,
          ),
        );
        if (activeTarget) {
          setDesktopModel((current) => ({
            ...(current ?? {
              base: "",
              model: "",
              temperature: 0,
              priceInput: null,
              priceOutput: null,
              currency: "¥",
              hasKey: false,
            }),
            hasKey: false,
          }));
          setFormNoteFor("model", {
            kind: "ok",
            text: "已清除密钥，正在使用演示内核；内核在后台重启。",
          });
        } else {
          setFormNoteFor("model", {
            kind: "ok",
            text: "已清除该模型配置的密钥。",
          });
        }
        setModelKey("");
      })
      .catch((error: unknown) => {
        setFormNoteFor("model", {
          kind: "error",
          text: error instanceof Error ? error.message : "清除失败，请重试",
        });
      })
      .finally(() => setBusy(null));
  };

  const downloadExport = async () => {
    if (exportBusy) return;
    setExportBusy(true);
    setExportNote(null);
    try {
      const snapshot = await exportBackupData();
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download =
        "prism-backup-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      const sessions = Array.isArray(snapshot.sessions)
        ? snapshot.sessions.length
        : 0;
      const messages = Array.isArray(snapshot.messages)
        ? snapshot.messages.length
        : 0;
      setExportNote({
        kind: "ok",
        text:
          "已导出备份：会话 " +
          String(sessions) +
          " 个、消息 " +
          String(messages) +
          " 条（不含密钥与凭据）。",
      });
    } catch (cause) {
      setExportNote({ kind: "error", text: errorMessage(cause) });
    } finally {
      setExportBusy(false);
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
          id: "autolaunch",
          name: "开机自启",
          desc: !desktop
            ? "仅桌面版可设置"
            : autoLaunchNote
              ? autoLaunchNote.text
              : autoLaunch === true
                ? "已开启：登录系统后自动在托盘隐藏启动"
                : "登录系统后自动在托盘隐藏启动",
          icon: "zap",
          ...(desktop
            ? { control: "auto-launch" as const }
            : { status: "仅桌面版" }),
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
        {
          id: "web-search",
          name: "联网检索",
          desc: capabilities.webSearch
            ? "web_search / web_fetch（在对话中调用，非页面操作）"
            : "联网检索工具未启用",
          icon: "search",
          status: capabilities.webSearch ? "可用" : "未接入",
        },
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
          desc: "登记计划任务；由内核 schedule runner 按 cron 触发",
          icon: "clock",
          status: "可登记",
          action: () => onOpenView("scheduled"),
        },
        {
          id: "command",
          name: "终端",
          desc: capabilities.shell
            ? "本机 shell 已启用；命令经 shell_run 逐次审批执行"
            : "命令执行未启用；输入转发当前会话",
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
        {
          id: "model",
          name: "大模型",
          desc: desktop
            ? "桌面端可配置模型与密钥"
            : "浏览器态只读；由内核启动配置决定",
          icon: "zap",
          status:
            modelSetupHint && desktop && !desktopModel?.hasKey
              ? "待配置"
              : desktopModel?.model || health?.model.name || "未配置",
          ready: Boolean(desktop),
          control: desktop ? "model-config" : undefined,
        },
        { id: "subagent", name: "Subagent", desc: "多代理编排与并行执行", icon: "layers", status: capabilities.subagent ? "可用" : "未接入" },
        { id: "worktree", name: "Worktree", desc: "隔离工作树与并行修改", icon: "file", status: capabilities.worktree ? "可用" : "未接入" },
        { id: "memory", name: "记忆", desc: "跨会话长期记忆", icon: "search", status: capabilities.memory ? "可用" : "未接入" },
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
        { id: "hooks", name: "钩子", desc: "生命周期事件与拦截器", icon: "alert", status: capabilities.hooks ? "可用" : "未接入" },
        { id: "vector", name: "向量搜索", desc: "语义检索与索引（当前为字面/二元组检索兜底）", icon: "search", status: "未接入" },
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
        {
          id: "audit-log",
          name: "安全审计",
          desc: "查看导出备份、删除、工作区外路径与审批策略覆盖等本机操作记录",
          icon: "shield",
          status: "在本页查看",
          action: () => {
            setActiveCategoryId("audit");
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
          id: "export",
          name: "备份导出",
          desc: "导出会话、消息、任务、记忆与笔记为 JSON（不含密钥与凭据）",
          icon: "copy",
          status: "可导出",
          control: "export-data",
        },
        {
          id: "version",
          name: "版本更新",
          desc: "内核与界面版本",
          icon: "refresh",
          status: health ? "v" + health.version : "未连接",
          action: () => {
            setActiveCategoryId("version");
            setQuery("");
          },
        },
      ],
    },
  ];

  /* 设置项按 groups 的 5 个分组合并为 5 个分类页（审查决策 4）：
     原来 26 页里 24 页只有单条，用户要点击 26 次才能看完 39 项；合并后单页承载整组，
     那 12 个「整页只有一条占位/只读信息」的空页自然消失。catalog 由 groups 生成，
     与 groups 单一真相源 —— 新增 item 只需进 groups，不再两头维护 itemIds。
     usage / version 是面板态虚拟 id（不在导航里，由 data 分组内的 item action 进入）。 */
  const PANEL_SECTION = "数据与统计" as const;
  const catalog: SettingsCategory[] = groups.map((group) => ({
    id: group.id,
    section:
      group.id === "agent"
        ? "Agent 能力"
        : group.id === "data"
          ? PANEL_SECTION
          : "基础设置",
    title: group.title,
    itemIds: group.items.map((item) => item.id),
  }));
  const sections: SettingsCategory["section"][] = [
    "基础设置",
    "Agent 能力",
    "数据与统计",
  ];
  const itemIndex = new Map<string, SettingsItem>(
    groups.flatMap((group) =>
      group.items.map((item) => [item.id, item] as const),
    ),
  );
  /* 深链兼容：模型引导仍传 item id "model"（不是分组 id），把它解析到所属分组；
     usage / version 是面板态虚拟 id，不落到分组。 */
  const categoryFor = (id: string): SettingsCategory | undefined => {
    const direct = catalog.find((item) => item.id === id);
    if (direct) return direct;
    if (id === "usage" || id === "version" || id === "audit") return undefined;
    const owner = groups.find((group) =>
      group.items.some((item) => item.id === id),
    );
    return owner ? catalog.find((item) => item.id === owner.id) : undefined;
  };
  const activeCategory = categoryFor(activeCategoryId) ?? catalog[0]!;
  /* 用量 / 版本不是主导航视图：由分组内的 item action 进入面板态。 */
  const showUsagePanel = !query.trim() && activeCategoryId === "usage";
  const showVersionPanel = !query.trim() && activeCategoryId === "version";
  const showAuditPanel = !query.trim() && activeCategoryId === "audit";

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
    if (control === "auto-launch") {
      if (autoLaunch === null) {
        return <span className="model-setup-progress">读取中…</span>;
      }
      return (
        <Segmented
          label="开机自启"
          options={[
            { id: "off", label: "关闭" },
            { id: "on", label: "开启" },
          ]}
          value={autoLaunch ? "on" : "off"}
          disabled={autoLaunchBusy}
          onSelect={(id) => void toggleAutoLaunch(id === "on")}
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
      const note = formNotes.workspace;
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
            disabled={formBusy === "workspace"}
            onChange={(event) => setWsName(event.target.value)}
          />
          <input
            aria-label="工作区路径"
            placeholder={"F:\\work\\project"}
            value={wsRoot}
            disabled={formBusy === "workspace"}
            onChange={(event) => setWsRoot(event.target.value)}
          />
          <label className="settings-form-check">
            <input
              type="checkbox"
              checked={wsDefault}
              disabled={formBusy === "workspace"}
              onChange={(event) => setWsDefault(event.target.checked)}
            />
            设为默认
          </label>
          <button type="submit" disabled={formBusy === "workspace"}>
            新建
          </button>
          {note && (
            <span
              className={
                "settings-form-note " +
                (note.kind === "ok" ? "is-ok" : "is-error")
              }
            >
              {note.text}
            </span>
          )}
        </form>
      );
    }
    if (control === "project-create") {
      const note = formNotes.project;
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
            disabled={formBusy === "project"}
            onChange={(event) => setProjName(event.target.value)}
          />
          <input
            aria-label="项目路径"
            placeholder="路径可留空"
            value={projRoot}
            disabled={formBusy === "project"}
            onChange={(event) => setProjRoot(event.target.value)}
          />
          <button type="submit" disabled={formBusy === "project"}>
            创建
          </button>
          {note && (
            <span
              className={
                "settings-form-note " +
                (note.kind === "ok" ? "is-ok" : "is-error")
              }
            >
              {note.text}
            </span>
          )}
        </form>
      );
    }
    if (control === "export-data") {
      return (
        <div className="settings-export-control">
          <button
            type="button"
            className="button"
            disabled={exportBusy}
            onClick={() => void downloadExport()}
          >
            {exportBusy ? "导出中…" : "导出备份"}
          </button>
          {exportNote && (
            <span
              className={
                "settings-form-note " +
                (exportNote.kind === "ok" ? "is-ok" : "is-error")
              }
              role={exportNote.kind === "error" ? "alert" : "status"}
            >
              {exportNote.text}
            </span>
          )}
        </div>
      );
    }
    if (control === "model-config") {
      const configured = editingIsNew
        ? false
        : editingProfile
          ? editingProfile.hasKey
          : Boolean(desktopModel?.hasKey);
      const modelNoteValue = formNotes.model;
      const modelNote =
        modelNoteValue && !encryptionUnavailable ? (
          <span
            className={
              "settings-form-note " +
              (modelNoteValue.kind === "ok" ? "is-ok" : "is-error")
            }
          >
            {modelNoteValue.text}
          </span>
        ) : null;
      const progressText = formBusy === "model"
        ? busyAction === "test"
          ? "正在连接…"
          : busyAction === "clear"
            ? "正在清除密钥…"
            : busyAction === "switch"
              ? "正在切换…"
              : busyAction === "delete"
                ? "正在删除…"
                : "正在保存…"
        : null;
      const noteSlot = (show: boolean, showProgress = false) => (
        <div className="model-setup-note-slot">
          {showProgress && progressText ? (
            <span className="model-setup-progress">{progressText}</span>
          ) : show ? (
            modelNote
          ) : null}
        </div>
      );
      return (
        <div className="model-setup">
          <section className="settings-group">
            <header className="settings-group-head">
              <div>
                <h2>模型配置</h2>
              </div>
            </header>
            <div className="model-profile-row">
              <select
                className="model-profile-select"
                aria-label="模型配置"
                value={editingProfileId}
                disabled={formBusy === "model"}
                onChange={(event) => selectProfile(event.target.value)}
              >
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name}
                    {profile.active ? "（当前）" : ""}
                  </option>
                ))}
                <option value="__new__">＋ 新建模型配置</option>
              </select>
              {editingProfile && !editingProfile.active && (
                <button
                  type="button"
                  className="button"
                  disabled={formBusy === "model"}
                  onClick={() => void activateEditingProfile()}
                >
                  {formBusy === "model" && busyAction === "switch"
                    ? "切换中…"
                    : "设为当前"}
                </button>
              )}
              {editingProfile && profiles.length > 1 && (
                <button
                  type="button"
                  className="button subtle"
                  disabled={formBusy === "model"}
                  onClick={() => void deleteEditingProfile()}
                >
                  {formBusy === "model" && busyAction === "delete"
                    ? "删除中…"
                    : "删除配置"}
                </button>
              )}
            </div>
            <div className="model-setup-field">
              <span>配置名称</span>
              <input
                aria-label="配置名称"
                placeholder="例如：DeepSeek 主力"
                value={profileName}
                onChange={(event) => setProfileName(event.target.value)}
              />
              <span className="model-setup-hint">
                每个配置独立保存 Base URL、模型与密钥；切换后内核自动重启。
              </span>
            </div>
          </section>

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
            {noteSlot(
              formNotes.model?.text === priceNote,
            )}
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
                  if (modelRetryRef.current) {
                    void saveModel(
                      modelRetryRef.current,
                      modelRetryModeRef.current,
                    );
                  } else setEncryptionUnavailable(false);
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
              disabled={formBusy === "model" || encryptionUnavailable}
              onClick={submitModel}
            >
              {formBusy === "model" && busyAction === "save"
                ? "保存中…"
                : editingIsNew || (editingProfile && !editingProfile.active)
                  ? "保存配置"
                  : "保存并生效"}
            </button>
            <button
              type="button"
              className="button"
              disabled={formBusy === "model"}
              onClick={() => void testModel()}
            >
              {formBusy === "model" && busyAction === "test" ? "测试中…" : "测试连接"}
            </button>
            <button
              type="button"
              className="button subtle"
              disabled={formBusy === "model"}
              onClick={clearModelKey}
            >
              清除密钥，用演示内核
            </button>
          </div>
          {noteSlot(
            formNotes.model?.text !== priceNote,
            true,
          )}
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
  const activeTitle = showVersionPanel
    ? "版本更新"
    : showAuditPanel
      ? "安全审计"
      : activeCategory.title;

  const renderSettingItem = (item: SettingsItem) => {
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
  };

  const pageCopy = SETTINGS_PAGE_COPY[activeCategory.id];
  const headingEyebrow = showVersionPanel
    ? "应用与更新"
    : pageCopy?.eyebrow ?? "设置";
  const headingIntro = query.trim()
    ? "在全部设置中查找名称或说明。"
    : showVersionPanel
      ? "查看当前版本、更新状态与桌面下载入口。"
      : pageCopy?.intro ?? "";

  return (
    <div className="settings-page pr-settings-v2">
      <a className="skip-link" href="#settings-main">
        跳到主要内容
      </a>
      <aside className="settings-side" aria-label="设置导航">
        <div className="settings-brand-row" aria-label="Prism 设置">
          <BrandMark size={24} />
          <span>Prism</span>
          <em>设置</em>
        </div>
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
                  const pending =
                    modelSetupHint &&
                    !desktopModel?.hasKey &&
                    category.itemIds.includes("model");
                  const current =
                    !query &&
                    !showUsagePanel &&
                    !showVersionPanel &&
                    !showAuditPanel &&
                    activeCategory.id === category.id;
                  return (
                    <button
                      key={category.id}
                      type="button"
                      className={pending ? "model-setup-pending" : ""}
                      aria-current={current ? "page" : undefined}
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
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <div className="settings-side-foot">
          <span>Prism Agent</span>
          <span>版本 {health?.version ?? "—"}</span>
        </div>
      </aside>

      <main className="settings-main" id="settings-main" tabIndex={-1}>
        {showUsagePanel ? (
          <>
            <div className="pr-settings-panel-bar">
              <button
                type="button"
                className="pr-settings-panel-back"
                onClick={() => setActiveCategoryId("data")}
              >
                <Icon name="chevron" className="flip-x" size={13} /> 数据与关于
              </button>
              <span>用量从本功能启用起累计</span>
            </div>
            <div className="settings-groups">
              <UsageView demo={Boolean(health?.model.demo)} />
            </div>
          </>
        ) : showAuditPanel ? (
          <>
            <div className="pr-settings-panel-bar">
              <button
                type="button"
                className="pr-settings-panel-back"
                onClick={() => setActiveCategoryId("data")}
              >
                <Icon name="chevron" className="flip-x" size={13} /> 数据与关于
              </button>
              <span>本机审计事件 · 只读</span>
            </div>
            <div className="settings-groups">
              <AuditLogPanel />
            </div>
          </>
        ) : (
          <>
            <header className="settings-main-head">
              <div>
                <span className="pr-settings-eyebrow">{headingEyebrow}</span>
                <h1>{query.trim() ? "搜索结果" : activeTitle}</h1>
                {query.trim() ? (
                  <p>
                    {matched.reduce((sum, entry) => sum + entry.items.length, 0)} 项匹配
                  </p>
                ) : (
                  headingIntro && <p>{headingIntro}</p>
                )}
              </div>
              {showVersionPanel && (
                <button
                  type="button"
                  className="pr-settings-panel-back"
                  onClick={() => setActiveCategoryId("data")}
                >
                  <Icon name="chevron" className="flip-x" size={13} /> 返回数据与关于
                </button>
              )}
            </header>

            <div className="settings-groups">
              {showVersionPanel ? (
                <VersionPanel health={health} />
              ) : (
                matched.map(({ category, items: categoryItems }) => {
                  const isSearching = Boolean(query.trim());
                  const placeholderItems = isSearching
                    ? []
                    : categoryItems.filter((item) => item.status === "未接入");
                  const primaryIds =
                    SETTINGS_PRIMARY_IDS[category.id] ??
                    categoryItems.map((item) => item.id);
                  const primaryItems = isSearching
                    ? categoryItems
                    : primaryIds
                        .map((id) => categoryItems.find((item) => item.id === id))
                        .filter((item): item is SettingsItem => Boolean(item));
                  const advancedItems = isSearching
                    ? []
                    : categoryItems.filter((item) => !primaryIds.includes(item.id));
                  const advancedLabel =
                    SETTINGS_ADVANCED_COPY[category.id] ?? "更多选项";
                  return (
                    <section
                      className="settings-group"
                      key={category.id}
                      data-category={category.id}
                    >
                      {isSearching && (
                        <header className="settings-group-head">
                          <div>
                            <h2>{category.title}</h2>
                          </div>
                          <span className="settings-group-count">
                            {categoryItems.length}
                          </span>
                        </header>
                      )}
                      <div className="settings-items">
                        {primaryItems.map((item) =>
                          renderSettingItem(item),
                        )}
                        {!isSearching && advancedItems.length > 0 && (
                          <details
                            className="settings-advanced"
                            key={category.id + "-advanced"}
                          >
                            <summary>
                              <span>
                                <Icon name="settings" size={15} />
                                <strong>{advancedLabel}</strong>
                              </span>
                              <em>{advancedItems.length} 项</em>
                              <Icon name="chevron" size={14} />
                            </summary>
                            <div className="settings-advanced-body">
                              {advancedItems.map((item) =>
                                renderSettingItem(item),
                              )}
                              {placeholderItems.map((item) => (
                                <SettingsPlaceholderNote
                                  key={item.id}
                                  icon={item.icon}
                                  title={item.name}
                                  reason={placeholderReason(item.desc)}
                                  categoryId={item.id}
                                />
                              ))}
                            </div>
                          </details>
                        )}
                        {!isSearching &&
                          advancedItems.length === 0 &&
                          placeholderItems.length === 0 &&
                          primaryItems.length === 0 && (
                            <p className="settings-empty">这个分组暂未配置设置项。</p>
                          )}
                      </div>
                    </section>
                  );
                })
              )}
            </div>

            {matched.length === 0 && query.trim() && (
              <p className="settings-empty">没有匹配的设置。</p>
            )}
          </>
        )}
      </main>
    </div>
  );
}
