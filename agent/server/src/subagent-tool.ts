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
 * 子 run 与父 run 同进程、不同上下文（隔离）；
 * 写工具授权策略默认继承父 run；深度 1（子代理不能再派生）。
 */
export const spawnAgentTool: ToolDefinition = {
  name: "spawn_agent",
  description:
    "Spawn one sub-agent to complete a single sub-goal with isolated context and tools. The sub-agent runs to completion and returns its report to you. Requires approval.",
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "Sub-agent name (human-readable)" },
      role: { type: "string", description: "Role injected into the sub-agent system prompt" },
      goal: { type: "string", description: "The sub-goal, one sentence stating what to do and what report to return" },
      tools: {
        type: "array",
        items: { type: "string" },
        description: "Optional tool whitelist (default read-only set; write tools must be explicitly listed)",
      },
      maxSteps: { type: "number", description: "Step budget (default 12, cap 24)" },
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
      readOnly: false,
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
    "Spawn up to 3 read-only sub-agents in parallel for reconnaissance. Write tools are forcibly stripped. Returns a merged report. Read-only.",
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
        description: "1 to 3 sub-agents",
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
