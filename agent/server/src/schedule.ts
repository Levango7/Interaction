/**
 * 定时执行（ROADMAP §3 #8）—— 内核侧「到点起一个 run」。
 *
 * 为什么放内核而不是宿主：cron 解析与「下次触发时刻」的唯一权威在
 * 内核（cron.ts）。宿主只提交 cron 字符串与业务目标；内核到点为
 * 绑定会话起一个 run（复用 startRun，走与用户消息完全相同的
 * 审批/计划/事件流），无需另开一条执行路径。
 *
 * 扫描由本 runner 周期性触发：
 *   - 对每条 enabled 计划，以 lastFiredAt（缺省 createdAt）为锚点
 *     算 nextCronTime；若 <= now 即到期。
 *   - 到期即同步标记 lastFiredAt = now（防同一扫描窗口内重复触发），
 *     再异步 startRun。
 *   - 会话不存在或正忙（activeRunId 非空）如实跳过，不硬起。
 *
 * 本模块不含通知投递（宿主侧）与工作流编排（见 ROADMAP 后续刀）。
 */

import { nextCronTime } from "./cron.js";
import type { Schedule } from "./types.js";

export interface ScheduleRunnerStore {
  enabledSchedules(): Schedule[];
  markScheduleFired(id: string, firedAt: number): void;
  getSession(id: string): { id: string } | undefined;
}

export interface ScheduleRunnerKernel {
  startRun(
    sessionId: string,
    content: string,
  ): Promise<{ runId: string }>;
  activeRunId(sessionId: string): string | null;
}

/** 一次扫描的处置结果，供测试与审计观察。 */
export interface ScheduleScanResult {
  scheduleId: string;
  sessionId: string;
  outcome: "fired" | "skipped";
  runId?: string;
  reason?: string;
}

export interface ScheduleRunnerOptions {
  store: ScheduleRunnerStore;
  kernel: ScheduleRunnerKernel;
  /** 扫描间隔（毫秒）；缺省 30s。 */
  intervalMs?: number;
  /** 当前时间来源；缺省 Date.now。测试注入固定时钟，避免跨分钟边界 flake。 */
  now?: () => number;
}

const DEFAULT_INTERVAL_MS = 30_000;

export class ScheduleRunner {
  private readonly store: ScheduleRunnerStore;
  private readonly kernel: ScheduleRunnerKernel;
  private readonly intervalMs: number;
  private readonly now: () => number;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: ScheduleRunnerOptions) {
    this.store = options.store;
    this.kernel = options.kernel;
    this.intervalMs = Math.max(
      1_000,
      options.intervalMs ?? DEFAULT_INTERVAL_MS,
    );
    this.now = options.now ?? (() => Date.now());
  }

  /** 是否正在扫描。 */
  isRunning(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.scan(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * 手动触发一次扫描（测试与「立即检查」入口）。
   * 同步完成到期判断与 lastFiredAt 落库，startRun 异步触发。
   */
  async scan(): Promise<ScheduleScanResult[]> {
    const results: ScheduleScanResult[] = [];
    const now = this.now();
    for (const schedule of this.store.enabledSchedules()) {
      const anchor = schedule.lastFiredAt ?? schedule.createdAt;
      let next: number | null;
      try {
        next = nextCronTimeOf(schedule, anchor);
      } catch {
        // 库里理论上不会有坏 cron（创建即校验），但坏了不拖垮整轮扫描。
        results.push({
          scheduleId: schedule.id,
          sessionId: schedule.sessionId,
          outcome: "skipped",
          reason: "bad_cron",
        });
        continue;
      }
      if (next === null || next > now) continue;

      if (!this.store.getSession(schedule.sessionId)) {
        results.push({
          scheduleId: schedule.id,
          sessionId: schedule.sessionId,
          outcome: "skipped",
          reason: "session_missing",
        });
        continue;
      }
      if (this.kernel.activeRunId(schedule.sessionId)) {
        results.push({
          scheduleId: schedule.id,
          sessionId: schedule.sessionId,
          outcome: "skipped",
          reason: "session_busy",
        });
        continue;
      }
      // 先落库标记再触发，同一扫描窗口内不会重复起 run。
      this.store.markScheduleFired(schedule.id, now);
      try {
        const { runId } = await this.kernel.startRun(
          schedule.sessionId,
          schedule.goal,
        );
        results.push({
          scheduleId: schedule.id,
          sessionId: schedule.sessionId,
          outcome: "fired",
          runId,
        });
      } catch (error) {
        results.push({
          scheduleId: schedule.id,
          sessionId: schedule.sessionId,
          outcome: "skipped",
          reason:
            error instanceof Error ? error.message : String(error),
        });
      }
    }
    return results;
  }
}

function nextCronTimeOf(
  schedule: Schedule,
  anchor: number,
): number | null {
  return nextCronTime(schedule.cron, anchor);
}
