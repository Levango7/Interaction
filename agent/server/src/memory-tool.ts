import { z } from "zod";
import { ToolArgumentError } from "./path-safety.js";
import type { ToolDefinition } from "./types.js";

const rememberSchema = z.object({
  text: z.string().min(1).max(500),
  scope: z.enum(["session", "project", "global"]).optional(),
});

const recallSchema = z.object({
  query: z.string().min(1).max(200),
  limit: z.number().int().min(1).max(20).optional(),
});

const forgetSchema = z.object({
  id: z.string().min(1).max(80),
});

/** scope 解析由内核做（需要 sessionId / projectId），工具只透传语义值。 */
export const rememberTool: ToolDefinition = {
  name: "remember",
  description:
    "Write a user fact, preference or decision into working memory so later conversations can recall it (e.g. 'prefers concise replies', 'this week focuses on v2 launch'). Requires approval.",
  parameters: {
    type: "object",
    properties: {
      text: { type: "string", description: "The fact to remember, one sentence" },
      scope: {
        type: "string",
        enum: ["session", "project", "global"],
        description:
          "session = this conversation only; project = this project; global = across all sessions",
      },
    },
    required: ["text"],
    additionalProperties: false,
  },
  requiresApproval: true,
  readOnly: false,
  parse(input) {
    return rememberSchema.parse(input);
  },
  async invoke(input, ctx) {
    if (!ctx.remember) {
      throw new ToolArgumentError("memory is not available");
    }
    const memory = ctx.remember(
      String(input.text),
      typeof input.scope === "string" ? input.scope : undefined,
    );
    return {
      content: JSON.stringify(
        { ok: true, id: memory.id, scope: memory.scope },
        null,
        2,
      ),
    };
  },
};

export const recallTool: ToolDefinition = {
  name: "recall",
  description:
    "Search working memory by keyword before answering anything about the user's preferences or past decisions. Returns hits with their scope and timestamp (出处).",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Search keywords" },
      limit: { type: "number", description: "Max hits (default 8)" },
    },
    required: ["query"],
    additionalProperties: false,
  },
  requiresApproval: false,
  readOnly: true,
  parse(input) {
    return recallSchema.parse(input);
  },
  async invoke(input, ctx) {
    if (!ctx.recall) {
      throw new ToolArgumentError("memory is not available");
    }
    const limit =
      typeof input.limit === "number" ? Math.min(20, Math.max(1, input.limit)) : 8;
    const hits = ctx.recall(String(input.query)).slice(0, limit);
    return {
      content: JSON.stringify(
        {
          ok: true,
          count: hits.length,
          hits: hits.map((hit) => ({
            id: hit.id,
            scope: hit.scope,
            text: hit.text,
            updatedAt: hit.updatedAt,
          })),
        },
        null,
        2,
      ),
    };
  },
};

export const forgetTool: ToolDefinition = {
  name: "forget",
  description:
    "Delete one working-memory entry by its id (as returned by recall). Takes effect immediately. Requires approval.",
  parameters: {
    type: "object",
    properties: {
      id: { type: "string", description: "Memory id from recall" },
    },
    required: ["id"],
    additionalProperties: false,
  },
  requiresApproval: true,
  readOnly: false,
  parse(input) {
    return forgetSchema.parse(input);
  },
  async invoke(input, ctx) {
    if (!ctx.forget) {
      throw new ToolArgumentError("memory is not available");
    }
    const deleted = ctx.forget(String(input.id));
    if (!deleted) {
      throw new ToolArgumentError("memory not found: " + String(input.id));
    }
    return { content: JSON.stringify({ ok: true, id: String(input.id) }, null, 2) };
  },
};

export const memoryTools = [rememberTool, recallTool, forgetTool];
