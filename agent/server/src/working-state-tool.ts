import { z } from "zod";
import type { ToolDefinition } from "./types.js";

const stateSchema = z.object({
  goal: z.string().max(300).optional(),
  decisions: z.array(z.string().min(1).max(200)).max(5).optional(),
  files: z.array(z.string().min(1).max(240)).max(5).optional(),
  commands: z.array(z.string().min(1).max(200)).max(5).optional(),
  dead_ends: z.array(z.string().min(1).max(200)).max(3).optional(),
  next_steps: z.array(z.string().min(1).max(200)).max(5).optional(),
});

/**
 * 长程工作状态工具（Bunny working-state ledger 的 Prism 版）。
 *
 * 与 plan_set 的区别：
 * - plan 是「步骤状态机」，回答“做到第几步”；
 * - working state 是「当前已知事实」，回答“目标、已定决策、动过哪些文件、
 *   试过哪些死路、下一步是什么”。它跨 run 持久，内核每轮注入。
 *
 * 只写会话状态，不碰工作区，因此 readOnly=true、不需要审批。
 */
export const workingStateTool: ToolDefinition = {
  name: "state_update",
  description:
    "Record durable working state for this session: goal, decisions, touched files, commands, dead ends, next steps. " +
    "Use it after a meaningful decision, a failed approach, or when the next step changes. Keep each item short. " +
    "This is session state, not a workspace change; it needs no approval.",
  parameters: {
    type: "object",
    properties: {
      goal: { type: "string", description: "Current task goal (max 300 chars)" },
      decisions: {
        type: "array",
        items: { type: "string" },
        description: "Decisions made and why (append, max 5 per call)",
      },
      files: {
        type: "array",
        items: { type: "string" },
        description: "Files touched or important (append, max 5 per call)",
      },
      commands: {
        type: "array",
        items: { type: "string" },
        description: "Commands/checks that worked (append, max 5 per call)",
      },
      dead_ends: {
        type: "array",
        items: { type: "string" },
        description: "Approaches that failed; do not retry (append, max 3 per call)",
      },
      next_steps: {
        type: "array",
        items: { type: "string" },
        description: "Replace the next-step list (max 5)",
      },
    },
    additionalProperties: false,
  },
  requiresApproval: false,
  readOnly: true,
  parse(input) {
    return stateSchema.parse(input);
  },
  async invoke(input, ctx) {
    if (!ctx.updateWorkingState) {
      throw new Error("working state is not available");
    }
    const parsed = stateSchema.parse(input);
    const state = ctx.updateWorkingState({
      ...(parsed.goal ? { goal: parsed.goal } : {}),
      ...(parsed.decisions ? { addDecisions: parsed.decisions } : {}),
      ...(parsed.files ? { addFiles: parsed.files } : {}),
      ...(parsed.commands ? { addCommands: parsed.commands } : {}),
      ...(parsed.dead_ends ? { addDeadEnds: parsed.dead_ends } : {}),
      ...(parsed.next_steps ? { setNextSteps: parsed.next_steps } : {}),
    });
    return { content: JSON.stringify({ ok: true, state }, null, 2) };
  },
};
