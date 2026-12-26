import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Icon } from "../components/Icon.js";
import { splitAttachments } from "../lib/attachments.js";
import { formatCost, prettyJson } from "../lib/format.js";
import type { ChatMessage, Plan } from "../lib/types.js";
import {
  groupTimeline,
  parseToolContent,
  planProgress,
  toolIsError,
  toolMetaFor,
  toolSummary,
} from "./derive.js";

function MarkdownBody({ content }: { content: string }) {
  return (
    <div className="pr-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: (props) => <a {...props} target="_blank" rel="noreferrer noopener" />,
          img: ({ alt }) => (
            <span className="pr-markdown-image-blocked" role="img" aria-label={alt ?? "图片"}>
              出于隐私保护，远程图片不会自动加载{alt ? `：${alt}` : ""}
            </span>
          ),
          code: ({ className, children, ...props }) => (
            <code className={className ?? ""} {...props}>
              {children}
            </code>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function UserMessage({ message }: { message: ChatMessage }) {
  const { text, attachments } = splitAttachments(message.content);
  const images = (message.parts ?? []).filter(
    (part): part is Extract<typeof part, { type: "image_url" }> =>
      part.type === "image_url",
  );
  return (
    <article className="pr-message pr-user-message">
      <div className="pr-user-bubble">
        {images.length > 0 && (
          <div className="pr-user-images" aria-label="图片附件">
            {images.map((part, index) => {
              const url = part.image_url.url;
              if (!/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(url)) {
                return (
                  <span className="pr-user-image-blocked" key={index}>
                    图片附件（未内嵌，无法预览）
                  </span>
                );
              }
              return (
                <img
                  key={index}
                  className="pr-user-image"
                  src={url}
                  alt={`图片附件 ${index + 1}`}
                />
              );
            })}
          </div>
        )}
        {text && <div className="pr-user-text">{text}</div>}
        {attachments.map((file) => (
          <details className="pr-user-attachment" key={file.name}>
            <summary>
              <span>
                <Icon name="paperclip" size={13} /> {file.name}
              </span>
              <span>{Math.ceil(file.body.length / 1024)} KB</span>
            </summary>
            <pre>{file.body}</pre>
          </details>
        ))}
      </div>
    </article>
  );
}

function AssistantMessage({ message }: { message: ChatMessage }) {
  if (!message.content.trim()) return null;
  return (
    <article className="pr-message pr-assistant-message">
      <div className="pr-assistant-mark" aria-hidden="true">
        <Icon name="sparkles" size={15} />
      </div>
      <div className="pr-assistant-body">
        <MarkdownBody content={message.content} />
      </div>
    </article>
  );
}

function ToolGroup({ messages, active }: { messages: ChatMessage[]; active: boolean }) {
  const rows = messages.map((message) => {
    const parsed = parseToolContent(message);
    return {
      message,
      parsed,
      error: toolIsError(parsed),
      name: message.toolName ?? "",
      meta: toolMetaFor(message.toolName ?? ""),
      summary: toolSummary(message.toolName ?? "", parsed),
    };
  });
  const errors = rows.filter((row) => row.error).length;
  return (
    <details className="pr-tool-group" open={active ? true : undefined}>
      <summary>
        <span className="pr-tool-group-icon">
          <Icon name="layers" size={15} />
        </span>
        <span className="pr-tool-group-title">{active ? "执行过程" : "执行过程已完成"}</span>
        <span className="pr-tool-group-meta">
          {rows.length} 步{errors > 0 ? ` · ${errors} 步失败` : ""}
        </span>
        <span className="pr-tool-group-chevron" aria-hidden="true">
          <Icon name="chevron" size={13} />
        </span>
      </summary>
      <div className="pr-tool-rows">
        {rows.map((row) => (
          <details
            key={row.message.id}
            className={"pr-tool-row" + (row.error ? " is-error" : "")}
          >
            <summary>
              <span className="pr-tool-row-icon">
                <Icon name={row.meta.icon} size={14} />
              </span>
              <span className="pr-tool-row-label">{row.meta.label}</span>
              <span className="pr-tool-row-summary">{row.summary}</span>
              <span className="pr-tool-row-status">{row.error ? "失败" : "完成"}</span>
              <span className="pr-tool-row-chevron" aria-hidden="true">
                <Icon name="chevron" size={12} />
              </span>
            </summary>
            <pre className="pr-tool-row-detail">
              {typeof row.parsed === "string"
                ? row.parsed.slice(0, 6000)
                : prettyJson(row.parsed).slice(0, 6000)}
            </pre>
          </details>
        ))}
      </div>
    </details>
  );
}

function PlanStrip({ plan, onOpenRail }: { plan: Plan; onOpenRail: () => void }) {
  const progress = planProgress(plan);
  if (progress.total === 0) return null;
  return (
    <section className="pr-plan-strip" aria-label="当前计划">
      <div className="pr-plan-strip-head">
        <span className="pr-plan-strip-title">
          <Icon name="layers" size={14} />
          当前计划
        </span>
        <span className="pr-plan-strip-count">
          {progress.done}/{progress.total} 步
        </span>
        <button type="button" className="pr-text-btn" onClick={onOpenRail}>
          查看全部
        </button>
      </div>
      <div className="pr-progress" aria-hidden="true">
        <span style={{ width: `${progress.percent}%` }} />
      </div>
      <p className="pr-plan-strip-current">
        {progress.current
          ? `正在进行：${progress.current.title}`
          : progress.done === progress.total
            ? "计划里的步骤都已完成。"
            : `接下来：${plan.steps.find((step) => step.status === "pending")?.title ?? "等待下一步"}`}
      </p>
    </section>
  );
}

interface ConversationStreamProps {
  messages: ChatMessage[];
  plan: Plan | null;
  activity: string | null;
  running: boolean;
  runCost: { total: number; currency: string } | null;
  onOpenRail: () => void;
}

export function ConversationStream({
  messages,
  plan,
  activity,
  running,
  runCost,
  onOpenRail,
}: ConversationStreamProps) {
  const blocks = groupTimeline(messages);
  return (
    <div className="pr-conversation-column">
      {plan && <PlanStrip plan={plan} onOpenRail={onOpenRail} />}
      {blocks.map((block, index) => {
        if (block.kind === "tools") {
          return (
            <ToolGroup
              key={block.key}
              messages={block.messages}
              active={running && index === blocks.length - 1}
            />
          );
        }
        if (block.kind === "user") return <UserMessage key={block.key} message={block.message} />;
        return <AssistantMessage key={block.key} message={block.message} />;
      })}
      {running && (
        <div className="pr-live-job" role="status" aria-live="polite">
          <span className="pr-live-orb" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span>{activity ?? (messages.length === 0 ? "Prism 正在思考" : "Prism 正在继续")}</span>
        </div>
      )}
      {runCost && (
        <div className="pr-run-cost" data-testid="run-cost">
          <span>本次花费估算</span>
          <strong>{formatCost(runCost.total, runCost.currency)}</strong>
          <span className="pr-run-cost-note">以实际账单为准</span>
        </div>
      )}
    </div>
  );
}
