import { useEffect, useRef, useState } from "react";
import type { SendOptions } from "../lib/api.js";
import type { Workspace } from "../lib/types.js";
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
  workspace: Workspace | null;
  workspaces: Workspace[];
  onSelectWorkspace: (id: string) => void;
  onSend: (content: string, options: SendOptions) => Promise<boolean>;
  onStop: () => void;
}

interface Attachment {
  name: string;
  size: number;
  text: string;
}

const MAX_FILE_BYTES = 40_000;
const MAX_TOTAL_BYTES = 100_000;
const CONTEXT_OPTIONS = [20, 40, 80] as const;
const EFFORT_OPTIONS = [
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
] as const;

export function Composer({
  disabled,
  running,
  models,
  defaultModel,
  workspace,
  workspaces,
  onSelectWorkspace,
  onSend,
  onStop,
}: ComposerProps) {
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const [model, setModel] = useState(defaultModel ?? models[0]?.name ?? "");
  const [effort, setEffort] = useState<"low" | "medium" | "high">("medium");
  const [contextLimit, setContextLimit] = useState<number>(80);
  const [permissionMode, setPermissionMode] = useState<"ask" | "read-only">("ask");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    setAttachError(null);
    const next: Attachment[] = [];
    let total = attachments.reduce((sum, item) => sum + item.size, 0);
    for (const file of Array.from(files)) {
      if (file.size > MAX_FILE_BYTES) {
        setAttachError(file.name + " 超过 40 KB，已跳过");
        continue;
      }
      if (total + file.size > MAX_TOTAL_BYTES) {
        setAttachError("附件总大小超过 100 KB，后面的文件已跳过");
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
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const submit = async () => {
    const text = value.trim();
    if ((!text && attachments.length === 0) || disabled || running || sending) return;
    setSending(true);
    const attachmentBlock = attachments.length
      ? "\n\n" +
        attachments
          .map(
            (file) =>
              "[附件 " +
              file.name +
              "]\n```\n" +
              file.text.slice(0, MAX_FILE_BYTES) +
              "\n```",
          )
          .join("\n\n")
      : "";
    const accepted = await onSend(text + attachmentBlock, {
      ...(model ? { model } : {}),
      reasoningEffort: effort,
      contextLimit,
      permissionMode,
    });
    if (accepted) {
      setValue("");
      setAttachments([]);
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
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "prism-screenshot-" + Date.now() + ".png";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setAttachError("截屏已取消");
    }
  };

  return (
    <div className="composer-shell">
      <div className="composer-meta">
        <span className="composer-scope">
          <span className="pulse-dot" /> 本地
        </span>
        <span>附件以文本内容随消息发送</span>
      </div>
      <div className={"composer" + (running ? " is-running" : "")}>
        <div className="composer-context">
          <label className="composer-workspace" title="工具在此工作区执行">
            <Icon name="folder" size={13} />
            <select
              value={workspace?.id ?? ""}
              onChange={(event) => onSelectWorkspace(event.target.value)}
              aria-label="工作区"
              disabled={workspaces.length === 0 || running}
            >
              {workspaces.length === 0 && <option value="">未配置工作区</option>}
              {workspaces.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <Icon name="chevron" size={12} />
          </label>
          <span className="composer-context-hint">工具在当前工作区内执行</span>
        </div>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="描述任务，或引用当前工作区文件…"
          rows={1}
          disabled={disabled}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void submit();
            }
          }}
        />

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
              title="添加文本附件"
              aria-label="添加文本附件"
            >
              <Icon name="paperclip" size={14} />
            </button>
            <button
              type="button"
              className="composer-tool is-icon"
              onClick={() => void captureScreenshot()}
              title="截屏并下载 PNG"
              aria-label="截屏并下载 PNG"
            >
              <Icon name="camera" size={14} />
            </button>
            <label
              className={
                "composer-select permission-select" +
                (permissionMode === "read-only" ? " is-read-only" : "")
              }
              title="审批策略：写操作需人工审批，或切到只读模式禁止写入"
            >
              <Icon name="shield" size={13} />
              <select
                value={permissionMode}
                onChange={(event) =>
                  setPermissionMode(event.target.value as "ask" | "read-only")
                }
                aria-label="审批策略"
              >
                <option value="ask">需审批</option>
                <option value="read-only">只读</option>
              </select>
            </label>
            <span className="permission-note">
              {permissionMode === "read-only"
                ? "写操作将被拒绝"
                : "写操作需审批"}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden-file-input"
              accept=".txt,.md,.json,.csv,.log,.yaml,.yml,.ts,.js,.py,.html,.css"
              onChange={(event) => void addFiles(event.target.files)}
            />
          </div>

          <div className="composer-right-tools">
            <label className="composer-select context-select" title="上下文容量">
              <Icon name="layers" size={13} />
              <select
                value={contextLimit}
                onChange={(event) => setContextLimit(Number(event.target.value))}
                aria-label="上下文容量"
              >
                {CONTEXT_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option} 条
                  </option>
                ))}
              </select>
            </label>

            <label className="composer-select" title="大模型">
              <Icon name="sparkles" size={13} />
              <select
                value={model}
                onChange={(event) => setModel(event.target.value)}
                aria-label="大模型"
              >
                {models.length === 0 && <option value="">未配置</option>}
                {models.map((option) => (
                  <option key={option.name} value={option.name}>
                    {option.name}
                    {option.demo ? " (demo)" : ""}
                  </option>
                ))}
              </select>
            </label>

            <div className="effort-control" title="思考强度">
              <Icon name="gauge" size={13} />
              <div className="effort-segments" role="group" aria-label="思考强度">
                {EFFORT_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={effort === option.value ? "is-active" : ""}
                    onClick={() => setEffort(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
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
                  disabled || sending || (!value.trim() && attachments.length === 0)
                }
                aria-label="发送"
              >
                <Icon name="send" size={18} />
              </button>
            )}
          </div>
        </div>
        {attachError && <div className="composer-error">{attachError}</div>}
      </div>
    </div>
  );
}
