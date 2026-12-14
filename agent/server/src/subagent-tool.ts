import { z } from "zod";
import { ToolArgumentError } from "./path-safety.js";
import type { ToolDefinition } from "./types.js";

const MAX_PARALLEL_AGENTS = 3;
const DEFAULT_SUB_STEPS = 12;
const MAX_SUB_STEPS = 24;

const spawnAgentSchema = z.object({
  name: z.string().min(1).max(40).optional(),
  role: z.string().min(1).max(200).optional(),
  goal: z.string().min(1).max(500),
  tools: z.array(z.string().min(1).max(40)).max(20).optional(),
  maxSteps: z.number().int().min(1).max(MAX_SUB_STEPS).optional(),
});

const spawnParallelSchema = z.object({
  agents: z
    .array(
      z.object({
        name: z.string().min(1).max(40).optional(),
        role: z.string().min(1).max(200).optional(),
        goal: z.string().min(1).max(500),
      }),
    )
    .min(1)
    .max(MAX_PARALLEL_AGENTS),
});

/**
 * 派生一个子代理完成单一子目标。
 * 子 run 与父 run 同进程、不同上下文（隔离）；**子代理始终只读**：
 * 写工具、shell、MCP 等需要审批的能力不会下发给子代理，写操作必须回到
 * 父 run 逐次审批。深度 1（子代理不能再派生）。
 */
export const spawnAgentTool: ToolDefinition = {
  name: "spawn_agent",
  description:
    "Spawn one read-only sub-agent for a single sub-goal; isolated context; returns its report. Requires approval; the sub-agent cannot write or run commands.",
  parameters: {
    type: "object",
    properties: {
      name: { type: "string" },
      role: { type: "string" },
      goal: { type: "string" },
      tools: {
        type: "array",
        items: { type: "string" },
      },
      maxSteps: { type: "number" },
    },
    required: ["goal"],
    additionalProperties: false,
  },
  requiresApproval: true,
  readOnly: false,
  parse(input) {
    return spawnAgentSchema.parse(input);
  },
  async invoke(input, ctx) {
    if (!ctx.spawnSubagent) {
      throw new ToolArgumentError("subagent is not available");
    }
    const report = await ctx.spawnSubagent({
      name: typeof input.name === "string" ? input.name : undefined,
      role: typeof input.role === "string" ? input.role : undefined,
      goal: String(input.goal),
      tools: Array.isArray(input.tools)
        ? input.tools.map(String)
        : undefined,
      maxSteps:
        typeof input.maxSteps === "number"
          ? Math.min(MAX_SUB_STEPS, Math.max(1, input.maxSteps))
          : DEFAULT_SUB_STEPS,
      readOnly: true,
    });
    return {
      content: JSON.stringify(
        { ok: true, name: report.name, report: report.report },
        null,
        2,
      ),
    };
  },
};

/**
 * 并行派生多个只读子代理做侦查。
 * 写工具被强制剥离；并发上限默认 3；全部完成后合并报告。
 */
export const spawnAgentsParallelTool: ToolDefinition = {
  name: "spawn_agents_parallel",
  description:
    "Spawn up to 3 read-only sub-agents in parallel; merged report. Read-only.",
  parameters: {
    type: "object",
    properties: {
      agents: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            role: { type: "string" },
            goal: { type: "string" },
          },
          required: ["goal"],
          additionalProperties: false,
        },
      },
    },
    required: ["agents"],
    additionalProperties: false,
  },
  requiresApproval: false,
  readOnly: true,
  parse(input) {
    return spawnParallelSchema.parse(input);
  },
  async invoke(input, ctx) {
    if (!ctx.spawnSubagent) {
      throw new ToolArgumentError("subagent is not available");
    }
    const agents = Array.isArray(input.agents) ? input.agents : [];
    const reports = await Promise.all(
      agents.map((agent) => {
        const spec = agent as Record<string, unknown>;
        return ctx.spawnSubagent!({
          name: typeof spec.name === "string" ? spec.name : undefined,
          role: typeof spec.role === "string" ? spec.role : undefined,
          goal: String(spec.goal),
          readOnly: true,
          maxSteps: DEFAULT_SUB_STEPS,
        });
      }),
    );
    const merged = reports
      .map(
        (report) =>
          "## " + (report.name || "sub-agent") + "\n" + report.report,
      )
      .join("\n\n");
    return {
      content: JSON.stringify(
        { ok: true, count: reports.length, report: merged },
        null,
        2,
      ),
    };
  },
};

export const subagentTools = [
  spawnAgentTool,
  spawnAgentsParallelTool,
];
