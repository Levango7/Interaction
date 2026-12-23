import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MessageView } from "../src/components/MessageView.js";
import type { ChatMessage } from "../src/lib/types.js";

const PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3FKwAAAABJRU5ErkJggg==";

function userMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "m1",
    sessionId: "s1",
    seq: 1,
    role: "user",
    content: "看这张图",
    createdAt: 0,
    ...overrides,
  };
}

describe("MessageView 多模态用户消息", () => {
  it("渲染内嵌 data URL 图片部件并保留文字", () => {
    render(
      <MessageView
        message={userMessage({
          content: "看这张图",
          parts: [
            { type: "text", text: "看这张图" },
            { type: "image_url", image_url: { url: PNG_DATA_URL } },
          ],
        })}
      />,
    );
    expect(screen.getByText("看这张图")).toBeInTheDocument();
    const image = screen.getByRole("img", { name: "图片附件 1" });
    expect(image).toHaveAttribute("src", PNG_DATA_URL);
  });

  it("非内嵌地址不直接渲染图片，给明确占位", () => {
    render(
      <MessageView
        message={userMessage({
          content: "",
          parts: [
            {
              type: "image_url",
              image_url: { url: "https://example.com/a.png" },
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("图片附件（未内嵌，无法预览）")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
