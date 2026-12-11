import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { EventBus } from "../src/events.js";
import { AgentKernel } from "../src/kernel.js";
import { FakeModel } from "../src/model.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type { ContentPart, ModelClient, ModelMessage } from "../src/types.js";

const PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for condition");
}

describe("vision: multimodal parts", () => {
  let root: string;
  let store: AgentStore;
  let kernel: AgentKernel;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-vision-"));
    store = new AgentStore(path.join(root, "agent.db"));
    const bus = new EventBus();
    const tools = new ToolRegistry();
    kernel = new AgentKernel({
      store,
      bus,
      tools,
      model: new FakeModel(),
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: buildSystemPrompt({
        workspaceRoot: path.join(root, "workspace"),
        modelName: "fake",
      }),
      maxSteps: 6,
      maxContextMessages: 40,
    });
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  function session(): string {
    return store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
    }).id;
  }

  it("passes image + text parts to the model as a content array", async () => {
    const seen: ModelMessage[] = [];
    const capture: ModelClient = {
      name: "capture",
      isDemo: true,
      async complete(request) {
        seen.push(...request.messages);
        return { content: "ok", toolCalls: [] };
      },
    };
    const captureKernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model: capture,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: "vision",
      maxSteps: 6,
      maxContextMessages: 40,
    });
    const id = session();
    const parts: ContentPart[] = [
      { type: "text", text: "这张图里有什么？" },
      { type: "image_url", image_url: { url: PNG_DATA_URL } },
    ];
    await captureKernel.startRun(id, "这张图里有什么？", { parts });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    const user = seen.find((message) => message.role === "user");
    assert.ok(user, "model should receive the user message");
    assert.ok(Array.isArray(user.content), "user content should be parts array");
    const array = user.content as ContentPart[];
    assert.equal(array.length, 2);
    assert.equal(array[0].type, "text");
    assert.equal(array[1].type, "image_url");
    assert.equal((array[1] as { image_url: { url: string } }).image_url.url, PNG_DATA_URL);
  });

  it("resolves workspace-relative image paths to data URLs", async () => {
    const seen: ModelMessage[] = [];
    const capture: ModelClient = {
      name: "capture",
      isDemo: true,
      async complete(request) {
        seen.push(...request.messages);
        return { content: "ok", toolCalls: [] };
      },
    };
    const captureKernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model: capture,
      workspaceRoot: path.join(root, "workspace"),
      systemPrompt: "vision",
      maxSteps: 6,
      maxContextMessages: 40,
    });
    await fs.writeFile(
      path.join(root, "workspace", "shot.png"),
      Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
    );
    const id = session();
    const parts: ContentPart[] = [
      { type: "text", text: "看这张图" },
      { type: "image_url", image_url: { url: "shot.png" } },
    ];
    await captureKernel.startRun(id, "看这张图", { parts });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    const user = seen.find((message) => message.role === "user");
    assert.ok(user && Array.isArray(user.content));
    const array = user.content as ContentPart[];
    const image = array.find((part) => part.type === "image_url");
    assert.ok(image, "image part should survive");
    assert.ok(
      (image as { image_url: { url: string } }).image_url.url.startsWith("data:image/png;base64,"),
      "relative path should resolve to a data URL",
    );
  });

  it("rejects image paths that escape the workspace", async () => {
    const id = session();
    const parts: ContentPart[] = [
      { type: "image_url", image_url: { url: "../outside.png" } },
    ];
    await assert.rejects(
      kernel.startRun(id, "看", { parts }),
      (error: { code?: string; status?: number }) =>
        error.code === "image_path_outside_workspace" && error.status === 400,
    );
  });

  it("rejects malformed parts", async () => {
    const id = session();
    await assert.rejects(
      kernel.startRun(id, "看", { parts: [{ type: "video_url" } as unknown as ContentPart] }),
      (error: { code?: string }) => error.code === "bad_parts",
    );
  });

  it("persists parts and reads them back", async () => {
    const id = session();
    const parts: ContentPart[] = [
      { type: "text", text: "描述一下" },
      { type: "image_url", image_url: { url: PNG_DATA_URL } },
    ];
    await kernel.startRun(id, "描述一下", { parts });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    const user = store.listMessages(id).find((message) => message.role === "user");
    assert.ok(user?.parts, "parts should persist");
    assert.equal(user.parts.length, 2);
    assert.equal(user.parts[1].type, "image_url");
  });

  it("demo model declines to interpret images", async () => {
    const id = session();
    const parts: ContentPart[] = [
      { type: "text", text: "这张图里有什么？" },
      { type: "image_url", image_url: { url: PNG_DATA_URL } },
    ];
    await kernel.startRun(id, "这张图里有什么？", { parts });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    const assistant = store
      .listMessages(id)
      .find((message) => message.role === "assistant");
    assert.ok(assistant?.content.includes("演示模型不解释图像内容"));
  });

  it("counts image parts in the context token estimate", async () => {
    const id = session();
    const parts: ContentPart[] = [
      { type: "text", text: "看图" },
      { type: "image_url", image_url: { url: PNG_DATA_URL } },
    ];
    await kernel.startRun(id, "看图", { parts });
    await waitFor(() =>
      store.getSession(id)?.status === "idle" ? true : undefined,
    );
    const snapshot = kernel.contextSnapshot(id, 40);
    assert.ok(
      snapshot.breakdown.messageTokens >= 256,
      "image should cost at least IMAGE_TOKENS",
    );
  });
});
