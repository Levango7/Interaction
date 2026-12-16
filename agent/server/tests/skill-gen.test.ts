import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  proposeClusterSkillDrafts,
  proposeSkillDrafts,
  SKILL_DRAFT_MIN_COUNT,
} from "../src/skill-gen.js";
import { EventBus } from "../src/events.js";
import { AgentKernel } from "../src/kernel.js";
import { AgentStore } from "../src/store.js";
import { ToolRegistry } from "../src/tool-registry.js";
import type {
  FailureMode,
  FailureModeCluster,
  ModelClient,
  SkillDraft,
} from "../src/types.js";

function mode(
  toolName: string,
  errorCode: string,
  count: number,
  sessions = 1,
  first = 1000,
  last = 2000,
  exampleSessionId = "s1",
): FailureMode {
  return {
    toolName,
    errorCode,
    count,
    sessions,
    firstSeenAt: first,
    lastSeenAt: last,
    exampleSessionId,
  };
}

describe("proposeSkillDrafts (规则式生成器)", () => {
  it("低于阈值（默认 2 次）的失败模式不提议", () => {
    const drafts = proposeSkillDrafts([
      mode("workspace_read", "tool_failed", 1),
    ]);
    assert.deepEqual(drafts, []);
  });

  it("达到阈值的模式生成一条草稿，status=pending", () => {
    const drafts = proposeSkillDrafts([mode("workspace_read", "tool_failed", 3)], 2, 12345);
    assert.equal(drafts.length, 1);
    const draft = drafts[0] as SkillDraft;
    assert.equal(draft.name, "avoid-workspace-read-tool-failed");
    assert.equal(draft.status, "pending");
    assert.equal(draft.createdAt, 12345);
    assert.equal(draft.updatedAt, 12345);
    assert.deepEqual(draft.tools, ["workspace_read"]);
    assert.deepEqual(draft.sourceFailures, [
      { toolName: "workspace_read", errorCode: "tool_failed" },
    ]);
    assert.ok(draft.description.includes("workspace_read"));
    assert.ok(draft.description.includes("3"));
    assert.ok(draft.prompt.includes("workspace_read"));
  });

  it("按 count 降序、同次数按 toolName/errorCode 字典序（确定性）", () => {
    const drafts = proposeSkillDrafts(
      [
        mode("toolB", "err2", 5),
        mode("toolA", "err2", 5),
        mode("toolA", "err1", 5),
        mode("toolC", "err1", 9),
      ],
      2,
      0,
    );
    assert.deepEqual(
      drafts.map((d) => d.name),
      [
        "avoid-toolc-err1",
        "avoid-toola-err1",
        "avoid-toola-err2",
        "avoid-toolb-err2",
      ],
    );
  });

  it("触发词来自工具名与错误码的唯一 token（小写、去符号）", () => {
    const drafts = proposeSkillDrafts([mode("git-Commit", "AUTH_401", 2)]);
    assert.deepEqual((drafts[0] as SkillDraft).triggers, [
      "auth",
      "401",
      "git",
      "commit",
    ]);
  });

  it("自定义 minCount 生效", () => {
    const drafts = proposeSkillDrafts(
      [mode("a", "b", 2), mode("c", "d", 5)],
      5,
    );
    assert.deepEqual(drafts.map((d) => d.name), ["avoid-c-d"]);
  });

  it("SKILL_DRAFT_MIN_COUNT 默认阈值为 2", () => {
    assert.equal(SKILL_DRAFT_MIN_COUNT, 2);
  });

  it("重复调用结果一致（同 now 下输出相同）", () => {
    const modes = [mode("x", "y", 3), mode("x", "z", 3)];
    const a = proposeSkillDrafts(modes, 2, 999);
    const b = proposeSkillDrafts(modes, 2, 999);
    assert.deepEqual(a, b);
  });
});

