/**
 * 运行调度层（PR-023）。
 *
 * 此前 `runs` 是内存 Map、无调度器：所有 run 立即开跑，
 * 没有并发上限、没有优先级、没有排队。本模块补上最小调度：
 *   - 并发上限（maxConcurrent）
 *   - 优先级（数值大者先跑，同优先级 FIFO）
 *   - 排队（超出上限的 run 进 pending，slot 释放后按序起）
 *   - 重试熔断（连续瞬态失败达阈值即开路，冷却后半开探针）
 *
 * 成本预算已在 kernel 层落地（estimateCost 累计 + 上限中止）。
 */

export interface ScheduledRun {
  id: string;
  priority: number;
  enqueuedAt: number;
  start: () => void;
}

export interface CircuitBreakerOptions {
  /** 连续瞬态失败多少次后开路。 */
  threshold: number;
  /** 开路后冷却多久进入半开（毫秒）。 */
  cooldownMs: number;
}

export class RunScheduler {
  private readonly maxConcurrent: number;
  private readonly pending: ScheduledRun[] = [];
  private readonly active = new Set<string>();
  private readonly breaker: CircuitBreakerOptions | null;

  /** 连续瞬态失败计数（成功即清零）。 */
  private consecutiveTransientFailures = 0;
  private breakerState: "closed" | "open" | "half-open" = "closed";
  private breakerOpenedAt = 0;
  private probeInFlight = false;

  constructor(maxConcurrent: number, breaker?: CircuitBreakerOptions) {
    this.maxConcurrent = Math.max(1, Math.floor(maxConcurrent));
    this.breaker = breaker ?? null;
  }

  /** 当前正在跑的数量。 */
  activeCount(): number {
    return this.active.size;
  }

  /** 排队中的数量。 */
  pendingCount(): number {
    return this.pending.length;
  }

  /**
   * 熔断器当前是否拒绝新 run。
   * 未启用恒为 false；开路且冷却未满 → true；
   * 冷却满自动转半开，半开期间只放行一个探针（探针在途时拒绝其余）。
   */
  isOpen(): boolean {
    if (!this.breaker) return false;
    if (
      this.breakerState === "open" &&
      Date.now() - this.breakerOpenedAt >= this.breaker.cooldownMs
    ) {
      this.breakerState = "half-open";
      this.probeInFlight = false;
    }
    if (this.breakerState === "open") return true;
    return this.breakerState === "half-open" && this.probeInFlight;
  }

  /**
   * 提交一个 run。slot 有空 → 立即 start 并记 active；
   * 否则进 pending（按优先级降序、同优先级 FIFO）。
   * 熔断开路（且非半开探针窗口）→ 拒绝，返回 false 且不入队。
   */
  submit(run: ScheduledRun): boolean {
    if (this.isOpen()) return false;
    if (this.breakerState === "half-open") this.probeInFlight = true;
    if (this.active.has(run.id)) return false;
    if (this.active.size < this.maxConcurrent) {
      this.active.add(run.id);
      run.start();
      return true;
    }
    this.pending.push(run);
    this.pending.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.enqueuedAt - b.enqueuedAt;
    });
    return false;
  }

  /**
   * 一个 run 终态（完成/失败/取消）后调用，释放 slot 并起下一个。
   * 返回是否释放成功（run 不在 active 中返回 false）。
   */
  release(runId: string): boolean {
    if (!this.active.delete(runId)) return false;
    this.pump();
    return true;
  }

  /** 取消排队中的 run（从 pending 移除）。 */
  cancelPending(runId: string): boolean {
    const index = this.pending.findIndex((run) => run.id === runId);
    if (index < 0) return false;
    this.pending.splice(index, 1);
    return true;
  }

  /**
   * run 失败终态时调用。仅瞬态失败计入熔断；
   * 探针在途时无论成败都先解除占位。
   */
  recordFailure(transient: boolean): void {
    if (!this.breaker) return;
    this.probeInFlight = false;
    if (!transient) return;
    this.consecutiveTransientFailures++;
    if (this.consecutiveTransientFailures >= this.breaker.threshold) {
      this.breakerState = "open";
      this.breakerOpenedAt = Date.now();
    }
  }

  /** run 成功完成时调用：清零并关熔断。 */
  recordSuccess(): void {
    if (!this.breaker) return;
    this.consecutiveTransientFailures = 0;
    this.breakerState = "closed";
    this.probeInFlight = false;
  }

  private pump(): void {
    while (this.active.size < this.maxConcurrent && this.pending.length > 0) {
      const next = this.pending.shift();
      if (!next) break;
      this.active.add(next.id);
      next.start();
    }
  }
}
