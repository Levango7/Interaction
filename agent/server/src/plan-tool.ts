import { createHash } from "node:crypto";
import { z } from "zod";
import { ToolArgumentError } from "./path-safety.js";
import type { PlanStep, ToolDefinition } from "./types.js";

const planSchema = z.object({
  steps: z
    .array(
      z.object({
        id: z.string().min(1).max(80).optional(),
        title: z.string().min(1).max(160),
        status: z.enum(["pending", "running", "done", "failed"]).optional(),
        note: z.string().max(300).optional(),
        dependsOn: z.array(z.string().min(1).max(80)).max(20).optional(),
      }),
    )
    .max(20),
});

function stableStepId(title: string): string {
  return (
    "step-" + createHash("sha256").update(title).digest("hex").slice(0, 8)
  );
}

export const planTool: ToolDefinition = {
  name: "plan_set",
  description:
    "Replace the visible task plan for this session. Steps get stable ids (supplied id or title hash); dependsOn references other step ids. Use complete_step to update one step without resending the whole plan.",
  parameters: {
    type: "object",
    properties: {
      steps: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "Stable step id (optional)" },
            title: { type: "string" },
            status: {
              type: "string",
              enum: ["pending", "running", "done", "failed"],
            },
            note: { type: "string" },
            dependsOn: {
              type: "array",
              items: { type: "string" },
              description: "Step ids that must be done first",
            },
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
    const used = new Set<string>();
    const prepared = incoming.map((raw) => {
      const step = raw as Record<string, unknown>;
      const title = String(step.title);
      const requested =
        typeof step.id === "string" && step.id.trim() ? step.id.trim() : "";
      const base = requested || stableStepId(title);
      let id = base;
      let suffix = 2;
      while (used.has(id)) {
        id = base + "-" + String(suffix);
        suffix += 1;
      }
      used.add(id);
      return {
        id,
        title,
        status: (step.status as PlanStep["status"] | undefined) ?? "pending",
        note: step.note ? String(step.note) : undefined,
        dependsOn: Array.isArray(step.dependsOn)
          ? step.dependsOn.map(String)
          : [],
      };
    });
    const steps: PlanStep[] = prepared.map((step) => {
      const dependsOn = step.dependsOn.filter(
        (dependency) => dependency !== step.id && used.has(dependency),
      );
      return {
        id: step.id,
        title: step.title,
        status: step.status,
        ...(step.note ? { note: step.note } : {}),
        ...(dependsOn.length ? { dependsOn } : {}),
      };
    });
    // 与 complete_step 同一套依赖规则：plan_set 不能成为「跳过依赖直接标 done」的后门。
    for (const step of steps) {
      if (step.status !== "done" || !step.dependsOn?.length) continue;
      const unfinished = step.dependsOn.filter(
        (dependency) =>
          steps.find((item) => item.id === dependency)?.status !== "done",
      );
      if (unfinished.length > 0) {
        throw new ToolArgumentError(
          "plan step " +
            step.id +
            " marked done with unfinished dependencies: " +
            unfinished.join(", "),
        );
      }
    }
    ctx.updatePlan(steps);
    return {
      content: JSON.stringify(
        { ok: true, steps: steps.length, ids: steps.map((step) => step.id) },
        null,
        2,
      ),
    };
  },
};

const completeStepSchema = z.object({
  id: z.string().min(1).max(80),
  status: z.enum(["pending", "running", "done", "failed"]),
  note: z.string().max(300).optional(),
});

export const completeStepTool: ToolDefinition = {
  name: "complete_step",
  description:
    "Update one plan step by its stable id (status and optional note). Marking a step done is rejected while its dependsOn steps are not done. Read-only with respect to the workspace.",
  parameters: {
    type: "object",
    properties: {
      id: { type: "string", description: "Stable step id from plan_set" },
      status: {
        type: "string",
        enum: ["pending", "running", "done", "failed"],
      },
      note: { type: "string" },
    },
    required: ["id", "status"],
    additionalProperties: false,
  },
  requiresApproval: false,
  readOnly: true,
  parse(input) {
    return completeStepSchema.parse(input);
  },
  async invoke(input, ctx) {
    if (!ctx.getPlan) {
      throw new ToolArgumentError("plan is not available");
    }
    const steps = ctx.getPlan();
    const id = String(input.id);
    const step = steps.find((item) => item.id === id);
    if (!step) {
      throw new ToolArgumentError("plan step not found: " + id);
    }
    const status = String(input.status) as PlanStep["status"];
    if (status === "done") {
      const unfinished = (step.dependsOn ?? []).filter((dependency) => {
        const target = steps.find((item) => item.id === dependency);
        return !target || target.status !== "done";
      });
      if (unfinished.length > 0) {
        throw new ToolArgumentError(
          "dependencies unfinished: " + unfinished.join(", "),
        );
      }
    }
    step.status = status;
    if (input.note) step.note = String(input.note);
    ctx.updatePlan(steps);
    return {
      content: JSON.stringify({ ok: true, step }, null, 2),
    };
  },
};
