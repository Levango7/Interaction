import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ToolRegistry } from "../src/tool-registry.js";
import type { PlanStep, ToolContext } from "../src/types.js";

function context(holder: { steps: PlanStep[] }): ToolContext {
  return {
    sessionId: "s1",
    workspaceRoot: path.join(os.tmpdir(), "prism-plan-test"),
    signal: new AbortController().signal,
    updatePlan(steps) {
      holder.steps = steps;
    },
    getPlan() {
      return holder.steps.map((step) => ({ ...step }));
    },
  };
}

describe("plan_set / complete_step", () => {
  it("step id 按标题稳定生成，重排后不变", async () => {
    const registry = new ToolRegistry();
    const holder = { steps: [] as PlanStep[] };
    const ctx = context(holder);

    await registry.dispatch(
      "plan_set",
      { steps: [{ title: "写代码" }, { title: "跑测试" }] },
      ctx,
    );
    const first = Object.fromEntries(
      holder.steps.map((step) => [step.title, step.id]),
    );
    assert.match(String(first["写代码"]), /^step-[0-9a-f]{8}$/);

    await registry.dispatch(
      "plan_set",
      { steps: [{ title: "跑测试" }, { title: "写代码" }] },
      ctx,
    );
    assert.deepEqual(
      holder.steps.map((step) => step.id),
      [first["跑测试"], first["写代码"]],
      "重排后每个标题对应的 id 不应变化",
    );
  });

  it("显式 id 优先，重复标题追加序号避免冲突", async () => {
    const registry = new ToolRegistry();
    const holder = { steps: [] as PlanStep[] };
    const ctx = context(holder);

    await registry.dispatch(
      "plan_set",
      {
        steps: [
          { id: "custom-a", title: "同名" },
          { title: "同名" },
        ],
      },
      ctx,
    );
    assert.equal(holder.steps[0]?.id, "custom-a");
    assert.match(String(holder.steps[1]?.id), /^step-[0-9a-f]{8}$/);
    assert.notEqual(holder.steps[0]?.id, holder.steps[1]?.id);
  });

  it("dependsOn 未完成时不能把后续步骤标 done", async () => {
    const registry = new ToolRegistry();
    const holder = { steps: [] as PlanStep[] };
    const ctx = context(holder);

    await registry.dispatch(
      "plan_set",
      { steps: [{ title: "读配置" }, { title: "改配置" }] },
      ctx,
    );
    const [first, second] = holder.steps;
    assert.ok(first && second);

    await registry.dispatch(
      "plan_set",
      {
        steps: [
          { id: first.id, title: first.title },
          { id: second.id, title: second.title, dependsOn: [first.id] },
        ],
      },
      ctx,
    );
    assert.deepEqual(holder.steps[1]?.dependsOn, [first.id]);

    const blocked = await registry.dispatch(
      "complete_step",
      { id: second.id, status: "done" },
      ctx,
    );
    assert.equal(blocked.isError, true);
    assert.match(blocked.content, /dependencies unfinished/);

    const firstDone = await registry.dispatch(
      "complete_step",
      { id: first.id, status: "done" },
      ctx,
    );
    assert.notEqual(firstDone.isError, true);
    assert.equal(holder.steps[0]?.status, "done");

    const secondDone = await registry.dispatch(
      "complete_step",
      { id: second.id, status: "done", note: "ok" },
      ctx,
    );
    assert.notEqual(secondDone.isError, true);
    assert.equal(holder.steps[1]?.status, "done");
    assert.equal(holder.steps[1]?.note, "ok");
  });

  it("plan_set 不能跳过依赖直接标 done", async () => {
    const registry = new ToolRegistry();
    const holder = { steps: [] as PlanStep[] };
    const result = await registry.dispatch(
      "plan_set",
      {
        steps: [
          { id: "a", title: "读配置", status: "pending" },
          { id: "b", title: "改配置", status: "done", dependsOn: ["a"] },
        ],
      },
      context(holder),
    );
    assert.equal(result.isError, true);
    assert.match(result.content, /unfinished dependencies/);
    assert.equal(holder.steps.length, 0, "被拒绝的计划不应落库");
  });

  it("未知 step id 会失败而不是静默新建", async () => {
    const registry = new ToolRegistry();
    const holder = { steps: [] as PlanStep[] };
    const result = await registry.dispatch(
      "complete_step",
      { id: "step-missing", status: "done" },
      context(holder),
    );
    assert.equal(result.isError, true);
    assert.match(result.content, /not found/);
  });

  it("plan_set 拒绝循环依赖（直接与多节点）且不落库", async () => {
    const registry = new ToolRegistry();
    const holder = { steps: [] as PlanStep[] };
    const direct = await registry.dispatch(
      "plan_set",
      {
        steps: [
          { id: "a", title: "A", dependsOn: ["b"] },
          { id: "b", title: "B", dependsOn: ["a"] },
        ],
      },
      context(holder),
    );
    assert.equal(direct.isError, true);
    assert.match(direct.content, /cycle/);
    assert.equal(holder.steps.length, 0, "循环计划不应落库");

    const multi = await registry.dispatch(
      "plan_set",
      {
        steps: [
          { id: "a", title: "A", dependsOn: ["c"] },
          { id: "b", title: "B", dependsOn: ["a"] },
          { id: "c", title: "C", dependsOn: ["b"] },
        ],
      },
      context(holder),
    );
    assert.equal(multi.isError, true);
    assert.match(multi.content, /cycle/);
    assert.match(multi.content, /a -> c -> b -> a/);
    assert.equal(holder.steps.length, 0, "多节点循环计划不应落库");
  });

  it("plan_set 合法依赖 DAG 仍可保存并按依赖顺序完成", async () => {
    const registry = new ToolRegistry();
    const holder = { steps: [] as PlanStep[] };
    const ctx = context(holder);
    const saved = await registry.dispatch(
      "plan_set",
      {
        steps: [
          { id: "a", title: "A" },
          { id: "b", title: "B", dependsOn: ["a"] },
          { id: "c", title: "C", dependsOn: ["a", "b"] },
        ],
      },
      ctx,
    );
    assert.notEqual(saved.isError, true);
    assert.equal(holder.steps.length, 3);
    assert.deepEqual(holder.steps[2]?.dependsOn, ["a", "b"]);

    const blocked = await registry.dispatch(
      "complete_step",
      { id: "c", status: "done" },
      ctx,
    );
    assert.equal(blocked.isError, true);
    assert.match(blocked.content, /dependencies unfinished/);

    for (const id of ["a", "b", "c"]) {
      const step = await registry.dispatch(
        "complete_step",
        { id, status: "done" },
        ctx,
      );
      assert.notEqual(step.isError, true);
    }
    assert.deepEqual(
      holder.steps.map((step) => step.status),
      ["done", "done", "done"],
    );
  });
});
