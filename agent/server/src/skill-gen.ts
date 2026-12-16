import type { FailureMode, FailureModeCluster, SkillDraft } from "./types.js";

/** 生成草稿的最低失败次数阈值（低于此值视为偶发，不提议）。 */
export const SKILL_DRAFT_MIN_COUNT = 2;

function sanitizeToken(text: string): string {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function draftName(toolName: string, errorCode: string): string {
  const tool = sanitizeToken(toolName);
  const code = sanitizeToken(errorCode);
  return "avoid-" + tool + "-" + code;
}

function draftTriggers(toolName: string, errorCode: string): string[] {
  const tokens = new Set<string>();
  for (const part of errorCode.split(/[^a-zA-Z0-9]+/)) {
    if (part) tokens.add(part.toLowerCase());
  }
  for (const part of toolName.split(/[^a-zA-Z0-9]+/)) {
    if (part) tokens.add(part.toLowerCase());
  }
  return [...tokens];
}

function clusterName(kind: string): string {
  return "avoid-" + sanitizeToken(kind) + "-cluster";
}

/** 按语义类别给通用规避指引（跨工具复用的同一类失败）。 */
const CLUSTER_PROMPTS: Record<string, string> = {
  permission:
    "遇到权限类失败时，先核验当前模式与审批状态（只读模式、敏感操作审批、路径权限），再决定重试或改用替代路径，避免重复触发同一类拒绝。",
  arguments:
    "遇到参数类失败时，先核验参数类型、必填项与目标文件/目录的存在性，再调用工具，避免同一参数错误反复出现。",
  transient:
    "遇到瞬时类失败时，采用有限次重试并带退避，避免在瞬时故障上重复放大调用。",
};

const UNKNOWN_CLUSTER_PROMPT =
  "遇到未知类失败时，先记录工具原始返回并核验前置条件，再决定是否重试，避免盲目重复触发。";

function clusterPrompt(kind: string): string {
  return CLUSTER_PROMPTS[kind] ?? UNKNOWN_CLUSTER_PROMPT;
}

function clusterTriggers(kind: string, toolNames: string[]): string[] {
  const tokens = new Set<string>();
  for (const part of kind.split(/[^a-zA-Z0-9]+/)) {
    if (part) tokens.add(part.toLowerCase());
  }
  for (const toolName of toolNames) {
    for (const part of toolName.split(/[^a-zA-Z0-9]+/)) {
      if (part) tokens.add(part.toLowerCase());
    }
  }
  return [...tokens];
}

/**
 * 把失败模式聚类映射成技能草稿（规则式、确定性，不调用模型）。
 * 只对 count >= minCount 的模式提议；输出按 count 降序、同次数按
 * toolName / errorCode 字典序，保证多次调用结果一致。
 *
 * 草稿仅作「提议」：是否生效由人工 approve 决定（见 store.approveSkillDraft）。
 */
export function proposeSkillDrafts(
  failureModes: FailureMode[],
  minCount: number = SKILL_DRAFT_MIN_COUNT,
  now: number = Date.now(),
): SkillDraft[] {
  return failureModes
    .filter((mode) => mode.count >= minCount)
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.toolName.localeCompare(b.toolName) ||
        a.errorCode.localeCompare(b.errorCode),
    )
    .map((mode) => ({
      name: draftName(mode.toolName, mode.errorCode),
      description:
        "自动生成：规避 " +
        mode.toolName +
        " 的 " +
        mode.errorCode +
        " 失败（已见 " +
        String(mode.count) +
        " 次）",
      prompt:
        "使用 " +
        mode.toolName +
        " 时若遇到 " +
        mode.errorCode +
        "，先核验参数与前置条件再重试，避免重复触发同一失败。",
      tools: [mode.toolName],
      triggers: draftTriggers(mode.toolName, mode.errorCode),
      status: "pending" as const,
      sourceFailures: [{ toolName: mode.toolName, errorCode: mode.errorCode }],
      createdAt: now,
      updatedAt: now,
    }));
}

/**
 * 把语义聚类（跨工具的同类失败）映射成一条跨工具技能草稿
 * （规则式、确定性，不调用模型）。
 * 只对 count >= minCount 的簇提议；输出按 count 降序、同次数按
 * kind 字典序，保证多次调用结果一致。
 *
 * 与 `proposeSkillDrafts`（工具名 × 错误码粒度）并存：一个语义簇
 * 覆盖多个工具的同类失败，生成一条草稿；工具级草稿仍由
 * `proposeSkillDrafts` 负责。草稿仅作「提议」：是否生效由人工
 * approve 决定（见 store.approveSkillDraft）。
 */
export function proposeClusterSkillDrafts(
  clusters: FailureModeCluster[],
  minCount: number = SKILL_DRAFT_MIN_COUNT,
  now: number = Date.now(),
): SkillDraft[] {
  return clusters
    .filter((cluster) => cluster.count >= minCount)
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind))
    .map((cluster) => ({
      name: clusterName(cluster.kind),
      description:
        "自动生成：规避 " +
        cluster.kind +
        " 类失败（跨 " +
        String(cluster.toolCount) +
        " 个工具，已见 " +
        String(cluster.count) +
        " 次）",
      prompt: clusterPrompt(cluster.kind),
      tools: [...cluster.toolNames],
      triggers: clusterTriggers(cluster.kind, cluster.toolNames),
      status: "pending" as const,
      sourceFailures: [
        {
          toolName: cluster.exampleTool,
          errorCode: cluster.exampleErrorCode,
        },
      ],
      createdAt: now,
      updatedAt: now,
    }));
}
