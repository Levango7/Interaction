import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CronError,
  cronValidationError,
  nextCronTime,
  parseCron,
} from "../src/cron.js";

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0); // 2026-01-01T00:00:00Z（周四）

describe("cron 解析", () => {
  it("解析 5 字段表达式并归位到各字段", () => {
    const c = parseCron("*/5 9 1 * *");
    assert.deepEqual(c.mins, [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
    assert.deepEqual(c.hours, [9]);
    assert.deepEqual(c.doms, [1]);
    assert.deepEqual(c.months, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    assert.deepEqual(c.dows, [7, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("周日 0 归一为 7", () => {
    const c = parseCron("0 0 * * 0");
    assert.deepEqual(c.dows, [7]);
  });

  it("周日 7 保持为 7", () => {
    const c = parseCron("0 0 * * 7");
    assert.deepEqual(c.dows, [7]);
  });

  it("区间与步长组合 a-b/n", () => {
    const c = parseCron("0 0 1-15/3 * *");
    assert.deepEqual(c.doms, [1, 4, 7, 10, 13]);
  });

  it("逗号组合", () => {
    const c = parseCron("0 6,18 * * *");
    assert.deepEqual(c.hours, [6, 18]);
  });

  it("字段数量不是 5 时报错", () => {
    assert.throws(() => parseCron("0 9 31 2"), CronError);
    assert.throws(() => parseCron("0 9 31 2 * *"), CronError);
  });

  it("不支持的宏（L/W/#/?/@daily）报错", () => {
    assert.throws(() => parseCron("0 9 L * *"), CronError);
    assert.throws(() => parseCron("0 9 * * 1#2"), CronError);
    assert.throws(() => parseCron("@daily"), CronError);
  });

  it("取值越界报错", () => {
    assert.throws(() => parseCron("60 * * * *"), CronError);
    assert.throws(() => parseCron("* 24 * * *"), CronError);
    assert.throws(() => parseCron("* * 32 * *"), CronError);
    assert.throws(() => parseCron("* * * 13 *"), CronError);
    assert.throws(() => parseCron("* * * * 8"), CronError);
  });

  it("区间上界小于下界报错", () => {
    assert.throws(() => parseCron("0 9 15-1 * *"), CronError);
  });

  it("步长必须 >= 1", () => {
    assert.throws(() => parseCron("*/0 * * * *"), CronError);
  });

  it("空片段报错", () => {
    assert.throws(() => parseCron("* *  , * *"), CronError);
  });

  it("cronValidationError：合法返回 null，非法返回错误文本", () => {
    assert.equal(cronValidationError("0 9 * * *"), null);
    assert.ok(cronValidationError("60 * * * *"));
  });
});

describe("nextCronTime", () => {
  it("整点触发：次日/当日的 09:00", () => {
    assert.equal(nextCronTime("0 9 * * *", T0), Date.UTC(2026, 0, 1, 9, 0, 0));
  });

  it("结果严格大于基准（同一分钟不算）", () => {
    const at = Date.UTC(2026, 0, 1, 9, 0, 0);
    assert.equal(nextCronTime("0 9 * * *", at), Date.UTC(2026, 0, 2, 9, 0, 0));
  });

  it("每分触发：返回下一个分钟边界", () => {
    assert.equal(
      nextCronTime("* * * * *", T0),
      Date.UTC(2026, 0, 1, 0, 1, 0),
    );
  });

  it("按周触发：下一个周一 09:00", () => {
    // 2026-01-01 是周四；下一个周一是 01-05。
    assert.equal(
      nextCronTime("0 9 * * 1", T0),
      Date.UTC(2026, 0, 5, 9, 0, 0),
    );
  });

  it("按日触发：每月 1 号 09:00", () => {
    assert.equal(
      nextCronTime("0 9 1 * *", T0),
      Date.UTC(2026, 0, 1, 9, 0, 0),
    );
  });

  it("日与周都受限时任一命中即可（Vixie 规则）", () => {
    // 1 号或周一：01-01 是周四但日=1 命中 → 当天 09:00。
    assert.equal(
      nextCronTime("0 9 1 * 1", T0),
      Date.UTC(2026, 0, 1, 9, 0, 0),
    );
  });

  it("日受限、周为 * 时由日决定", () => {
    // 每月 1 号；01-01 命中 → 当天。
    assert.equal(
      nextCronTime("0 9 1 * *", T0),
      Date.UTC(2026, 0, 1, 9, 0, 0),
    );
  });

  it("周受限、日为 * 时由周决定", () => {
    // 每周一；01-01 周四 → 下一个周一 01-05。
    assert.equal(
      nextCronTime("0 9 * * 1", T0),
      Date.UTC(2026, 0, 5, 9, 0, 0),
    );
  });

  it("每月 31 号：1 月有 31 号，当天命中", () => {
    assert.equal(
      nextCronTime("0 9 31 * *", T0),
      Date.UTC(2026, 0, 31, 9, 0, 0),
    );
  });

  it("跨年搜索：2 月 29 号在 2026 无解，找到 2028 闰年", () => {
    assert.equal(
      nextCronTime("0 9 29 2 *", T0),
      Date.UTC(2028, 1, 29, 9, 0, 0),
    );
  });

  it("永不存在的日期（2 月 31 号）返回 null", () => {
    assert.equal(nextCronTime("0 9 31 2 *", T0), null);
  });

  it("接受 Date 或 epoch ms 两种基准", () => {
    assert.equal(
      nextCronTime("0 9 * * *", new Date(T0)),
      Date.UTC(2026, 0, 1, 9, 0, 0),
    );
  });

  it("4 年内找不到返回 null（搜索上界）", () => {
    // 2 月 30 日不存在，4 年窗口内无解。
    assert.equal(nextCronTime("0 9 30 2 *", T0), null);
  });
});
