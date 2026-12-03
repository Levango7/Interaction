import { z } from "zod";
import type { PlanStep, ToolDefinition } from "./types.js";

const planSchema = z.object({
  steps: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        status: z.enum(["pending", "running", "done", "failed"]).optional(),
        note: z.string().max(300).optional(),
      }),
    )
    .max(20),
});

export const planTool: ToolDefinition = {
  name: "plan_set",
  description:
    "Replace the visible task plan for this session. Use it to show the user what you are about to do.",
  parameters: {
    type: "object",
    properties: {
      steps: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            status: {
              type: "string",
              enum: ["pending", "running", "done", "failed"],
            },
            note: { type: "string" },
          },
          required: ["title"],
          additionalProperties: false,
        },
      },
    },
    required: ["steps"],
    additionalProperties: false,
  },
  requiresApproval: false,
  readOnly: true,
  parse(input) {
    return planSchema.parse(input);
  },
  async invoke(input, ctx) {
    const incoming = Array.isArray(input.steps) ? input.steps : [];
    const steps: PlanStep[] = incoming.map((raw, index) => {
      const step = raw as Record<string, unknown>;
      return {
        id: "step-" + String(index + 1),
        title: String(step.title),
        status: (step.status as PlanStep["status"] | undefined) ?? "pending",
        ...(step.note ? { note: String(step.note) } : {}),
      };
    });
    ctx.updatePlan(steps);
    return {
      content: JSON.stringify({ ok: true, steps: steps.length }, null, 2),
    };
  },
};
