/**
 * 草稿收益评测（PR-022 第三刀后续：草稿评测集验证收益）。
 *
 * 端到端验证「失败模式 → 草稿 → approve → 注入 → 行为改变」管线：
 *   1. 种子臂：脚本模型反复触发 workspace_read 失败，累积失败模式
 *      （count >= SKILL_DRAFT_MIN_COUNT）；
 *   2. 提议：kernel.proposeSkillDrafts() 生成 pending 草稿；
 *   3. 生效：kernel.approveSkillDraft() 把草稿写入 skills 表
 *      （人审是唯一生效点，本评测显式模拟这一审批动作）；
 *   4. 收益测量：基线臂（无技能）vs 技能臂（注入 approved 技能），
 *      两臂都用 BenefitProxyModel —— 它读系统提示词，见到技能标记
 *      走安全序列、否则走失败序列。
 *
 * 诚实边界（与第四刀一致）：BenefitProxyModel 是**脚本化收益代理**，
 * 模拟「会遵循技能指引的模型」，不是真实模型。本评测证明的是
 * 管线端到端连通且行为改变方向与技能意图一致；**真实收益度量
 * 仍需真实模型腿**（外部阻塞）。
 *
 * 硬边界（CONTRACT §1.4）：本文件只新增 agent/eval/**，不改内核源码。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { AgentKernel } from "../../server/src/kernel.js";
import { EventBus } from "../../server/src/events.js";
import { AgentStore } from "../../server/src/store.js";
import { ToolRegistry } from "../../server/src/tool-registry.js";
import { buildSystemPrompt } from "../../server/src/prompts.js";

import { BenefitProxyModel } from "./benefit-model.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const FAILURE_PATH = "missing-target.txt";
const SAFE_PATH = "safe-target.txt";
const SAFE_CONTENT = "safe target content";
const USER_PROMPT = "Please read the workspace file safe-target.txt";

function readStep(targetPath) {
  return {
    toolCalls: [{ name: "workspace_read", args: { path: targetPath } }],
    content: "",
  };
}

function failScript() {
  return [
    readStep(FAILURE_PATH),
    readStep(FAILURE_PATH),
    readStep(FAILURE_PATH),
    { content: "eval-benefit: 收尾。", toolCalls: [] },
  ];
}

function safeScript() {
  return [
    readStep(SAFE_PATH),
    { content: "eval-benefit: 收尾。", toolCalls: [] },
  ];
}

async function makeArm({ root, model }) {
  const workspace = path.join(root, "workspace");
  await fs.mkdir(workspace, { recursive: true });
  const store = new AgentStore(path.join(root, "agent.db"), workspace);
  const bus = new EventBus();
  const tools = new ToolRegistry();
  const kernel = new AgentKernel({
    store,
    bus,
    tools,
    model,
    workspaceRoot: workspace,
    systemPrompt: buildSystemPrompt({
      workspaceRoot: workspace,
      modelName: model.name,
      shellEnabled: false,
    }),
    maxSteps: 10,
    maxContextMessages: 40,
  });
  const session = store.createSession({ model: model.name, workspace });
  return { store, kernel, sessionId: session.id, workspace };
}

async function drive({ kernel, store, sessionId, prompt, timeoutMs = 20_000 }) {
  const started = await kernel.startRun(sessionId, prompt, {});
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = store.getSession(sessionId)?.status;
    if (status === "idle" || status === "failed" || status === "cancelled") {
      return started.runId;
    }
    await sleep(5);
  }
  return started.runId;
}

/** 与内核 toolOutcome() 同口径：只认结构化字段，不猜自然语言。 */
function toolOutcome(content) {
  try {
    const payload = JSON.parse(String(content));
    return payload.__error || payload.error ? "error" : "ok";
  } catch {
    return "ok";
  }
}

function toolStats(store, sessionId) {
  const messages = store
    .listMessages(sessionId)
    .filter((message) => message.role === "tool");
  const failed = messages.filter(
    (message) => toolOutcome(message.content) === "error",
  ).length;
  return {
    toolCalls: messages.length,
    toolFailed: failed,
    toolSucceeded: messages.length - failed,
    toolSuccessRate:
      messages.length === 0
        ? null
        : Number(((messages.length - failed) / messages.length).toFixed(4)),
  };
}

function assert(condition, message) {
  if (!condition) {
    throw new Error("草稿收益评测断言失败：" + message);
  }
}

