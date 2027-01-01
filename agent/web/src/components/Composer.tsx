import { useCallback, useEffect, useRef, useState } from "react";
import {
  connectGit,
  disconnectGit,
  getGitStatus,
  listGitRepos,
  type SendOptions,
} from "../lib/api.js";
import { formatCost, formatTokens } from "../lib/format.js";
import { formatAttachmentBlock } from "../lib/attachments.js";
import { AGENT_MODES, loadMode, modePlaceholder, saveMode, type AgentModeId } from "../lib/mode.js";
import { loadTheme } from "../lib/theme.js";
import { desktopApi } from "../lib/desktop.js";
import { PERMISSION_NOTES } from "../lib/types.js";
import type {
  ContentPart,
  GitProviderId,
  GitProviderStatus,
  GitRepo,
  PermissionMode,
  UsageSnapshot,
  Workspace,
} from "../lib/types.js";
import { Dropdown } from "./Dropdown.js";
import { Icon } from "./Icon.js";

interface ModelOption {
  name: string;
  demo: boolean;
}

interface ComposerProps {
  disabled: boolean;
  running: boolean;
  models: ModelOption[];
  defaultModel: string | null;
  providers?: Array<{ id: string; label: string; active: boolean }>;
  workspace: Workspace | null;
  workspaces: Workspace[];
  onSelectWorkspace: (id: string) => void;
  onSend: (content: string, options: SendOptions) => Promise<boolean>;
  onStop: () => void;
  /** 会话持久值：下拉与下次发送的覆盖值，始终由这里决定。 */
  permissionMode: PermissionMode;
  onPermissionModeChange: (mode: PermissionMode) => void;
  /** 本次 run 实际生效值（后端发布）；与持久值不同时只读提示，绝不改写下拉。 */
  effectivePermissionMode?: PermissionMode | null;
  modeDiffers?: boolean;
  onLoadContext: (limit: number) => Promise<UsageSnapshot | null>;
  /** 演示内核（health.model.demo）：无真实模型，禁止发送并给出填 Key 引导。 */
  demo?: boolean;
  /** 桌面首启引导信号（仅桌面态有）；与 demo 一起决定是否强调「去配置」。 */
  needsModelSetup?: boolean;
  onOpenModelSetup?: () => void;
}

interface Attachment {
  name: string;
  size: number;
  text: string;
}

interface ImageAttachment {
  id: string;
  name: string;
  size: number;
  dataUrl: string;
}

const MAX_FILE_BYTES = 40_000;
const MAX_TOTAL_BYTES = 100_000;
/* 与内核 normalizeParts 的硬顶保持一致：单图 5MB、单消息最多 8 张。 */
const MAX_IMAGE_FILE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_COUNT = 8;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const CONTEXT_OPTIONS = [20, 40, 80] as const;
const EFFORT_OPTIONS = [
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
] as const;

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

