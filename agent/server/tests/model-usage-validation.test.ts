import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readUsage } from "../src/model.js";

describe("readUsage 数值校验", () => {
  it("只接受非负安全整数 token", () => {
    assert.deepEqual(readUsage({ prompt_tokens: 0, completion_tokens: 0 }), {
      inputTokens: 0,
      outputTokens: 0,
    });
    assert.deepEqual(readUsage({ prompt_tokens: 12, completion_tokens: 3 }), {
      inputTokens: 12,
      outputTokens: 3,
    });
    assert.deepEqual(
      readUsage({ prompt_tokens: -1, completion_tokens: 3 }),
      { outputTokens: 3 },
    );
    assert.equal(readUsage({ prompt_tokens: 1.5 }), undefined);
    assert.equal(readUsage({ completion_tokens: Number.MAX_SAFE_INTEGER + 1 }), undefined);
    assert.equal(readUsage({ prompt_tokens: "10" }), undefined);
    assert.equal(readUsage({ prompt_tokens: Number.NaN }), undefined);
  });
});
