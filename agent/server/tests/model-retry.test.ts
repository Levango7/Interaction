import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { OpenAIModel } from "../src/model.js";

const originalFetch = globalThis.fetch;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function model(options: { maxRetries?: number } = {}): OpenAIModel {
  return new OpenAIModel({
    baseUrl: "https://example.com/v1",
    model: "test-model",
    temperature: 0,
    timeoutMs: 5_000,
    maxRetries: options.maxRetries ?? 2,
    retryDelaysMs: [1, 1],
  });
}

const request = {
  messages: [{ role: "user" as const, content: "hi" }],
  tools: [],
  signal: new AbortController().signal,
};

describe("OpenAIModel 429/5xx 退避重试", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("429 后重试成功，读 Retry-After", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('{"error":"rate limited"}', {
          status: 429,
          headers: { "retry-after": "0", "content-type": "application/json" },
        });
      }
      return jsonResponse({
        choices: [
          { message: { content: "ok", tool_calls: [] }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 2, completion_tokens: 1 },
      });
    }) as typeof fetch;

    const response = await model().complete(request);
    assert.equal(calls, 2);
    assert.equal(response.content, "ok");
    assert.equal(response.usage?.inputTokens, 2);
  });

  it("401 不重试，直接失败", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response('{"error":"bad key"}', {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    await assert.rejects(model().complete(request), /HTTP 401/);
    assert.equal(calls, 1);
  });

  it("重试次数用尽后失败", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response('{"error":"rate limited"}', {
        status: 429,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    await assert.rejects(model().complete(request), /HTTP 429/);
    assert.equal(calls, 3, "首次 + 2 次重试");
  });
});
