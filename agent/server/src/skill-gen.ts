import type { FailureMode, SkillDraft } from "./types.js";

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
