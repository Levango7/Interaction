/**
 * A/B 评测（PR-022 第四刀：评测集验证收益的安全闸门）。
 *
 * 诚实边界：评测集的模型（FakeModel / ScriptedModel）都是**内容无关**的
 * —— 脚本模型按题目定序发工具调用，不读提示词。因此技能注入系统提示后
 * **不会改变这些模型的行为**。本模块能验证的是路线图「不允许无评测的
 * 自修改」所要求的两件事：
 *   1. 注入到位：候选技能确实进了模型上下文（脚本模型抓系统消息断言）；
 *   2. 零回归：注入技能后，判据通过 / 指纹 / 确定性指标与基线逐题一致。
 * 正向收益度量需要真实模型腿（评测集为确定性刻意不用真模型），留待后续。
 */
import { runInprocCase } from "./inproc-harness.mjs";
import { caseMetrics } from "./metrics.mjs";
import { evaluateExpect } from "./assertions.mjs";
import { caseFingerprint } from "./report.mjs";

function deltaRate(withSkill, baseline) {
  if (withSkill === null || baseline === null) return null;
  return Number((withSkill - baseline).toFixed(4));
}

function nonZero(value) {
  return value !== null && value !== 0;
}

/**
 * 对一道题跑 A/B：基线（无技能） vs 注入技能。
 * skills 为空数组时两臂等价（用于自检）。
 */
export async function runAB({ caseDef, skills }) {
  const baseline = await runInprocCase(caseDef);
  const withSkill = await runInprocCase({ ...caseDef, skills });

  const baselineMetrics = caseMetrics(baseline);
  const skillMetrics = caseMetrics(withSkill);
  const baselineExpect = evaluateExpect(caseDef.expect ?? {}, baseline);
  const skillExpect = evaluateExpect(caseDef.expect ?? {}, withSkill);

  const injected =
    skills.length > 0
      ? skills.every((skill) =>
          (withSkill.modelRequests ?? [])
            .map((request) => request.systemPrompt ?? "")
            .some((prompt) => prompt.includes(skill.prompt)),
        )
      : null;

  const delta = {
    steps: skillMetrics.steps - baselineMetrics.steps,
    toolCalls: skillMetrics.toolCalls - baselineMetrics.toolCalls,
    toolSucceeded: skillMetrics.toolSucceeded - baselineMetrics.toolSucceeded,
    toolFailed: skillMetrics.toolFailed - baselineMetrics.toolFailed,
    toolSuccessRate: deltaRate(
      skillMetrics.toolSuccessRate,
      baselineMetrics.toolSuccessRate,
    ),
    approvals: skillMetrics.approvals - baselineMetrics.approvals,
    approvalsRejected:
      skillMetrics.approvalsRejected - baselineMetrics.approvalsRejected,
    approvalRejectRate: deltaRate(
      skillMetrics.approvalRejectRate,
      baselineMetrics.approvalRejectRate,
    ),
  };

  const wrap = (observation, expect) => ({
    id: caseDef.id,
    status: "runnable",
    passed: expect.ok,
    failures: expect.failures,
    observation,
  });

  const baselineFp = caseFingerprint(wrap(baseline, baselineExpect));
  const skillFp = caseFingerprint(wrap(withSkill, skillExpect));

  const regression =
    skillExpect.ok !== baselineExpect.ok ||
    JSON.stringify(baselineFp) !== JSON.stringify(skillFp) ||
    Object.values(delta).some(nonZero);

  return {
    id: caseDef.id,
    model: caseDef.model,
    injected,
    regression,
    baselinePassed: baselineExpect.ok,
    withSkillPassed: skillExpect.ok,
    baselineFailures: baselineExpect.failures,
    withSkillFailures: skillExpect.failures,
    baseline: baselineMetrics,
    withSkill: skillMetrics,
    delta,
  };
}
