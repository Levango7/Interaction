import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AgentStore } from "../src/store.js";

describe("数据备份导出（store.exportBackup）", () => {
  let root: string;
  let store: AgentStore;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-export-"));
    store = new AgentStore(path.join(root, "agent.db"));
    await fs.mkdir(path.join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("导出用户数据快照：会话/消息/任务/记忆/笔记/技能/定时/工作状态，且不含凭据或密钥字段", () => {
    const session = store.createSession({
      model: "fake",
      workspace: path.join(root, "workspace"),
      title: "备份会话",
    });
    const message = store.addMessage({
      sessionId: session.id,
      role: "user",
      content: "把这份内容备份出来",
    });
    const task = store.createTask({
      projectId: session.projectId,
      workspaceId: session.workspaceId,
      title: "备份任务",
      sessionId: session.id,
    });
    const memory = store.addMemory({ scope: "global", text: "用户偏好：中文回复" });
    const note = store.addNote({
      title: "发布流程",
      content: "先跑测试再打 tag",
      tags: ["发布"],
      category: "运维",
    });
    store.addSkill({
      name: "safe-read",
      description: "先读后改",
      prompt: "写入前先读取目标文件",
    });
    store.createSchedule({
      sessionId: session.id,
      cron: "0 9 * * *",
      goal: "每日巡检",
    });
    store.updateWorkingState(session.id, {
      goal: "完成备份",
      addDecisions: ["保留全部会话"],
    });

    const backup = store.exportBackup();
    assert.equal(backup.schemaVersion, 1);
    assert.equal(typeof backup.exportedAt, "number");
    assert.ok(backup.sessions.some((item) => item.id === session.id));
    assert.ok(backup.messages.some((item) => item.id === message.id));
    assert.ok(backup.tasks.some((item) => item.id === task.id));
    assert.ok(backup.memories.some((item) => item.id === memory.id));
    assert.ok(backup.notes.some((item) => item.id === note.id));
    assert.ok(backup.skills.some((item) => item.name === "safe-read"));
    assert.ok(backup.schedules.some((item) => item.sessionId === session.id));
    assert.ok(
      backup.workingStates.some(
        (item) => item.sessionId === session.id && item.goal === "完成备份",
      ),
    );
    assert.equal(backup.truncated.messages, false);
    assert.equal(backup.truncated.memories, false);
    assert.equal(backup.truncated.notes, false);
    assert.equal(typeof backup.usage.modelCalls, "number");

    const serialized = JSON.stringify(backup);
    for (const forbidden of ["apiKey", "api_key", "password", "secret", "git-tokens"]) {
      assert.equal(
        serialized.includes(forbidden),
        false,
        "导出不应包含凭据字段：" + forbidden,
      );
    }
    assert.equal("events" in backup, false, "不导出事件流");
    assert.equal("approvals" in backup, false, "不导出审批记录");
  });
});
