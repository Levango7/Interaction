import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MessageView } from "../src/components/MessageView.js";
import {
  attachmentFence,
  formatAttachmentBlock,
  splitAttachments,
} from "../src/lib/attachments.js";
import type { ChatMessage } from "../src/lib/types.js";

describe("附件围栏与回读", () => {
  it("正文含三反引号时围栏升级为四反引号并完整回读", () => {
    const body = "line1\n```ts\nconst x = 1;\n```\nend";
    const block = formatAttachmentBlock([{ name: "a.ts", text: body }]);
    expect(block).toContain("````\n");
    const parsed = splitAttachments("请看" + block);
    expect(parsed.text).toBe("请看");
    expect(parsed.attachments).toEqual([{ name: "a.ts", body }]);
  });

  it("多个附件各自按正文选围栏，互不吞并", () => {
    const first = "````\nfour\n````";
    const second = "plain";
    const block = formatAttachmentBlock([
      { name: "one.md", text: first },
      { name: "two.md", text: second },
    ]);
    expect(attachmentFence(first)).toBe("`````");
    const parsed = splitAttachments(block);
    expect(parsed.text).toBe("");
    expect(parsed.attachments).toEqual([
      { name: "one.md", body: first },
      { name: "two.md", body: second },
    ]);
  });

  it("MessageView 不再在附件正文的 ``` 处截断", () => {
    const body = "before\n```\nafter\n```";
    const message: ChatMessage = {
      id: "m1",
      sessionId: "s1",
      seq: 1,
      role: "user",
      content: "看看这个" + formatAttachmentBlock([{ name: "snippet.md", text: body }]),
      createdAt: 1,
    };
    render(<MessageView message={message} />);
    expect(screen.getByText("看看这个")).toBeInTheDocument();
    expect(screen.getByText("附件 snippet.md")).toBeInTheDocument();
    expect(screen.getByText((content) => content.includes("after"))).toBeInTheDocument();
  });
});