describe("proposeClusterSkillDrafts (语义聚类生成器)", () => {
  function cluster(
    kind: string,
    count: number,
    toolNames: string[] = ["workspace_read"],
    exampleTool = toolNames[0] ?? "",
    exampleErrorCode = "tool_failed",
  ): FailureModeCluster {
    return {
      kind,
      count,
      toolCount: toolNames.length,
      toolNames: [...toolNames],
      sessions: 1,
      firstSeenAt: 1000,
      lastSeenAt: 2000,
      exampleTool,
      exampleErrorCode,
      exampleSessionId: "s1",
    };
  }

  it("低于阈值（默认 2 次）的簇不提议", () => {
    const drafts = proposeClusterSkillDrafts([
      cluster("permission", 1),
    ]);
    assert.deepEqual(drafts, []);
  });

  it("达到阈值的簇生成一条草稿，status=pending", () => {
    const drafts = proposeClusterSkillDrafts(
      [cluster("permission", 3)],
      2,
      12345,
    );
    assert.equal(drafts.length, 1);
    const draft = drafts[0] as SkillDraft;
    assert.equal(draft.name, "avoid-permission-cluster");
    assert.equal(draft.status, "pending");
    assert.equal(draft.createdAt, 12345);
    assert.equal(draft.updatedAt, 12345);
    assert.deepEqual(draft.tools, ["workspace_read"]);
    assert.deepEqual(draft.sourceFailures, [
      { toolName: "workspace_read", errorCode: "tool_failed" },
    ]);
    assert.ok(draft.description.includes("permission"));
    assert.ok(draft.description.includes("3"));
    assert.ok(draft.prompt.includes("权限"));
  });

  it("跨工具簇的 tools 覆盖全部工具", () => {
    const drafts = proposeClusterSkillDrafts([
      cluster("arguments", 4, ["workspace_read", "shell_run", "git_commit"]),
    ]);
    const draft = drafts[0] as SkillDraft;
    assert.deepEqual(draft.tools, [
      "workspace_read",
      "shell_run",
      "git_commit",
    ]);
  });

  it("按 count 降序、同次数按 kind 字典序（确定性）", () => {
    const drafts = proposeClusterSkillDrafts(
      [
        cluster("transient", 5),
        cluster("permission", 5),
        cluster("unknown", 9),
      ],
      2,
      0,
    );
    assert.deepEqual(
      drafts.map((d) => d.name),
      [
        "avoid-unknown-cluster",
        "avoid-permission-cluster",
        "avoid-transient-cluster",
      ],
    );
  });

  it("触发词来自类别与工具名 token（小写、去符号）", () => {
    const drafts = proposeClusterSkillDrafts([
      cluster("permission", 2, ["git-Commit"]),
    ]);
    assert.deepEqual((drafts[0] as SkillDraft).triggers, [
      "permission",
      "git",
      "commit",
    ]);
  });

  it("自定义 minCount 生效", () => {
    const drafts = proposeClusterSkillDrafts(
      [cluster("transient", 2), cluster("unknown", 5)],
      5,
    );
    assert.deepEqual(drafts.map((d) => d.name), ["avoid-unknown-cluster"]);
  });

  it("未知类别回落 unknown 指引", () => {
    const drafts = proposeClusterSkillDrafts([cluster("weird", 3)]);
    const draft = drafts[0] as SkillDraft;
    assert.equal(draft.name, "avoid-weird-cluster");
    assert.ok(draft.prompt.includes("未知"));
  });

  it("重复调用结果一致（同 now 下输出相同）", () => {
    const clusters = [
      cluster("arguments", 3, ["a_tool"]),
      cluster("arguments", 3, ["b_tool"]),
    ];
    const a = proposeClusterSkillDrafts(clusters, 2, 999);
    const b = proposeClusterSkillDrafts(clusters, 2, 999);
    assert.deepEqual(a, b);
  });
});

