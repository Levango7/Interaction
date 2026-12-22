/**
 * 进程内固定窗口限流器（按 key 分桶，例如客户端 IP）。
 *
 * 只保护单个内核进程；多实例部署应由反向代理/网关统一限流。
 * 时间函数可注入，便于测试确定性窗口边界，不依赖真实等待。
 */
export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** 被限流时建议客户端等待的秒数（至少 1）。 */
  retryAfterSeconds: number;
  resetAt: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private lastSweepAt = 0;

  constructor(options: {
    maxRequests: number;
    windowMs: number;
    now?: () => number;
  }) {
    this.maxRequests = Math.max(0, Math.floor(options.maxRequests));
    this.windowMs = Math.max(1, Math.floor(options.windowMs));
    this.now = options.now ?? Date.now;
  }

  check(key: string): RateLimitDecision {
    const now = this.now();
    this.sweep(now);
    if (this.maxRequests <= 0) {
      return {
        allowed: true,
        limit: 0,
        remaining: 0,
        retryAfterSeconds: 0,
        resetAt: now,
      };
    }
    let bucket = this.buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
    }
    if (bucket.count >= this.maxRequests) {
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((bucket.resetAt - now) / 1000),
        ),
        resetAt: bucket.resetAt,
      };
    }
    bucket.count += 1;
    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: this.maxRequests - bucket.count,
      retryAfterSeconds: 0,
      resetAt: bucket.resetAt,
    };
  }

  /** 清掉已过期桶，防止长期运行里 key 无限增长；最多每分钟扫一次。 */
  private sweep(now: number): void {
    if (now - this.lastSweepAt < this.windowMs && this.buckets.size < 1024) {
      return;
    }
    this.lastSweepAt = now;
    for (const [key, bucket] of this.buckets) {
      if (now >= bucket.resetAt) this.buckets.delete(key);
    }
    if (this.buckets.size > 1024) {
      // 极端情况下仍持续涌入新 key：丢掉最老的桶，避免内存无界增长。
      while (this.buckets.size > 1024) {
        const oldest = this.buckets.keys().next().value;
        if (oldest === undefined) break;
        this.buckets.delete(oldest);
      }
    }
  }
}
