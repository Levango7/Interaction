import { useState } from "react";
import { Icon } from "../components/Icon.js";
import type { ChatMessage, Workspace } from "../lib/types.js";
import { deriveFileTouches } from "./derive.js";
import { FilePreviewDialog } from "./FilePreview.js";

interface DeliverableStripProps {
  messages: ChatMessage[];
  workspace: Workspace | null;
}

function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash > 0 ? path.slice(0, slash) : "工作区根目录";
}

/** 把本对话真正写出的文件放在结果旁边，避免用户去执行现场或文件系统里再找。 */
export function DeliverableStrip({
  messages,
  workspace,
}: DeliverableStripProps) {
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const files = deriveFileTouches(messages).filter((touch) => touch.action !== "删除");
  if (!workspace || files.length === 0) return null;

  return (
    <section className="pr-deliverables" aria-label="本次产出">
      <header className="pr-deliverables-head">
        <div>
          <span className="pr-kicker">本次产出</span>
          {/* 只有成功的工具结果才会进入这里，所以文件已可打开；不要用运行态反推成“正在写入”。 */}
          <h3>文件已写好，可以直接打开</h3>
        </div>
        <span className="pr-deliverables-count">{files.length} 个文件</span>
      </header>
      <div className="pr-deliverables-list">
        {files.map((file) => {
          const name = file.path.split("/").pop() || file.path;
          return (
            <button
              key={file.path}
              type="button"
              className="pr-deliverable"
              aria-label={"打开产出文件 " + file.path}
              onClick={() => setPreviewPath(file.path)}
            >
              <span className="pr-deliverable-icon" aria-hidden="true">
                <Icon name="file" size={16} />
              </span>
              <span className="pr-deliverable-copy">
                <strong>{name}</strong>
                <code>{folderOf(file.path)}</code>
              </span>
              <span className="pr-deliverable-open">
                查看
                <Icon name="chevron" size={13} />
              </span>
            </button>
          );
        })}
      </div>
      <FilePreviewDialog
        workspace={workspace}
        path={previewPath}
        onClose={() => setPreviewPath(null)}
      />
    </section>
  );
}
