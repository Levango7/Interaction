import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { splitAttachments } from "../lib/attachments.js";
import type { ChatMessage } from "../lib/types.js";
import { ToolCard } from "./ToolCard.js";

function Markdown({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ ...props }) => (
          <a {...props} target="_blank" rel="noreferrer noopener" />
        ),
        img: ({ alt }) => (
          <span className="markdown-image-blocked" role="img" aria-label={alt ?? "图片"}>
            远程图片已阻止加载{alt ? "：" + alt : ""}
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
  );
}

export function MessageView({ message }: { message: ChatMessage }) {
  if (message.role === "tool") return <ToolCard message={message} />;
  if (message.role === "system") return null;
  if (message.role === "user") {
    const { text, attachments } = splitAttachments(message.content);
    const images = (message.parts ?? []).filter(
      (part): part is Extract<typeof part, { type: "image_url" }> =>
        part.type === "image_url",
    );
    return (
      <article className="message user-message">
        <div className="message-avatar user-avatar">你</div>
        <div className="user-bubble">
          {images.length > 0 && (
            <div className="user-images" aria-label="图片附件">
              {images.map((part, index) => {
                const url = part.image_url.url;
                if (!/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(url)) {
                  return (
                    <span className="user-image-blocked" key={index}>
                      图片附件（未内嵌，无法预览）
                    </span>
                  );
                }
                return (
                  <img
                    key={index}
                    className="user-image"
                    src={url}
                    alt={"图片附件 " + String(index + 1)}
                  />
                );
              })}
            </div>
          )}
          {text && <div className="user-text">{text}</div>}
          {attachments.map((file) => (
            <details className="user-attachment" key={file.name}>
              <summary>
                <span>附件 {file.name}</span>
                <span>{Math.ceil(file.body.length / 1024)} KB</span>
              </summary>
              <pre>{file.body}</pre>
            </details>
          ))}
        </div>
      </article>
    );
  }
  if (!message.content.trim()) return null;
  return (
    <article className="message assistant-message">
      <div className="message-avatar assistant-avatar">P</div>
      <div className="assistant-bubble">
        <div className="assistant-body">
          <Markdown content={message.content} />
        </div>
      </div>
    </article>
  );
}
