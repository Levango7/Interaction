import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AgentStore } from "../src/store.js";

let root: string;
let store: AgentStore;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-skill-"));
  store = new AgentStore(path.join(root, "agent.db"));
});

afterEach(async () => {
  store.close();
  await fs.rm(root, { recursive: true, force: true });
});

describe("skills", () => {
  it("addSkill 写入、listSkills 读出、upsert 覆盖", () => {
    store.addSkill({
      name: "周报生成",
      description: "按本周已完成任务生成周报",
      prompt: "先列本周 done 任务，再汇总成一段。",
      tools: ["list_tasks"],
      triggers: ["周报", "weekly"],
    });
    const skills = store.listSkills();
    assert.equal(skills.length, 1);
    assert.equal(skills[0].name, "周报生成");
    assert.deepEqual(skills[0].triggers, ["周报", "weekly"]);

    store.addSkill({
      name: "周报生成",
      description: "更新版",
      prompt: "新版做法",
      triggers: ["周报"],
    });
    assert.equal(store.listSkills().length, 1);
    assert.equal(store.listSkills()[0].description, "更新版");
  });

  it("relevantSkills 按触发词相关度排序", () => {
    store.addSkill({
      name: "周报生成",
      description: "周报",
      prompt: "做法A",
      triggers: ["周报", "weekly"],
    });
    store.addSkill({
      name: "复习提醒",
      description: "SM-2 复习",
      prompt: "做法B",
      triggers: ["复习", "复习提醒"],
    });
    const hits = store.relevantSkills("帮我生成本周周报", 6);
    assert.ok(hits.length >= 1);
    assert.equal(hits[0].name, "周报生成");
  });

  it("无关文本不命中技能", () => {
    store.addSkill({
      name: "周报生成",
      description: "周报",
      prompt: "做法A",
      triggers: ["周报"],
    });
    const hits = store.relevantSkills("完全无关的查询", 6);
    assert.equal(hits.length, 0);
  });
});
