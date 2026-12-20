import { describe, expect, it } from "vitest";
import { cronValidationError, nextCronTime, parseCron } from "../src/lib/cron.js";

describe("cron 客户端解析与下次触发预览", () => {
  it("解析 5 字段并统一周日 0/7", () => {
    const spec = parseCron("0 9 * * 1-5");
    expect(spec.mins).toEqual([0]);
    expect(spec.hours).toEqual([9]);
    expect(spec.dows).toEqual([1, 2, 3, 4, 5]);
    expect(parseCron("0 9 * * 0").dows).toEqual([7]);
    expect(parseCron("0 9 * * 7").dows).toEqual([7]);
  });

  it("nextCronTime 严格晚于 from，且按 UTC 字段匹配", () => {
    const from = Date.UTC(2026, 11, 21, 9, 0, 0);
    const next = nextCronTime("0 9 * * *", from);
    expect(next).toBe(Date.UTC(2026, 11, 22, 9, 0, 0));
    const weekday = nextCronTime("0 9 * * 1-5", Date.UTC(2026, 11, 25, 10, 0, 0));
    expect(weekday).not.toBeNull();
    const date = new Date(weekday as number);
    expect(date.getUTCDay()).toBe(1);
    expect(date.getUTCHours()).toBe(9);
  });

  it("非法表达式给出错误；不存在的时间返回 null", () => {
    expect(cronValidationError("0 9 * *")).toContain("恰好 5 个字段");
    expect(cronValidationError("60 9 * * *")).toContain("取值越界");
    expect(cronValidationError("0 9 * * 1-5")).toBeNull();
    expect(nextCronTime("0 9 31 2 *", Date.UTC(2026, 0, 1))).toBeNull();
  });
});
