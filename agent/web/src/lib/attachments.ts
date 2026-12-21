export interface AttachmentPayload {
  name: string;
  text: string;
}

export interface ParsedAttachment {
  name: string;
  body: string;
}

/**
 * 选一个比正文里任何反引号串都长的围栏，避免正文自带的 ``` 提前闭合代码块。
 * 正文最长连续反引号是 n 时，围栏取 max(3, n + 1)。
 */
export function attachmentFence(body: string): string {
  let longest = 0;
  for (const run of body.match(/`+/g) ?? []) {
    longest = Math.max(longest, run.length);
  }
  return "`".repeat(Math.max(3, longest + 1));
}

export function formatAttachmentBlock(files: AttachmentPayload[]): string {
  if (files.length === 0) return "";
  return (
    "\n\n" +
    files
      .map((file) => {
        const fence = attachmentFence(file.text);
        return (
          "[附件 " +
          file.name +
          "]\n" +
          fence +
          "\n" +
          file.text +
          "\n" +
          fence
        );
      })
      .join("\n\n")
  );
}

/**
 * 从用户消息里拆出附件块。围栏长度由 formatAttachmentBlock 按正文动态选择，
 * 这里必须按同样的围栏长度配对（而不是写死三反引号）。
 */
export function splitAttachments(content: string): {
  text: string;
  attachments: ParsedAttachment[];
} {
  const attachments: ParsedAttachment[] = [];
  const header = /\n\n\[附件 (.+)\]\n(`{3,})\n/g;
  let text = "";
  let cursor = 0;
  for (const match of content.matchAll(header)) {
    const name = match[1];
    const fence = match[2];
    if (!name || !fence) break;
    const bodyStart = match.index + match[0].length;
    const close = content.indexOf("\n" + fence, bodyStart);
    if (close === -1) break;
    text += content.slice(cursor, match.index);
    attachments.push({
      name,
      body: content.slice(bodyStart, close),
    });
    cursor = close + 1 + fence.length;
  }
  text += content.slice(cursor);
  return { text: text.trim(), attachments };
}
