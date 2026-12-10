import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RunScheduler } from "../src/scheduler.js";

describe("RunScheduler", () => {
  it("slot 有空时立即 start", () => {
    const scheduler = new RunScheduler(2);
    const started: string[] = [];
    assert.equal(
      scheduler.submit({
        id: "r1",
        priority: 0,
        enqueuedAt: 1,
        start: () => started.push("r1"),
      }),
      true,
    );
    assert.deepEqual(started, ["r1"]);
    assert.equal(scheduler.activeCount(), 1);
    assert.equal(scheduler.pendingCount(), 0);
  });

  it("超出并发上限进排队，release 后按序起", () => {
    const scheduler = new RunScheduler(1);
    const started: string[] = [];
    scheduler.submit({
      id: "r1",
      priority: 0,
      enqueuedAt: 1,
      start: () => started.push("r1"),
    });
    scheduler.submit({
      id: "r2",
      priority: 0,
      enqueuedAt: 2,
      start: () => started.push("r2"),
    });
    assert.deepEqual(started, ["r1"]);
    assert.equal(scheduler.pendingCount(), 1);

    scheduler.release("r1");
    assert.deepEqual(started, ["r1", "r2"]);
    assert.equal(scheduler.activeCount(), 1);
    assert.equal(scheduler.pendingCount(), 0);
  });

  it("优先级高者先起，同优先级 FIFO", () => {
    const scheduler = new RunScheduler(1);
    const started: string[] = [];
    scheduler.submit({
      id: "low",
      priority: 1,
      enqueuedAt: 1,
      start: () => started.push("low"),
    });
    scheduler.submit({
      id: "high",
      priority: 10,
      enqueuedAt: 2,
      start: () => started.push("high"),
    });
    scheduler.submit({
      id: "mid",
      priority: 10,
      enqueuedAt: 3,
      start: () => started.push("mid"),
    });
    assert.deepEqual(started, ["low"]);
    scheduler.release("low");
    assert.deepEqual(started, ["low", "high"]);
    scheduler.release("high");
    assert.deepEqual(started, ["low", "high", "mid"]);
  });

  it("release 未知 id 返回 false", () => {
    const scheduler = new RunScheduler(1);
    assert.equal(scheduler.release("nope"), false);
  });

  it("cancelPending 只移除排队中的 run", () => {
    const scheduler = new RunScheduler(1);
    const started: string[] = [];
    scheduler.submit({
      id: "r1",
      priority: 0,
      enqueuedAt: 1,
      start: () => started.push("r1"),
    });
    scheduler.submit({
      id: "r2",
      priority: 0,
      enqueuedAt: 2,
      start: () => started.push("r2"),
    });
    assert.equal(scheduler.cancelPending("r2"), true);
    assert.equal(scheduler.pendingCount(), 0);
    assert.equal(scheduler.cancelPending("r2"), false);
    assert.equal(scheduler.cancelPending("r1"), false);
  });

  it("重复 submit 同一 id 被拒", () => {
    const scheduler = new RunScheduler(2);
    let count = 0;
    const start = () => {
      count += 1;
    };
    assert.equal(
      scheduler.submit({ id: "r1", priority: 0, enqueuedAt: 1, start }),
      true,
    );
    assert.equal(
      scheduler.submit({ id: "r1", priority: 0, enqueuedAt: 2, start }),
      false,
    );
    assert.equal(count, 1);
  });
});
