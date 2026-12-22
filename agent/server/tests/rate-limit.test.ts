import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RateLimiter } from "../src/rate-limit.js";

describe("RateLimiter", () => {
  it("窗口内放行到上限，超过后拒绝并给 retryAfter；窗口翻页后恢复", () => {
    let now = 1_000;
    const limiter = new RateLimiter({
      maxRequests: 2,
      windowMs: 10_000,
      now: () => now,
    });

    assert.equal(limiter.check("a").allowed, true);
    const second = limiter.check("a");
    assert.equal(second.allowed, true);
    assert.equal(second.remaining, 0);

    const blocked = limiter.check("a");
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
    assert.equal(blocked.retryAfterSeconds, 10);

    now += 4_500;
    const stillBlocked = limiter.check("a");
    assert.equal(stillBlocked.allowed, false);
    assert.equal(stillBlocked.retryAfterSeconds, 6);

    now += 5_500;
    assert.equal(limiter.check("a").allowed, true);
  });

  it("不同 key 互不影响", () => {
    const limiter = new RateLimiter({
      maxRequests: 1,
      windowMs: 1_000,
      now: () => 10_000,
    });
    assert.equal(limiter.check("a").allowed, true);
    assert.equal(limiter.check("a").allowed, false);
    assert.equal(limiter.check("b").allowed, true);
  });

  it("maxRequests=0 表示关闭限流", () => {
    const limiter = new RateLimiter({
      maxRequests: 0,
      windowMs: 1_000,
      now: () => 10_000,
    });
    for (let i = 0; i < 50; i += 1) {
      assert.equal(limiter.check("a").allowed, true);
    }
  });
});