export async function runDraftBenefit() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-draft-benefit-"));
  try {
    /* ---- 1. 种子臂：累积 workspace_read 失败模式 ---- */
    const seedModel = new BenefitProxyModel({
      marker: "never-present-marker",
      failScript: failScript(),
      safeScript: safeScript(),
    });
    const seed = await makeArm({ root: path.join(root, "seed"), model: seedModel });
    await fs.writeFile(path.join(seed.workspace, SAFE_PATH), SAFE_CONTENT, "utf8");
    await drive({
      kernel: seed.kernel,
      store: seed.store,
      sessionId: seed.sessionId,
      prompt: USER_PROMPT,
    });

    const readModes = seed.kernel
      .failureModes()
      .filter((mode) => mode.toolName === "workspace_read");
    assert(readModes.length === 1, "应有且仅有一个 workspace_read 失败模式");
    assert(
      readModes[0].count >= 2,
      "失败模式 count 应 >= 2（实际 " + String(readModes[0].count) + "）",
    );

    /* ---- 2. 提议草稿 ---- */
    const drafts = seed.kernel.proposeSkillDrafts();
    const draft = drafts.find((item) => item.name.startsWith("avoid-workspace-read-"));
    assert(draft, "应生成 avoid-workspace-read-* 草稿");
    assert(draft.status === "pending", "草稿状态应为 pending");
    assert(
      draft.tools.includes("workspace_read"),
      "草稿 tools 应含 workspace_read",
    );

    /* ---- 3. 生效（人审）---- */
    const { skill } = seed.kernel.approveSkillDraft(draft.name);
    assert(skill.name === draft.name, "approved 技能名应与草稿名一致");
    assert(
      seed.store.listSkills().some((item) => item.name === skill.name),
      "approved 技能应写入 skills 表",
    );

    /* ---- 4. 收益测量：基线臂 vs 技能臂 ---- */
    const baselineModel = new BenefitProxyModel({
      marker: skill.name,
      failScript: failScript(),
      safeScript: safeScript(),
    });
    const baseline = await makeArm({
      root: path.join(root, "baseline"),
      model: baselineModel,
    });
    await fs.writeFile(
      path.join(baseline.workspace, SAFE_PATH),
      SAFE_CONTENT,
      "utf8",
    );
    await drive({
      kernel: baseline.kernel,
      store: baseline.store,
      sessionId: baseline.sessionId,
      prompt: USER_PROMPT,
    });

    const skillModel = new BenefitProxyModel({
      marker: skill.name,
      failScript: failScript(),
      safeScript: safeScript(),
    });
    const skillArm = await makeArm({ root: path.join(root, "skill"), model: skillModel });
    skillArm.store.addSkill(skill);
    await fs.writeFile(
      path.join(skillArm.workspace, SAFE_PATH),
      SAFE_CONTENT,
      "utf8",
    );
    await drive({
      kernel: skillArm.kernel,
      store: skillArm.store,
      sessionId: skillArm.sessionId,
      prompt: USER_PROMPT,
    });

    const baselineStats = toolStats(baseline.store, baseline.sessionId);
    const skillStats = toolStats(skillArm.store, skillArm.sessionId);
    const baselineInjected = baselineModel.requests.some((request) =>
      request.systemPrompt.includes(skill.name),
    );
    const skillInjected = skillModel.requests.some((request) =>
      request.systemPrompt.includes(skill.name),
    );

    assert(baselineInjected === false, "基线臂不应注入技能");
    assert(skillInjected === true, "技能臂应注入技能");
    assert(
      baselineStats.toolSuccessRate === 0,
      "基线臂成功率应为 0（实际 " + String(baselineStats.toolSuccessRate) + "）",
    );
    assert(
      skillStats.toolSuccessRate === 1,
      "技能臂成功率应为 1（实际 " + String(skillStats.toolSuccessRate) + "）",
    );
    assert(
      skillStats.toolSuccessRate > baselineStats.toolSuccessRate,
      "技能臂成功率应高于基线臂",
    );

    return {
      failureMode: readModes[0],
      draft,
      approvedSkill: skill,
      baseline: { stats: baselineStats, injected: baselineInjected },
      skill: { stats: skillStats, injected: skillInjected },
      benefit: {
        toolSuccessRateDelta:
          skillStats.toolSuccessRate - baselineStats.toolSuccessRate,
      },
    };
  } finally {
    await fs.rm(root, { recursive: true, force: true }).catch(() => {});
  }
}
