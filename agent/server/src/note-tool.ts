import { z } from "zod";
import { ToolArgumentError } from "./path-safety.js";
import type { ToolDefinition } from "./types.js";

const noteAddSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(20000),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  category: z.string().max(80).optional(),
});

const noteSearchSchema = z.object({
  query: z.string().min(1).max(200),
  limit: z.number().int().min(1).max(20).optional(),
});

export const noteAddTool: ToolDefinition = {
  name: "note_add",
  description:
    "Add a note to the knowledge base (title, Markdown content, optional tags/category). Requires approval.",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string", description: "Note title" },
      content: { type: "string", description: "Markdown content" },
      tags: {
        type: "array",
        items: { type: "string" },
        description: "Optional tags",
      },
      category: {
        type: "string",
        description: "Optional category",
      },
    },
    required: ["title", "content"],
    additionalProperties: false,
  },
  requiresApproval: true,
  readOnly: false,
  parse(input) {
    return noteAddSchema.parse(input);
  },
  async invoke(input, ctx) {
    if (!ctx.addNote) {
      throw new ToolArgumentError("notes are not available");
    }
    const note = ctx.addNote({
      title: String(input.title),
      content: String(input.content),
      tags: Array.isArray(input.tags)
        ? input.tags.map(String)
        : undefined,
      category:
        typeof input.category === "string" ? input.category : undefined,
    });
    return {
      content: JSON.stringify(
        { ok: true, id: note.id, title: note.title },
        null,
        2,
      ),
    };
  },
};

export const noteSearchTool: ToolDefinition = {
  name: "note_search",
  description:
    "Search the knowledge base by keyword or paraphrase. Returns hits with a relevance score and their source (id/title/category). Read-only.",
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
    return noteSearchSchema.parse(input);
  },
  async invoke(input, ctx) {
    if (!ctx.searchNotes) {
      throw new ToolArgumentError("notes are not available");
    }
    const hits = ctx.searchNotes(String(input.query));
    const limit =
      typeof input.limit === "number"
        ? Math.min(20, Math.max(1, input.limit))
        : 8;
    return {
      content: JSON.stringify(
        {
          ok: true,
          count: hits.length,
          hits: hits.slice(0, limit).map((hit) => ({
            id: hit.id,
            title: hit.title,
            category: hit.category,
            score: hit.score,
            excerpt: hit.content.slice(0, 200),
          })),
        },
        null,
        2,
      ),
    };
  },
};

export const noteTools = [noteAddTool, noteSearchTool];
