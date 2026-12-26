import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon.js";
import { previewWorkspaceFile } from "../lib/api.js";
import { desktopApi } from "../lib/desktop.js";
import type { Workspace } from "../lib/types.js";

interface FilePreviewDialogProps {
  workspace: Workspace | null;
  path: string | null;
  onClose: () => void;
}

interface PreviewState {
  loading: boolean;
  content: string;
  size: number;
  path: string;
  error: string | null;
}

function friendlyPreviewError(message: string): string {
  if (/too large/i.test(message)) return "文件超过 200 KB，暂不支持预览。";
  if (/binary/i.test(message)) return "这是二进制文件，暂不支持文本预览。";
  if (/cannot be previewed/i.test(message)) return "出于安全原因，这个文件不支持预览。";
  if (/not a file/i.test(message)) return "目标不是文件。";
  if (/ENOENT|not found/i.test(message)) return "文件不存在，可能已被移动或删除。";
  return "无法读取文件：" + message;
}

function fileName(path: string): string {
  return path.split("/").pop() || path;
}

function fullPathOf(workspace: Workspace, path: string): string {
  const separator = workspace.root.includes("\\") ? "\\" : "/";
  const root = workspace.root.replace(/[\\/]+$/, "");
  return root + separator + path.replace(/^[\\/]+/, "").replace(/\//g, separator);
}

function formatSize(size: number): string {
  if (size < 1024) return String(size) + " B";
  return (size / 1024).toFixed(1) + " KB";
}

/** 用户点击结果文件/资料文件时打开的只读预览。 */
export function FilePreviewDialog({ workspace, path, onClose }: FilePreviewDialogProps) {
  const [state, setState] = useState<PreviewState>({
    loading: false,
    content: "",
    size: 0,
    path: "",
    error: null,
  });
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [revealState, setRevealState] = useState<{
    busy: boolean;
    ok: boolean;
    message: string | null;
  }>({ busy: false, ok: false, message: null });
  const closeRef = useRef<HTMLButtonElement>(null);
  const workspaceId = workspace?.id;
  const desktop = desktopApi();

  useEffect(() => {
    setCopyState("idle");
    setRevealState({ busy: false, ok: false, message: null });
    if (!workspaceId || !path) return;
    let cancelled = false;
    setState({ loading: true, content: "", size: 0, path, error: null });
    void previewWorkspaceFile(workspaceId, path)
      .then((result) => {
        if (cancelled) return;
        setState({
          loading: false,
          content: result.content,
          size: result.size,
          path: result.path,
          error: null,
        });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setState({
          loading: false,
          content: "",
          size: 0,
          path,
          error: friendlyPreviewError(cause instanceof Error ? cause.message : String(cause)),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, path]);

  useEffect(() => {
    if (!path) return;
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previous?.focus?.();
    };
  }, [path, onClose]);

  if (!workspace || !path) return null;

  const displayPath = state.path || path;
  const fullPath = fullPathOf(workspace, displayPath);
  const revealFile = async () => {
    if (!desktop || revealState.busy) return;
    setRevealState({ busy: true, ok: false, message: null });
    try {
      const result = await desktop.revealFile(workspace.root, displayPath);
      setRevealState({
        busy: false,
        ok: result.ok,
        message: result.ok ? null : result.message ?? "无法在文件夹中定位这个文件。",
      });
    } catch (cause) {
      setRevealState({
        busy: false,
        ok: false,
        message: cause instanceof Error ? cause.message : String(cause),
      });
    }
  };
  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(fullPath);
      setCopyState("copied");
      window.setTimeout(() => setCopyState("idle"), 1800);
    } catch {
      setCopyState("failed");
    }
  };

  return (
    <div
      className="pr-preview-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="pr-preview"
        role="dialog"
        aria-modal="true"
        aria-label={"文件预览：" + displayPath}
        data-testid="file-preview"
      >
        <header className="pr-preview-head">
          <span className="pr-preview-icon" aria-hidden="true">
            <Icon name="file" size={17} />
          </span>
          <div className="pr-preview-title">
            <span className="pr-kicker">文件预览 · 只读</span>
            <h2>{fileName(displayPath)}</h2>
            <code title={fullPath}>{displayPath}</code>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="pr-icon-btn"
            aria-label="关闭文件预览"
            title="关闭"
            onClick={onClose}
          >
            <Icon name="x" size={17} />
          </button>
        </header>

        <div className="pr-preview-meta">
          <span>
            {state.loading ? "正在读取…" : state.error ? "无法预览" : formatSize(state.size)}
          </span>
          <div className="pr-preview-meta-actions">
            {desktop && (
              <button
                type="button"
                className="pr-preview-copy"
                disabled={revealState.busy}
                onClick={() => void revealFile()}
              >
                <Icon name="folder" size={13} />
                {revealState.busy
                  ? "正在定位…"
                  : revealState.ok
                    ? "已在文件夹中显示"
                    : "在文件夹中显示"}
              </button>
            )}
            <button type="button" className="pr-preview-copy" onClick={() => void copyPath()}>
              <Icon name="copy" size={13} />
              {copyState === "copied" ? "已复制完整路径" : copyState === "failed" ? "复制失败，请手动选择路径" : "复制完整路径"}
            </button>
          </div>
        </div>

        <div className="pr-preview-body">
          {state.loading ? (
            <div className="pr-preview-placeholder">
              <Icon name="file" size={20} />
              <p>正在读取文件内容…</p>
            </div>
          ) : state.error ? (
            <div className="pr-preview-placeholder is-error" role="alert">
              <Icon name="alert" size={20} />
              <p>{state.error}</p>
              <span>你仍然可以复制完整路径，在本地用其他程序打开。</span>
            </div>
          ) : state.content.length === 0 ? (
            <div className="pr-preview-placeholder">
              <Icon name="file" size={20} />
              <p>这个文件是空的。</p>
            </div>
          ) : (
            <pre className="pr-preview-code">
              <code>{state.content}</code>
            </pre>
          )}
        </div>

        <footer className="pr-preview-foot">
          {revealState.message && (
            <span className="pr-preview-reveal-error" role="alert">
              {revealState.message}
            </span>
          )}
          <span className="pr-preview-root" title={fullPath}>
            保存在：{workspace.root}
          </span>
          <span>只读预览，不会修改文件。</span>
        </footer>
      </section>
    </div>
  );
}
