/**
 * 运行调度层（PR-023）。
 *
 * 此前 `runs` 是内存 Map、无调度器：所有 run 立即开跑，
 * 没有并发上限、没有优先级、没有排队。本模块补上最小调度：
 *   - 并发上限（maxConcurrent）
 *   - 优先级（数值大者先跑，同优先级 FIFO）
 *   - 排队（超出上限的 run 进 pending，slot 释放后按序起）
 *
 * 不含成本预算与重试熔断（留后续）。
 */

export interface ScheduledRun {
  id: string;
  priority: number;
  enqueuedAt: number;
  start: () => void;
}

export class RunScheduler {
  private readonly maxConcurrent: number;
  private readonly pending: ScheduledRun[] = [];
  private readonly active = new Set<string>();

  constructor(maxConcurrent: number) {
    this.maxConcurrent = Math.max(1, Math.floor(maxConcurrent));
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
   * 提交一个 run。slot 有空 → 立即 start 并记 active；
   * 否则进 pending（按优先级降序、同优先级 FIFO）。
   */
  submit(run: ScheduledRun): boolean {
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

  private pump(): void {
    while (this.active.size < this.maxConcurrent && this.pending.length > 0) {
      const next = this.pending.shift();
      if (!next) break;
      this.active.add(next.id);
      next.start();
    }
  }
}
