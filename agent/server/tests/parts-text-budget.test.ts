import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeParts } from "../src/kernel.js";

describe("多模态 parts 文本预算", () => {
  it("text 部件总长与纯文本 20,000 字符上限一致", () => {
    const atLimit = normalizeParts(
      [
        { type: "text", text: "a".repeat(12_000) },
        { type: "text", text: "b".repeat(8_000) },
      ],
      "C:/workspace",
    );
    assert.equal(atLimit.length, 2);
  });

  it("跨多个 text 部件累计超过 20,000 字符时拒绝", () => {
    assert.throws(
      () =>
        normalizeParts(
          [
            { type: "text", text: "a".repeat(15_000) },
            { type: "text", text: "b".repeat(5_001) },
          ],
          "C:/workspace",
        ),
      (error: { code?: string }) => error.code === "parts_text_too_large",
    );
  });
});
