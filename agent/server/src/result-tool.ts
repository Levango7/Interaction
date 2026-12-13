import { z } from "zod";
import type { ToolDefinition } from "./types.js";

const readSchema = z.object({
  handle: z.string().min(1),
  offset: z.number().int().min(0).optional(),
  length: z.number().int().min(1).max(12_000).optional(),
});

/**
 * 工具结果回读 —— 上下文预算裁剪后的「读取入口」。
 *
 * 当某条工具结果被裁到 `maxToolResultChars` 以内时，送给模型的那一份会带
 * `__truncated.handle`。模型需要被裁掉的全文时，用这个工具按 handle 回读分段，
 * 而不是让内核把整份结果重新塞回上下文。
 */
export const toolResultReadTool: ToolDefinition = {
  name: "tool_result_read",
  description:
    "Read a slice of a truncated tool result by handle.",
  parameters: {
    type: "object",
    properties: {
      handle: {
        type: "string",
      },
      offset: {
        type: "number",
      },
      length: {
        type: "number",
      },
    },
    required: ["handle"],
    additionalProperties: false,
  },
  requiresApproval: false,
  readOnly: true,
  parse(input) {
    return readSchema.parse(input);
  },
  async invoke(input, ctx) {
    if (!ctx.readToolResult) {
      throw new Error("tool result readback is not available");
    }
    const handle = String(input.handle);
    const offset = typeof input.offset === "number" ? input.offset : 0;
    const length = typeof input.length === "number" ? input.length : 4_000;
    const slice = ctx.readToolResult(handle, offset, length);
    if (!slice) {
      throw new Error("tool result handle not found in this session");
    }
    return { content: JSON.stringify(slice, null, 2) };
  },
};
