import { useEffect, useState } from "react";
import { getWorkspaceFiles } from "../lib/api.js";
import type { Workspace, WorkspaceFile } from "../lib/types.js";
import { Icon } from "./Icon.js";

export function LibraryView({ workspace }: { workspace: Workspace | null }) {
  const [path, setPath] = useState(".");
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (target: string) => {
    if (!workspace) return;
    setLoading(true);
    setError(null);
    try {
      const data = await getWorkspaceFiles(workspace.id, target);
      setFiles(data.files);
      setPath(data.path || ".");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPath(".");
    void load(".");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace?.id]);

  if (!workspace) {
    return (
      <section className="content-view">
        <div className="view-empty">
          <Icon name="folder" size={22} />
          <p>先选择一个工作区。</p>
        </div>
      </section>
    );
  }

  const parent = path.includes("/")
    ? path.slice(0, path.lastIndexOf("/"))
    : ".";

  return (
    <section className="content-view">
      <header className="view-head">
        <div>
          <span className="eyebrow">Library</span>
          <h1>资料库</h1>
          <p>当前工作区的文件索引；只读浏览，读取动作仍由 Agent 工具执行。</p>
        </div>
        <div className="view-stat">
          <strong>{files.length}</strong>
          <span>当前目录条目</span>
        </div>
      </header>

      <div className="library-toolbar">
        <button
          className="button subtle"
          onClick={() => void load(parent)}
          disabled={path === "." || loading}
        >
          <Icon name="chevron" size={14} className="flip-x" />
          上级
        </button>
        <code>{workspace.name} / {path}</code>
        <button className="button subtle" onClick={() => void load(path)} disabled={loading}>
          <Icon name="refresh" size={14} />
          刷新
        </button>
      </div>

      {error && <div className="view-error">{error}</div>}

      <div className="file-list">
        {files.map((file) => (
          <button
            key={file.path}
            className="file-row"
            onClick={() => {
              if (file.type === "dir") void load(file.path);
            }}
          >
            <span className="file-icon">
              <Icon name={file.type === "dir" ? "folder" : "file"} size={15} />
            </span>
            <span>{file.name}</span>
            <span className="file-kind">{file.type === "dir" ? "目录" : "文件"}</span>
          </button>
        ))}
        {files.length === 0 && !loading && (
          <div className="view-empty">
            <Icon name="folder" size={22} />
            <p>目录为空。</p>
          </div>
        )}
        {loading && <div className="view-loading">读取目录…</div>}
      </div>
    </section>
  );
}
