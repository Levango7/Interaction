import { createHash } from "node:crypto";
import { z } from "zod";
import { ToolArgumentError } from "./path-safety.js";
import type {
  PlanStep,
  PlanStepEvidence,
  ToolContext,
  ToolDefinition,
} from "./types.js";

const evidenceIdsSchema = z.array(z.string().min(1).max(120)).max(8);

const planSchema = z.object({
  steps: z
    .array(
      z.object({
        id: z.string().min(1).max(80).optional(),
        title: z.string().min(1).max(160),
        status: z.enum(["pending", "running", "done", "failed"]).optional(),
        note: z.string().max(300).optional(),
        dependsOn: z.array(z.string().min(1).max(80)).max(20).optional(),
        doneWhen: z.string().max(240).optional(),
        evidence: evidenceIdsSchema.optional(),
      }),
    )
    .max(20),
});

/**
 * 把模型给的 evidence tool_call_id 列表解析为证据条目。
 * 未提供返回 undefined（由内核按最近成功工具调用自动绑定）；
 * 提供了就必须每个 id 都是本会话里成功的工具调用，否则整条调用失败。
 */
function resolveEvidence(
  raw: unknown,
  ctx: ToolContext,
): PlanStepEvidence[] | undefined {
  if (raw === undefined) return undefined;
  const ids = evidenceIdsSchema.parse(raw);
  if (ids.length === 0) return [];
  if (!ctx.lookupToolEvidence) {
    throw new ToolArgumentError("evidence verification is not available");
  }
  const resolved: PlanStepEvidence[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const entry = ctx.lookupToolEvidence(id);
    if (!entry) {
      throw new ToolArgumentError(
        "unknown or unsuccessful evidence tool call: " + id,
      );
    }
    resolved.push(entry);
  }
  return resolved;
}

function stableStepId(title: string): string {
  return (
    "step-" + createHash("sha256").update(title).digest("hex").slice(0, 8)
  );
}

/**
 * 拒绝依赖成环的计划：环里的步骤永远无法满足 dependsOn，
 * 会在 savePlan 之前失败，不留下死锁计划。
 */
function assertAcyclicPlan(steps: PlanStep[]): void {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const state = new Map<string, 0 | 1 | 2>();
  const path: string[] = [];
  const visit = (id: string): void => {
    const current = state.get(id) ?? 0;
    if (current === 2) return;
    if (current === 1) {
      const start = path.indexOf(id);
      const cycle = [
        ...(start >= 0 ? path.slice(start) : []),
        id,
      ];
      throw new ToolArgumentError(
        "plan dependencies contain a cycle: " + cycle.join(" -> "),
      );
    }
    state.set(id, 1);
    path.push(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) {
      visit(dependency);
    }
    path.pop();
    state.set(id, 2);
  };
  for (const step of steps) visit(step.id);
}

export const planTool: ToolDefinition = {
  name: "plan_set",
  description:
    "Replace the session plan. Steps get stable ids (explicit id or title hash). Use complete_step for single-step updates.",
  parameters: {
    type: "object",
    properties: {
      steps: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            title: { type: "string" },
            status: {
              type: "string",
              enum: ["pending", "running", "done", "failed"],
            },
            note: { type: "string" },
            dependsOn: {
              type: "array",
              items: { type: "string" },
            },
            doneWhen: {
              type: "string",
              description:
                "Concrete observable completion condition for this step (max 240 chars).",
            },
            evidence: {
              type: "array",
              items: { type: "string" },
              description:
                "Successful tool_call_ids from this session that prove the step (required in spirit for done steps).",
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
    const existingById = new Map(
      (ctx.getPlan?.() ?? []).map((step) => [step.id, step]),
    );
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
      const evidence = resolveEvidence(step.evidence, ctx);
      const status = (step.status as PlanStep["status"] | undefined) ?? "pending";
      const rawDoneWhen =
        typeof step.doneWhen === "string" ? step.doneWhen.trim() : "";
      /* plan_set 重发同一 id 且没写 doneWhen 时，沿用之前声明的完成条件。 */
      const doneWhen = rawDoneWhen || existingById.get(id)?.doneWhen || "";
      return {
        id,
        title,
        status,
        note: step.note ? String(step.note) : undefined,
        dependsOn: Array.isArray(step.dependsOn)
          ? step.dependsOn.map(String)
          : [],
        doneWhen,
        evidence,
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
        ...(step.doneWhen ? { doneWhen: step.doneWhen } : {}),
        ...(step.status === "done" && step.evidence?.length
          ? { evidence: step.evidence }
          : {}),
      };
    });
    assertAcyclicPlan(steps);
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
  doneWhen: z.string().max(240).optional(),
  evidence: evidenceIdsSchema.optional(),
});

export const completeStepTool: ToolDefinition = {
  name: "complete_step",
  description:
    "Update one plan step by id (status/note/doneWhen). done requires all dependsOn done. When marking done, pass evidence: tool_call_ids from this session's successful tool calls that prove the step; keep the step's doneWhen acceptance condition concrete.",
  parameters: {
    type: "object",
    properties: {
      id: { type: "string", description: "Stable step id from plan_set" },
      status: {
        type: "string",
        enum: ["pending", "running", "done", "failed"],
      },
      note: { type: "string" },
      doneWhen: {
        type: "string",
        description:
          "Concrete observable completion condition for this step (max 240 chars); setting it here overrides plan_set.",
      },
      evidence: {
        type: "array",
        items: { type: "string" },
        description:
          "Successful tool_call_ids from this session that prove the step; omitted → kernel binds the latest successful call(s).",
      },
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
    const evidence = resolveEvidence(input.evidence, ctx);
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
      if (evidence && evidence.length > 0) {
        step.evidence = evidence;
        delete step.evidenceMissing;
      }
    } else {
      /* 离 done 的步骤：旧证据不再适用，由下一次 done 重新绑定。 */
      delete step.evidence;
      delete step.evidenceMissing;
    }
    step.status = status;
    if (input.note) step.note = String(input.note);
    if (input.doneWhen !== undefined) {
      const doneWhen = String(input.doneWhen).trim();
      if (doneWhen) step.doneWhen = doneWhen;
      else delete step.doneWhen;
    }
    ctx.updatePlan(steps);
    return {
      content: JSON.stringify({ ok: true, step }, null, 2),
    };
  },
};