export function Composer({
  disabled,
  running,
  models,
  defaultModel,
  providers = [],
  workspace,
  workspaces,
  onSelectWorkspace,
  onSend,
  onStop,
  permissionMode,
  onPermissionModeChange,
  effectivePermissionMode = null,
  modeDiffers = false,
  onLoadContext,
  demo = false,
  needsModelSetup = false,
  onOpenModelSetup,
}: ComposerProps) {
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const [model, setModel] = useState(defaultModel ?? models[0]?.name ?? "");
  const [agentMode, setAgentMode] = useState<AgentModeId>(() => loadMode());
  const [effort, setEffort] = useState<"low" | "medium" | "high">("medium");
  const [contextLimit, setContextLimit] = useState<number>(80);
  const [contextOpen, setContextOpen] = useState(false);
  const [contextStats, setContextStats] = useState<UsageSnapshot | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  /* 运行位置：本地 = 工作区目录；云端 = 代码托管仓库（连接 + 浏览）。 */
  const [scope, setScope] = useState<"local" | "cloud">("local");
  const [provider, setProvider] = useState("github");
  const [gitProviders, setGitProviders] = useState<GitProviderStatus[]>([]);
  const [repos, setRepos] = useState<GitRepo[]>([]);
  const [selectedRepo, setSelectedRepo] = useState("");
  const [connectOpen, setConnectOpen] = useState(false);
  const [gitToken, setGitToken] = useState("");
  const [gitBusy, setGitBusy] = useState(false);
  const [gitError, setGitError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const contextRef = useRef<HTMLDivElement | null>(null);
  const modelRef = useRef<HTMLDivElement | null>(null);
  /* 上下文统计请求的快照序号：切 20/40/80 或重开面板时，旧响应不能覆盖新值。 */
  const contextRequestSeq = useRef(0);

  const effortLabel = EFFORT_OPTIONS.find((option) => option.value === effort)?.label ?? effort;
  const contextSummary = contextStats
    ? "≈" + formatTokens(contextStats.estimatedContextTokens)
    : contextLimit + " 条";
  const modelSummary = (model || "未配置") + " · " + effortLabel;
  const filteredModels = models.filter((option) =>
    option.name.toLowerCase().includes(modelQuery.trim().toLowerCase()),
  );

  const refreshContext = useCallback(
    async (limit: number) => {
      const requestSeq = ++contextRequestSeq.current;
      setContextLoading(true);
      try {
        const next = await onLoadContext(limit);
        if (requestSeq === contextRequestSeq.current) setContextStats(next);
      } finally {
        if (requestSeq === contextRequestSeq.current) setContextLoading(false);
      }
    },
    [onLoadContext],
  );

  /* 挂载与切换装配条数时刷新一次，输入区直接显示估算值（不再只写「80 条」）。 */
  useEffect(() => {
    void refreshContext(contextLimit);
  }, [contextLimit, refreshContext]);

  /* 聊了多轮之后打开面板时再读一次：挂载/切换装配条数的旧值可能已经过期。 */
  useEffect(() => {
    if (!contextOpen) return;
    void refreshContext(contextLimit);
  }, [contextOpen, contextLimit, refreshContext]);

  /* 模型面板：点外部 / Esc 关闭。 */
  useEffect(() => {
    if (!modelOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (modelRef.current && !modelRef.current.contains(event.target as Node)) {
        setModelOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModelOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [modelOpen]);

  /* 面板打开时只挂关闭手势，数据由上面的 effect 负责，避免重复请求。 */
  useEffect(() => {
    if (!contextOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (contextRef.current && !contextRef.current.contains(event.target as Node)) {
        setContextOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [contextOpen]);

  useEffect(() => {
    if (!model && (defaultModel || models[0])) {
      setModel(defaultModel ?? models[0]?.name ?? "");
    }
  }, [defaultModel, models, model]);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = Math.min(element.scrollHeight, 220) + "px";
  }, [value]);

  const addFiles = async (files: FileList | File[] | null) => {
    if (!files) return;
    setAttachError(null);
    const next: Attachment[] = [];
    const nextImages: ImageAttachment[] = [];
    let total = attachments.reduce((sum, item) => sum + item.size, 0);
    let imageCount = images.length;
    for (const file of Array.from(files)) {
      if (file.type.startsWith("image/")) {
        if (!IMAGE_TYPES.includes(file.type)) {
          setAttachError(file.name + " 仅支持 PNG/JPEG/GIF/WebP 图片");
          continue;
        }
        if (file.size > MAX_IMAGE_FILE_BYTES) {
          setAttachError(file.name + " 超过 5 MB，已跳过");
          continue;
        }
        if (imageCount >= MAX_IMAGE_COUNT) {
          setAttachError("最多附加 " + String(MAX_IMAGE_COUNT) + " 张图片");
          break;
        }
        try {
          nextImages.push({
            id:
              "image-" +
              String(Date.now()) +
              "-" +
              String(imageCount) +
              "-" +
              Math.random().toString(36).slice(2, 8),
            name: file.name || "image.png",
            size: file.size,
            dataUrl: await readBlobAsDataUrl(file),
          });
          imageCount += 1;
        } catch {
          setAttachError(file.name + " 读取失败");
        }
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        setAttachError(file.name + " 超过 40 KB，已跳过");
        continue;
      }
      if (total + file.size > MAX_TOTAL_BYTES) {
        setAttachError("文本附件总大小超过 100 KB，后面的文件已跳过");
        break;
      }
      try {
        next.push({ name: file.name, size: file.size, text: await file.text() });
        total += file.size;
      } catch {
        setAttachError(file.name + " 读取失败");
      }
    }
    if (next.length) setAttachments((current) => [...current, ...next]);
    if (nextImages.length) setImages((current) => [...current, ...nextImages]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const providerLabel =
    gitProviders.find((item) => item.provider === provider)?.label ??
    (provider === "gitlab" ? "GitLab" : provider === "gitee" ? "Gitee" : "GitHub");
  const activeGit = gitProviders.find((item) => item.provider === provider);

  const refreshGitStatus = useCallback(async () => {
    try {
      const result = await getGitStatus();
      setGitProviders(result.providers);
    } catch {
      /* 内核未连通时保持未连接状态，等下一次进入云端再试 */
    }
  }, []);

  useEffect(() => {
    if (scope === "cloud") void refreshGitStatus();
  }, [scope, refreshGitStatus]);

  useEffect(() => {
    if (scope !== "cloud" || !activeGit?.connected) {
      setRepos([]);
      return;
    }
    let cancelled = false;
    setGitError(null);
    void listGitRepos(provider as GitProviderId)
      .then((result) => {
        if (!cancelled) setRepos(result.repos);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setGitError(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [scope, provider, activeGit?.connected]);

  const submitGitToken = async () => {
    const token = gitToken.trim();
    if (!token || gitBusy) return;
    setGitBusy(true);
    setGitError(null);
    try {
      await connectGit(provider as GitProviderId, token);
      const desktop = desktopApi();
      if (desktop) {
        const saved = await desktop.saveGitToken(provider, token);
        if (!saved.ok) {
          setGitError(
            "已连接，但无法安全保存令牌：" + (saved.message ?? "系统密钥库不可用"),
          );
        }
      }
      setGitToken("");
      setConnectOpen(false);
      await refreshGitStatus();
    } catch (error) {
      setGitError(error instanceof Error ? error.message : String(error));
    } finally {
      setGitBusy(false);
    }
  };

  const disconnectProvider = async () => {
    setGitBusy(true);
    setGitError(null);
    try {
      await disconnectGit(provider as GitProviderId);
      const desktop = desktopApi();
      if (desktop) await desktop.clearGitToken(provider);
      setSelectedRepo("");
      setRepos([]);
      await refreshGitStatus();
    } catch (error) {
      setGitError(error instanceof Error ? error.message : String(error));
    } finally {
      setGitBusy(false);
    }
  };

  const submit = async () => {
    const text = value.trim();
    /* 云端执行尚未接入：选了“云端仓库”只能浏览/连接代码托管，不能把消息
       误当云端执行——发送仍会落到本地工作区与本地审批。 */
    if (scope === "cloud") return;
    if (
      (!text && attachments.length === 0 && images.length === 0) ||
      disabled ||
      running ||
      sending ||
      demo
    ) {
      return;
    }
    setSending(true);
    const attachmentBlock = formatAttachmentBlock(
      attachments.map((file) => ({
        name: file.name,
        text: file.text.slice(0, MAX_FILE_BYTES),
      })),
    );
    const content = text + attachmentBlock;
    const parts: ContentPart[] | undefined =
      images.length > 0
        ? [
            ...(content ? [{ type: "text" as const, text: content }] : []),
            ...images.map((image) => ({
              type: "image_url" as const,
              image_url: { url: image.dataUrl },
            })),
          ]
        : undefined;
    const accepted = await onSend(content, {
      ...(model ? { model } : {}),
      reasoningEffort: effort,
      contextLimit,
      permissionMode,
      mode: agentMode,
      ...(parts ? { parts } : {}),
    });
    if (accepted) {
      setValue("");
      setAttachments([]);
      setImages([]);
    }
    setSending(false);
    textareaRef.current?.focus();
  };

  const captureScreenshot = async () => {
    setAttachError(null);
    try {
      const media = navigator.mediaDevices;
      if (!media?.getDisplayMedia) {
        setAttachError("当前浏览器不支持截屏");
        return;
      }
      const stream = await media.getDisplayMedia({ video: true });
      const track = stream.getVideoTracks()[0];
      const video = document.createElement("video");
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext("2d");
      context?.drawImage(video, 0, 0, canvas.width, canvas.height);
      track?.stop();
      stream.getTracks().forEach((item) => item.stop());
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) {
        setAttachError("截屏失败");
        return;
      }
      if (images.length >= MAX_IMAGE_COUNT) {
        setAttachError("最多附加 " + String(MAX_IMAGE_COUNT) + " 张图片");
        return;
      }
      const dataUrl = await readBlobAsDataUrl(blob);
      const stamp = Date.now();
      setImages((current) => [
        ...current,
        {
          id: "screenshot-" + String(stamp),
          name: "screenshot-" + String(stamp) + ".png",
          size: blob.size,
          dataUrl,
        },
      ]);
    } catch {
      setAttachError("截屏已取消");
    }
  };

  return (
    <div className="composer-shell">
      {demo && (
        <div className="demo-banner demo-composer-hint" role="status">
          <Icon name="sparkles" size={14} />
          <span>
            {needsModelSetup
              ? "首次使用请先配置模型：设置 → Agent → 大模型 填好 Key 并重启。在此之前是演示内核，无法真实发送。"
              : "当前是演示内核，无法真实发送。设置 → Agent → 大模型 填好 Key 并重启即可接自己的模型。"}
          </span>
          {onOpenModelSetup && (
            <button
              type="button"
              className="model-setup-action demo-setup-action"
              onClick={onOpenModelSetup}
            >
              去配置模型
            </button>
          )}
        </div>
      )}
      <div className={"composer" + (running ? " is-running" : "")}>
        <div className="composer-context">
          <div
            className="composer-scope-switch"
            role="group"
            aria-label="工作区与云端仓库"
          >
            <button
              type="button"
              aria-pressed={scope === "local"}
              onClick={() => setScope("local")}
              title="消息在当前本地工作区执行"
            >
              本地
            </button>
            <button
              type="button"
              aria-pressed={scope === "cloud"}
              onClick={() => setScope("cloud")}
              title="仅连接并列出代码托管仓库；不会在云端执行"
            >
              云端仓库
            </button>
          </div>
          <Dropdown
            className="composer-mode"
            ariaLabel="Agent 模式"
            title="Agent 模式：编程（改代码、跑测试）/ 工作（任务与资料）/ 设计（界面与文案）"
            placement="top"
            icon={<Icon name="sparkles" size={13} />}
            value={agentMode}
            options={AGENT_MODES.map((mode) => ({
              id: mode.id,
              label: mode.label,
              meta: mode.hint,
            }))}
            onChange={(id) => {
              const next = id as AgentModeId;
              setAgentMode(next);
              saveMode(next);
            }}
          />
          {scope === "local" ? (
            <Dropdown
              className="composer-workspace"
              ariaLabel="工作区"
              title="工具在此工作区执行"
              placement="top"
              icon={<Icon name="folder" size={13} />}
              value={workspace?.id ?? ""}
              options={workspaces.map((item) => ({
                id: item.id,
                label: item.name,
              }))}
              onChange={(id) => onSelectWorkspace(id)}
              disabled={workspaces.length === 0 || running}
              placeholder="未配置工作区"
            />
          ) : (
            <>
              <Dropdown
                className="composer-workspace"
                ariaLabel="代码托管"
                title="选择代码托管平台"
                placement="top"
                icon={<Icon name="globe" size={13} />}
                value={provider}
                options={[
                  { id: "github", label: "GitHub" },
                  { id: "gitlab", label: "GitLab" },
                  { id: "gitee", label: "Gitee" },
                ]}
                onChange={(id) => {
                  setProvider(id);
                  setSelectedRepo("");
                  setConnectOpen(false);
                  setGitError(null);
                }}
              />
              {activeGit?.connected ? (
                <>
                  <Dropdown
                    className="composer-workspace"
                    ariaLabel="云端仓库选择"
                    title="云端工作区尚未接入：此选择仅用于浏览仓库"
                    placement="top"
                    icon={<Icon name="layers" size={13} />}
                    value={selectedRepo}
                    options={repos.map((repo) => ({
                      id: repo.id,
                      label: repo.fullName,
                      meta: repo.private ? "私有" : "",
                    }))}
                    onChange={(id) => setSelectedRepo(id)}
                    disabled={repos.length === 0}
                    placeholder={repos.length === 0 ? "加载仓库…" : "选择仓库"}
                  />
                  <span className="composer-git-note">克隆请到「项目与文件夹」</span>
                  <button
                    type="button"
                    className="composer-git-icon"
                    title={"断开 " + providerLabel + " 连接"}
                    aria-label="断开代码托管连接"
                    onClick={() => void disconnectProvider()}
                    disabled={gitBusy}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="composer-git-connect"
                  onClick={() => {
                    setConnectOpen((current) => !current);
                    setGitError(null);
                  }}
                >
                  <Icon name="globe" size={12} />
                  连接 {providerLabel}
                </button>
              )}
              {connectOpen && !activeGit?.connected && (
                <form
                  className="composer-git-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitGitToken();
                  }}
                >
                  <input
                    type="password"
                    aria-label={providerLabel + " 访问令牌"}
                    placeholder="粘贴访问令牌"
                    value={gitToken}
                    autoComplete="off"
                    onChange={(event) => setGitToken(event.target.value)}
                  />
                  <button type="submit" disabled={gitBusy || !gitToken.trim()}>
                    连接
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConnectOpen(false);
                      setGitToken("");
                      setGitError(null);
                    }}
                  >
                    取消
                  </button>
                  {gitError && (
                    <span className="composer-git-error">{gitError}</span>
                  )}
                </form>
              )}
              {gitError && !connectOpen && (
                <span className="composer-git-error">{gitError}</span>
              )}
            </>
          )}
        </div>
        {scope === "cloud" && (
          <div className="composer-cloud-note" role="status">
            <Icon name="globe" size={12} />
            云端执行尚未接入：这里只连接并列出代码托管仓库，不会在云端运行；要克隆云端仓库为工作区请到「项目与文件夹」。切回「本地」后才能发送；消息仍在本机工作区执行。
          </div>
        )}
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={
            scope === "cloud"
              ? "云端执行尚未接入；切回「本地」后发送"
              : modePlaceholder(agentMode)
          }
          rows={1}
          disabled={disabled || demo || scope === "cloud"}
          onPaste={(event) => {
            const pastedImages = Array.from(event.clipboardData?.files ?? []).filter(
              (file) => file.type.startsWith("image/"),
            );
            if (pastedImages.length === 0) return;
            event.preventDefault();
            void addFiles(pastedImages);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key !== "Enter" || event.shiftKey) return;
            const withModifier = event.ctrlKey || event.metaKey;
            const sendKey = loadTheme().sendKey;
            if (sendKey === "ctrl-enter" && !withModifier) return;
            event.preventDefault();
            void submit();
          }}
        />

        {images.length > 0 && (
          <div className="attachment-row image-attachment-row" aria-label="图片附件">
            {images.map((image) => (
              <span className="attachment-chip image-chip" key={image.id}>
                <img
                  className="image-chip-thumb"
                  src={image.dataUrl}
                  alt={image.name}
                />
                <span>{image.name}</span>
                <span className="attachment-size">
                  {Math.ceil(image.size / 1024)} KB
                </span>
                <button
                  type="button"
                  aria-label={"移除图片 " + image.name}
                  onClick={() =>
                    setImages((current) =>
                      current.filter((item) => item.id !== image.id),
                    )
                  }
                >
                  <Icon name="x" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        {attachments.length > 0 && (
          <div className="attachment-row">
            {attachments.map((file, index) => (
              <span className="attachment-chip" key={file.name + index}>
                <Icon name="paperclip" size={12} />
                <span>{file.name}</span>
                <span className="attachment-size">{Math.ceil(file.size / 1024)} KB</span>
                <button
                  type="button"
                  aria-label={"移除附件 " + file.name}
                  onClick={() =>
                    setAttachments((current) =>
                      current.filter((_, itemIndex) => itemIndex !== index),
                    )
                  }
                >
                  <Icon name="x" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="composer-toolbar">
          <div className="composer-left-tools">
            <button
              type="button"
              className="composer-tool is-icon"
              onClick={() => fileInputRef.current?.click()}
              title="添加文本或图片附件"
              aria-label="添加文本或图片附件"
            >
              <Icon name="paperclip" size={14} />
            </button>
            <button
              type="button"
              className="composer-tool is-icon"
              onClick={() => void captureScreenshot()}
              title="截屏并附加到消息"
              aria-label="截屏并附加到消息"
            >
              <Icon name="camera" size={14} />
            </button>
            <Dropdown
              className={
                "composer-select permission-select" +
                (permissionMode === "read-only" ? " is-read-only" : "")
              }
              ariaLabel="审批策略"
              title="审批策略：需审批（询问后执行） / 只读（不写入） / 仅计划（只出计划不执行） / 编辑免批（编辑免批，命令仍审批）"
              placement="top"
              icon={<Icon name="shield" size={13} />}
              value={permissionMode}
              options={[
                { id: "ask", label: "需审批" },
                { id: "read-only", label: "只读" },
                { id: "plan", label: "仅计划", meta: "不执行工具" },
                { id: "acceptEdits", label: "编辑免批", meta: "命令仍审批" },
              ]}
              // 控件签名边界：Dropdown.onChange 给 string，四个 option id 即 PermissionMode 全集。
              onChange={(id) => onPermissionModeChange(id as PermissionMode)}
            />
            <span className="permission-note">
              {PERMISSION_NOTES[permissionMode]}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden-file-input"
              accept="image/png,image/jpeg,image/gif,image/webp,.txt,.md,.json,.csv,.log,.yaml,.yml,.ts,.js,.py,.html,.css"
              onChange={(event) => void addFiles(event.target.files)}
            />
          </div>

          <div className="composer-right-tools">
            <div className="context-wrap" ref={contextRef}>
              <button
                type="button"
                className="composer-tool context-trigger"
                aria-label={"上下文容量与用量：" + contextSummary}
                aria-expanded={contextOpen}
                title="上下文容量与用量"
                onClick={() => setContextOpen((open) => !open)}
              >
                <Icon name="layers" size={13} />
                <span>{contextSummary}</span>
              </button>
              {contextOpen && (
                <div className="context-popover" role="dialog" aria-label="上下文容量详情">
                  <div className="context-popover-head">
                    <strong>上下文容量</strong>
                    <span>
                      {contextLoading && !contextStats
                        ? "读取中…"
                        : contextStats
                          ? "≈" +
                            formatTokens(contextStats.estimatedContextTokens) +
                            " / " +
                            formatTokens(contextStats.contextTokenBudget) +
                            "（" +
                            Math.min(
                              100,
                              Math.round(
                                (contextStats.estimatedContextTokens /
                                  Math.max(1, contextStats.contextTokenBudget)) *
                                  100,
                              ),
                            ) +
                            "%）"
                          : "未连接"}
                    </span>
                  </div>
                  <div className="context-bar" aria-hidden="true">
                    <span
                      style={{
                        width:
                          Math.min(
                            100,
                            contextStats
                              ? Math.round(
                                  (contextStats.estimatedContextTokens /
                                    Math.max(1, contextStats.contextTokenBudget)) *
                                    100,
                                )
                              : 0,
                          ) + "%",
                      }}
                    />
                  </div>
                  {contextStats ? (
                    <div className="context-breakdown">
                      <div>
                        <span>消息</span>
                        <em>≈{formatTokens(contextStats.breakdown.messageTokens)}</em>
                      </div>
                      <div>
                        <span>工具结果</span>
                        <em>≈{formatTokens(contextStats.breakdown.toolResultTokens)}</em>
                      </div>
                      <div>
                        <span>系统提示</span>
                        <em>≈{formatTokens(contextStats.breakdown.systemTokens)}</em>
                      </div>
                      <div>
                        <span>工具定义</span>
                        <em>≈{formatTokens(contextStats.breakdown.toolDefinitionTokens)}（已计入）</em>
                      </div>
                      <div>
                        <span>对话条数</span>
                        <em>{contextStats.messagesInContext} 条</em>
                      </div>
                      {contextStats.inputTokens !== undefined && (
                        <div>
                          <span>模型报告</span>
                          <em>
                            in {formatTokens(contextStats.inputTokens)}
                            {contextStats.outputTokens !== undefined
                              ? " · out " + formatTokens(contextStats.outputTokens)
                              : ""}
                          </em>
                        </div>
                      )}
                      {contextStats.cost && (
                        <>
                          <div data-testid="estimated-cost">
                            <span>本次估算</span>
                            <em>
                              {formatCost(contextStats.cost.total, contextStats.cost.currency)}
                            </em>
                          </div>
                          <div className="context-note" data-testid="cost-note">
                            按配置单价估算，以供应商账单为准
                          </div>
                        </>
                      )}
                      {contextStats.summary && (
                        <details className="context-summary">
                          <summary>
                            <span>模型滚动摘要（超预算时注入）</span>
                            <em>覆盖至第 {contextStats.summary.throughSeq} 条</em>
                          </summary>
                          <p>{contextStats.summary.text}</p>
                        </details>
                      )}
                    </div>
                  ) : (
                    <p className="context-empty">
                      {contextLoading ? "正在读取…" : "还没有可统计的上下文。"}
                    </p>
                  )}
                  <div className="context-limit-row">
                    <span>装配条数</span>
                    <div className="segmented" role="group" aria-label="上下文装配条数">
                      {CONTEXT_OPTIONS.map((option) => (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={contextLimit === option}
                          onClick={() => setContextLimit(option)}
                        >
                          {option}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="context-note">
                    按条数与 token 预算裁剪后的估算；模型返回的 usage 才是权威。
                  </p>
                </div>
              )}
            </div>

            <div className="model-wrap" ref={modelRef}>
              <button
                type="button"
                className="composer-tool model-trigger"
                aria-label={"模型与思考强度：" + modelSummary}
                aria-expanded={modelOpen}
                title="模型与思考强度"
                onClick={() => setModelOpen((open) => !open)}
              >
                <Icon name="sparkles" size={13} />
                <span>
                  {model || "未配置"}
                  <em> · {effortLabel}</em>
                </span>
              </button>
              {modelOpen && (
                <div className="model-popover" role="dialog" aria-label="模型与思考强度">
                  <div className="model-section">
                    <span className="model-section-title">供应商</span>
                    <div className="model-provider-list">
                      {providers.map((provider) => (
                        <button
                          key={provider.id}
                          type="button"
                          className="model-provider"
                          aria-pressed={provider.active}
                          disabled={!provider.active}
                          title={
                            provider.active
                              ? provider.label
                              : provider.label + "（未配置）"
                          }
                        >
                          <span>{provider.label}</span>
                          <em>{provider.active ? "使用中" : "未配置"}</em>
                        </button>
                      ))}
                      {providers.length === 0 && (
                        <span className="model-empty">供应商信息未上报</span>
                      )}
                    </div>
                  </div>
                  <div className="model-section">
                    <span className="model-section-title">模型</span>
                    <input
                      className="model-search"
                      value={modelQuery}
                      onChange={(event) => setModelQuery(event.target.value)}
                      placeholder="搜索模型"
                      aria-label="搜索模型"
                      spellCheck={false}
                    />
                    <div className="model-list" role="listbox" aria-label="模型列表">
                      {filteredModels.map((option) => (
                        <button
                          key={option.name}
                          type="button"
                          role="option"
                          aria-selected={model === option.name}
                          className={
                            "model-option" +
                            (model === option.name ? " is-active" : "")
                          }
                          onClick={() => {
                            setModel(option.name);
                            setModelOpen(false);
                          }}
                        >
                          <span>{option.name}</span>
                          {option.demo && <em>demo</em>}
                          {model === option.name && <Icon name="check" size={13} />}
                        </button>
                      ))}
                      {filteredModels.length === 0 && (
                        <span className="model-empty">没有匹配的模型</span>
                      )}
                    </div>
                  </div>
                  <div className="model-section">
                    <span className="model-section-title">思考强度</span>
                    <div className="segmented" role="group" aria-label="思考强度">
                      {EFFORT_OPTIONS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={effort === option.value}
                          onClick={() => setEffort(option.value)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {running ? (
              <button className="send-button stop" onClick={onStop} aria-label="停止">
                <Icon name="stop" size={16} />
              </button>
            ) : (
              <button
                className="send-button"
                onClick={() => void submit()}
                disabled={
                  disabled ||
                  sending ||
                  demo ||
                  scope === "cloud" ||
                  (!value.trim() &&
                    attachments.length === 0 &&
                    images.length === 0)
                }
                aria-label="发送"
              >
                <Icon name="send" size={18} />
              </button>
            )}
          </div>
        </div>
        {modeDiffers && effectivePermissionMode && (
          <div className="permission-effective-note" role="status">
            {"本次运行实际生效：" +
              PERMISSION_NOTES[effectivePermissionMode] +
              " / 会话默认：" +
              PERMISSION_NOTES[permissionMode]}
          </div>
        )}
        {attachError && <div className="composer-error">{attachError}</div>}
      </div>
    </div>
  );
}