describe("AgentStore skill_drafts", () => {
  let tmpDir: string;
  let store: AgentStore;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "prism-skilldraft-"));
    store = new AgentStore(path.join(tmpDir, "agent.db"), tmpDir);
  });

  afterEach(async () => {
    store.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  function draft(input: Partial<SkillDraft> = {}): SkillDraft {
    return {
      name: "avoid-workspace-read-tool-failed",
      description: "d",
      prompt: "p",
      tools: ["workspace_read"],
      triggers: ["workspace_read"],
      status: "pending",
      sourceFailures: [{ toolName: "workspace_read", errorCode: "tool_failed" }],
      createdAt: 1000,
      updatedAt: 1000,
      ...input,
    };
  }

  it("add → list → get 往返", () => {
    const created = store.addSkillDraft(draft());
    assert.equal(created.name, draft().name);
    assert.equal(store.listSkillDrafts().length, 1);
    assert.equal(
      store.getSkillDraft(draft().name)?.status,
      "pending",
    );
  });

  it("listSkillDrafts 支持 status 过滤", () => {
    store.addSkillDraft(draft({ name: "a" }));
    store.addSkillDraft(draft({ name: "b" }));
    store.approveSkillDraft("a");
    assert.equal(store.listSkillDrafts("pending").length, 1);
    assert.equal(store.listSkillDrafts("approved").length, 1);
    assert.equal(store.listSkillDrafts("rejected").length, 0);
    assert.equal(store.listSkillDrafts().length, 2);
  });

  it("approve 写入 skills 表并标记 approved", () => {
    store.addSkillDraft(draft());
    const { skill, draft: resolved } = store.approveSkillDraft(
      "avoid-workspace-read-tool-failed",
    );
    assert.equal(skill.name, "avoid-workspace-read-tool-failed");
    assert.equal(resolved.status, "approved");
    assert.equal(store.listSkills().length, 1);
    assert.equal(
      store.listSkillDrafts("approved").length,
      1,
    );
  });

  it("approve 已决议草稿抛错（人审结论是终态）", () => {
    store.addSkillDraft(draft());
    store.approveSkillDraft("avoid-workspace-read-tool-failed");
    assert.throws(
      () => store.approveSkillDraft("avoid-workspace-read-tool-failed"),
      /already resolved/,
    );
  });

  it("reject 标记 rejected 且不写 skills 表", () => {
    store.addSkillDraft(draft());
    const rejected = store.rejectSkillDraft(
      "avoid-workspace-read-tool-failed",
    );
    assert.equal(rejected.status, "rejected");
    assert.equal(store.listSkills().length, 0);
  });

  it("delete 删除草稿", () => {
    store.addSkillDraft(draft());
    assert.equal(store.deleteSkillDraft("avoid-workspace-read-tool-failed"), true);
    assert.equal(store.getSkillDraft("avoid-workspace-read-tool-failed"), null);
    assert.equal(store.deleteSkillDraft("nope"), false);
  });

  it("pending 草稿被重新生成覆盖，approved/rejected 不被覆盖", () => {
    store.addSkillDraft(draft({ description: "old-pending" }));
    store.addSkillDraft(draft({ name: "keep-me", description: "approved" }));
    store.approveSkillDraft("keep-me");

    store.addSkillDraft(draft({ description: "new-pending" }));
    store.addSkillDraft(draft({ name: "keep-me", description: "try-overwrite" }));

    assert.equal(
      store.getSkillDraft("avoid-workspace-read-tool-failed")?.description,
      "new-pending",
    );
    assert.equal(store.getSkillDraft("keep-me")?.description, "approved");
  });
});

