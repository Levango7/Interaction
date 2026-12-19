import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AgentStore } from "../src/store.js";
import { ScheduleRunner } from "../src/schedule.js";
import type { ScheduleRunnerKernel } from "../src/schedule.js";
import type { Schedule } from "../src/types.js";

const NOW = Date.now();

class FakeKernel implements ScheduleRunnerKernel {
  started: Array<{ sessionId: string; content: string }> = [];
  busy = new Set<string>();

  activeRunId(sessionId: string): string | null {
    return this.busy.has(sessionId) ? "run-busy" : null;
  }

  async startRun(sessionId: string, content: string): Promise<{ runId: string }> {
    this.started.push({ sessionId, content });
    return { runId: "run-" + String(this.started.length) };
  }
}

let tmpDir: string;
let dbPath: string;
let store: AgentStore;
let kernel: FakeKernel;
let sessionId: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "prism-sched-"));
  dbPath = path.join(tmpDir, "agent.db");
  store = new AgentStore(dbPath, tmpDir);
  kernel = new FakeKernel();
  const session = store.createSession({
    title: "定时会话",
    model: "fake",
    workspace: tmpDir,
  });
  sessionId = session.id;
});

afterEach(async () => {
  store.close();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

/** 以 lastFiredAt 为锚点构造一条计划（默认两分钟前到期）。 */
function makeSchedule(
  over: Partial<Schedule> & { cron: string },
  anchorMs = NOW - 120_000,
): Schedule {
  const schedule = store.createSchedule({
    sessionId: over.sessionId ?? sessionId,
    cron: over.cron,
    goal: over.goal ?? "定时目标",
    enabled: over.enabled ?? true,
  });
  store.markScheduleFired(schedule.id, anchorMs);
  return schedule;
}

describe("ScheduleRunner.scan", () => {
  it("到期计划触发 run 并标记 lastFiredAt", async () => {
    const schedule = makeSchedule({ cron: "* * * * *" });

    const runner = new ScheduleRunner({ store, kernel, now: () => NOW });
    const results = await runner.scan();

    assert.equal(results.length, 1);
    assert.equal(results[0]?.outcome, "fired");
    assert.equal(results[0]?.runId, "run-1");
    assert.equal(kernel.started.length, 1);
    assert.equal(kernel.started[0]?.sessionId, sessionId);
    assert.equal(kernel.started[0]?.content, "定时目标");
    const firedAt = store.getSchedule(schedule.id)?.lastFiredAt;
    assert.ok(typeof firedAt === "number");
    assert.ok(firedAt >= NOW && firedAt <= Date.now());
  });

  it("未到点的计划不触发（锚点为当下，下一分钟在未来）", async () => {
    makeSchedule({ cron: "* * * * *" }, NOW);

    const runner = new ScheduleRunner({ store, kernel, now: () => NOW });
    const results = await runner.scan();

    assert.equal(results.length, 0);
    assert.equal(kernel.started.length, 0);
  });

  it("已触发过的计划按锚点判断，本窗口内不重复触发", async () => {
    makeSchedule({ cron: "* * * * *" }, NOW);

    const runner = new ScheduleRunner({ store, kernel, now: () => NOW });
    const results = await runner.scan();

    assert.equal(results.length, 0);
    assert.equal(kernel.started.length, 0);
  });

  it("禁用的计划不参与扫描", async () => {
    makeSchedule({ cron: "* * * * *", enabled: false });

    const runner = new ScheduleRunner({ store, kernel, now: () => NOW });
    const results = await runner.scan();

    assert.equal(results.length, 0);
    assert.equal(kernel.started.length, 0);
  });

  it("会话不存在时如实跳过", async () => {
    makeSchedule({ cron: "* * * * *", sessionId: "missing-session" });

    const runner = new ScheduleRunner({ store, kernel, now: () => NOW });
    const results = await runner.scan();

    assert.equal(results.length, 1);
    assert.equal(results[0]?.outcome, "skipped");
    assert.equal(results[0]?.reason, "session_missing");
    assert.equal(kernel.started.length, 0);
  });

  it("会话正忙时如实跳过", async () => {
    makeSchedule({ cron: "* * * * *" });
    kernel.busy.add(sessionId);

    const runner = new ScheduleRunner({ store, kernel, now: () => NOW });
    const results = await runner.scan();

    assert.equal(results.length, 1);
    assert.equal(results[0]?.outcome, "skipped");
    assert.equal(results[0]?.reason, "session_busy");
    assert.equal(kernel.started.length, 0);
  });

  it("坏 cron 不拖垮整轮扫描", async () => {
    const bad = store.createSchedule({
      sessionId,
      cron: "not-a-cron",
      goal: "坏计划",
    });
    store.markScheduleFired(bad.id, NOW - 120_000);
    const good = makeSchedule({ cron: "* * * * *" });

    const runner = new ScheduleRunner({ store, kernel, now: () => NOW });
    const results = await runner.scan();

    assert.equal(results.length, 2);
    const badResult = results.find((r) => r.scheduleId === bad.id);
    assert.equal(badResult?.outcome, "skipped");
    assert.equal(badResult?.reason, "bad_cron");
    const goodResult = results.find((r) => r.scheduleId === good.id);
    assert.equal(goodResult?.outcome, "fired");
  });

  it("多计划混合到期/未到期/忙，只触发到期的", async () => {
    const due = makeSchedule({ cron: "* * * * *" });
    const future = makeSchedule({ cron: "* * * * *" }, NOW);
    const busy = makeSchedule({ cron: "* * * * *" });
    kernel.busy.add(sessionId);

    const runner = new ScheduleRunner({ store, kernel, now: () => NOW });
    const results = await runner.scan();

    assert.deepEqual(
      results.map((r) => r.scheduleId).sort(),
      [due.id, busy.id].sort(),
    );
    assert.ok(
      results.every((r) => r.scheduleId !== future.id),
      "未到期的计划不应出现",
    );
    const busyResult = results.find((r) => r.scheduleId === busy.id);
    assert.equal(busyResult?.outcome, "skipped");
    assert.equal(busyResult?.reason, "session_busy");
    assert.equal(kernel.started.length, 0);
  });
});

describe("AgentStore schedule CRUD", () => {
  it("create → get → list → update → delete 全链路", () => {
    const created = store.createSchedule({
      sessionId,
      cron: "0 9 * * 1-5",
      goal: "工作日上午九点",
    });
    assert.equal(created.enabled, true);
    assert.equal(created.lastFiredAt, null);
    assert.equal(store.getSchedule(created.id)?.id, created.id);

    const listed = store.listSchedules(sessionId);
    assert.ok(listed.some((s) => s.id === created.id));
    assert.ok(
      store.listSchedules("other").length === 0,
      "按会话过滤",
    );

    const updated = store.updateSchedule(created.id, {
      cron: "0 18 * * *",
      enabled: false,
      goal: "工作日傍晚六点",
    });
    assert.equal(updated?.cron, "0 18 * * *");
    assert.equal(updated?.enabled, false);
    assert.equal(updated?.goal, "工作日傍晚六点");
    assert.equal(updated?.lastFiredAt, null);
    assert.equal(
      store.getSchedule(created.id)?.enabled,
      false,
      "update 落库",
    );

    assert.equal(store.enabledSchedules().length, 0, "禁用后不进候选");

    store.deleteSchedule(created.id);
    assert.equal(store.getSchedule(created.id), undefined);
  });

  it("enabledSchedules 只返回启用的计划", () => {
    store.createSchedule({
      sessionId,
      cron: "* * * * *",
      goal: "启用",
      enabled: true,
    });
    store.createSchedule({
      sessionId,
      cron: "* * * * *",
      goal: "禁用",
      enabled: false,
    });
    assert.equal(store.enabledSchedules().length, 1);
  });

  it("markScheduleFired 更新 lastFiredAt", () => {
    const created = store.createSchedule({
      sessionId,
      cron: "* * * * *",
      goal: "触发标记",
    });
    const fired = NOW;
    store.markScheduleFired(created.id, fired);
    assert.equal(store.getSchedule(created.id)?.lastFiredAt, fired);
  });
});

describe("ScheduleRunner 生命周期", () => {
  it("start/stop 控制定时器，isRunning 反映状态", () => {
    const runner = new ScheduleRunner({
      store,
      kernel,
      intervalMs: 60_000,
      now: () => NOW,
    });
    assert.equal(runner.isRunning(), false);
    runner.start();
    assert.equal(runner.isRunning(), true);
    runner.stop();
    assert.equal(runner.isRunning(), false);
    runner.stop();
  });

  it("start 幂等（重复 start 不叠加定时器）", () => {
    const runner = new ScheduleRunner({
      store,
      kernel,
      intervalMs: 60_000,
      now: () => NOW,
    });
    runner.start();
    runner.start();
    runner.stop();
  });
});
