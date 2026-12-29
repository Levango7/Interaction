import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contextSummaryView } from "../src/context-summary-view.js";
import type { ContextSummary } from "../src/types.js";

function summary(overrides: Partial<ContextSummary> = {}): ContextSummary {
  return {
    sessionId: "s1",
    summary: "  用户确认了部署步骤，下一步检查摘要注入。  ",
    throughMessageId: "m9",
    throughSeq: 9,
    updatedAt: 1234,
    ...overrides,
  };
}

describe("上下文摘要视图", () => {
  it("返回去空白后的摘要文本与覆盖边界", () => {
    const view = contextSummaryView(summary());
    assert.deepEqual(view, {
      text: "用户确认了部署步骤，下一步检查摘要注入。",
      throughSeq: 9,
      updatedAt: 1234,
    });
  });

  it("没有摘要或内容为空时不返回字段", () => {
    assert.equal(contextSummaryView(undefined), undefined);
    assert.equal(contextSummaryView(summary({ summary: "   " })), undefined);
  });
});