describe("kernel skill draft lifecycle", () => {
  let tmpDir: string;
  let store: AgentStore;
  let kernel: AgentKernel;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "prism-skilldraft-k-"));
    store = new AgentStore(path.join(tmpDir, "agent.db"), tmpDir);
    kernel = new AgentKernel({
      store,
      bus: new EventBus(),
      tools: new ToolRegistry(),
      model: {
        name: "fake",
        isDemo: true,
        async complete() {
          return { content: "", toolCalls: [] };
        },
      } as ModelClient,
      workspaceRoot: path.join(tmpDir, "workspace"),
      systemPrompt: "test",
      maxSteps: 3,
      maxContextMessages: 20,
    });
    await fs.mkdir(path.join(tmpDir, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  function recordFailure(toolName: string, errorCode: string, count: number): void {
    for (let i = 0; i < count; i += 1) {
      store.recordToolOutcome({
        toolCallId: `c-${toolName}-${errorCode}-${i}`,
        sessionId: "s1",
        runId: "r1",
        toolName,
        outcome: "error",
        errorCode,
      });
    }
  }

  it("proposeSkillDrafts 由失败模式生成 pending 草稿", () => {
    recordFailure("workspace_read", "tool_failed", 3);
    recordFailure("shell_run", "timeout", 1); // 低于阈值，不提议

    const drafts = kernel.proposeSkillDrafts();
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0]?.name, "avoid-workspace-read-tool-failed");
    assert.equal(drafts[0]?.status, "pending");
    assert.equal(kernel.listSkillDrafts().length, 1);
  });

  it("proposeSkillDrafts 不覆盖已 approve/reject 的草稿", () => {
    recordFailure("workspace_read", "tool_failed", 3);
    kernel.proposeSkillDrafts();
    kernel.approveSkillDraft("avoid-workspace-read-tool-failed");

    const again = kernel.proposeSkillDrafts();
    assert.deepEqual(again, []);
    assert.equal(kernel.listSkillDrafts("approved").length, 1);
  });

  function recordClusterFailure(
    toolName: string,
    errorCode: string,
    errorKind: string,
    count: number,
  ): void {
    for (let i = 0; i < count; i += 1) {
      store.recordToolOutcome({
        toolCallId: `k-${toolName}-${errorKind}-${i}`,
        sessionId: "s1",
        runId: "r1",
        toolName,
        outcome: "error",
        errorCode,
        errorKind,
      });
    }
  }

  it("proposeClusterSkillDrafts 由语义聚类生成跨工具草稿", () => {
    recordClusterFailure("workspace_read", "EACCES", "permission", 2);
    recordClusterFailure("shell_run", "EACCES", "permission", 2);

    const drafts = kernel.proposeClusterSkillDrafts();
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0]?.name, "avoid-permission-cluster");
    assert.deepEqual(drafts[0]?.tools, ["shell_run", "workspace_read"]);
    assert.equal(kernel.listSkillDrafts().length, 1);
  });

  it("proposeClusterSkillDrafts 不覆盖已 approve 的草稿", () => {
    recordClusterFailure("workspace_read", "not a file", "arguments", 3);
    kernel.proposeClusterSkillDrafts();
    kernel.approveSkillDraft("avoid-arguments-cluster");

    const again = kernel.proposeClusterSkillDrafts();
    assert.deepEqual(again, []);
    assert.equal(
      kernel.listSkillDrafts("approved").length,
      1,
    );
  });

  it("approve → reject → delete 生命周期", () => {
    recordFailure("workspace_read", "tool_failed", 2);
    kernel.proposeSkillDrafts();

    const { skill } = kernel.approveSkillDraft("avoid-workspace-read-tool-failed");
    assert.equal(skill.name, "avoid-workspace-read-tool-failed");

    recordFailure("git_commit", "auth_401", 2);
    kernel.proposeSkillDrafts();
    kernel.rejectSkillDraft("avoid-git-commit-auth-401");
    assert.equal(
      kernel.listSkillDrafts("rejected").length,
      1,
    );

    assert.equal(
      kernel.deleteSkillDraft("avoid-git-commit-auth-401"),
      true,
    );
    assert.equal(kernel.listSkillDrafts().length, 1); // 只剩 approved 那条
  });

  it("approve 后技能进入相关度召回", () => {
    recordFailure("workspace_read", "tool_failed", 2);
    kernel.proposeSkillDrafts();
    kernel.approveSkillDraft("avoid-workspace-read-tool-failed");
    assert.ok(
      kernel.listSkillDrafts("approved").length === 1,
    );
    assert.ok(
      store.relevantSkills("workspace_read 失败", 5).some(
        (s) => s.name === "avoid-workspace-read-tool-failed",
      ),
    );
  });
});
