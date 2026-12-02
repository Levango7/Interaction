import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { OpenAIModel } from "../src/model.js";

type Chunk = Record<string, unknown>;

async function withSseServer(
  chunks: Chunk[],
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(async (request, response) => {
    for await (const _ of request) {
      // Drain the request body; the adapter only needs the response.
    }
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
    });
    for (const chunk of chunks) {
      response.write("data: " + JSON.stringify(chunk) + "\n\n");
    }
    response.write("data: [DONE]\n\n");
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("failed to bind test server");
  }
  try {
    await run("http://127.0.0.1:" + String(address.port) + "/v1");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function model(baseUrl: string): OpenAIModel {
  return new OpenAIModel({
    baseUrl,
    model: "test-model",
    temperature: 0,
    timeoutMs: 5000,
  });
}

describe("OpenAI-compatible model adapter", () => {
  it("streams text deltas and returns the final content", async () => {
    const chunks: Chunk[] = [
      { choices: [{ delta: { content: "Hel" } }] },
      { choices: [{ delta: { content: "lo" }, finish_reason: "stop" }] },
    ];
    await withSseServer(chunks, async (baseUrl) => {
      const deltas: string[] = [];
      const result = await model(baseUrl).complete({
        messages: [{ role: "user", content: "hi" }],
        tools: [],
        signal: new AbortController().signal,
        onDelta: (delta) => deltas.push(delta),
      });
      assert.equal(result.content, "Hello");
      assert.deepEqual(deltas, ["Hel", "lo"]);
      assert.equal(result.toolCalls.length, 0);
      assert.equal(result.finishReason, "stop");
    });
  });

  it("reassembles fragmented tool_calls", async () => {
    const chunks: Chunk[] = [
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call_1",
                  function: {
                    name: "workspace_list",
                    arguments: "{\"path\":",
                  },
                },
              ],
            },
          },
        ],
      },
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  function: { arguments: "\".\"}" },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
    ];
    await withSseServer(chunks, async (baseUrl) => {
      const result = await model(baseUrl).complete({
        messages: [{ role: "user", content: "list" }],
        tools: [
          {
            name: "workspace_list",
            description: "list",
            parameters: { type: "object" },
          },
        ],
        signal: new AbortController().signal,
      });
      assert.equal(result.content, "");
      assert.equal(result.toolCalls.length, 1);
      assert.equal(result.toolCalls[0].name, "workspace_list");
      assert.equal(result.toolCalls[0].arguments, "{\"path\":\".\"}");
      assert.equal(result.toolCalls[0].id, "call_1");
      assert.equal(result.finishReason, "tool_calls");
    });
  });
});
