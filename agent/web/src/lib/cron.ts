/**
 * 5 字段 UTC cron 解析、校验与「下次触发时刻」预览。
 * 与 agent/server/src/cron.ts 同口径：分 时 日 月 周；支持 *、数字、a-b、
 * a-b/n、星号加步长、逗号组合；不支持 L/W/#/?；周 0/7 都是周日。
 * 这里只是输入期即时反馈，最终校验仍以内核 /api/schedules 的返回为准。
 */

const FIELD_RANGES = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day-of-month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day-of-week", min: 0, max: 7 },
] as const;

export class CronError extends Error {}

function parsePart(part: string, range: { name: string; min: number; max: number }): number[] {
  if (part === "*") {
    const out: number[] = [];
    for (let value = range.min; value <= range.max; value += 1) out.push(value);
    return out;
  }
  const star = /^\*\/(\d+)$/.exec(part);
  if (star) {
    const step = Number(star[1]);
    if (!(step >= 1)) {
      throw new CronError(range.name + "：步长必须 >=1：" + part);
    }
    const out: number[] = [];
    for (let value = range.min; value <= range.max; value += step) out.push(value);
    return out;
  }
  const match = /^(\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part);
  if (!match) {
    throw new CronError(
      range.name +
        "：不支持的字段片段「" +
        part +
        "」（支持 * / 数字 / a-b / a-b/n / */n / 逗号组合；不支持 L W # ?）",
    );
  }
  const lower = Number(match[1]);
  const hasRange = match[2] !== undefined;
  const hasStep = match[3] !== undefined;
  const upper = hasRange ? Number(match[2]) : hasStep ? range.max : lower;
  const step = hasStep ? Number(match[3]) : 1;
  if (lower < range.min || upper > range.max) {
    throw new CronError(
      range.name +
        "：取值越界（允许 " +
        range.min +
        "-" +
        range.max +
        "）：" +
        part,
    );
  }
  if (upper < lower) {
    throw new CronError(range.name + "：区间上界小于下界：" + part);
  }
  if (!(step >= 1)) {
    throw new CronError(range.name + "：步长必须 >=1：" + part);
  }
  const out: number[] = [];
  for (let value = lower; value <= upper; value += step) out.push(value);
  return out;
}

export interface ParsedCron {
  mins: number[];
  hours: number[];
  doms: number[];
  months: number[];
  dows: number[];
  domStar: boolean;
  dowStar: boolean;
}

export function parseCron(cron: string): ParsedCron {
  const parts = String(cron ?? "").trim().split(/\s+/);
  if (parts.length !== 5 || parts.some((part) => part === "")) {
    throw new CronError(
      "需要恰好 5 个字段（分 时 日 月 周），收到 " +
        parts.length +
        " 个：" +
        cron,
    );
  }
  const fields: number[][] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const range = FIELD_RANGES[index];
    const part = parts[index];
    if (!range || part === undefined) throw new CronError("字段越界：" + cron);
    const set = new Set<number>();
    for (const piece of part.split(",")) {
      for (const value of parsePart(piece, range)) set.add(value);
    }
    fields.push([...set].sort((a, b) => a - b));
  }
  return {
    mins: fields[0] ?? [],
    hours: fields[1] ?? [],
    doms: fields[2] ?? [],
    months: fields[3] ?? [],
    dows: (fields[4] ?? []).map((value) => (value === 0 ? 7 : value)),
    domStar: parts[2] === "*",
    dowStar: parts[4] === "*",
  };
}

/**
 * 计算严格晚于 from 的下一次触发时刻（epoch ms）。搜索上界 4 年（跟内核一致）；
 * 例如 2 月 31 日这类不可能的组合返回 null。
 */
export function nextCronTime(cron: string, from: number | Date = Date.now()): number | null {
  const spec = parseCron(cron);
  const base = from instanceof Date ? from.getTime() : from;
  const start = base - (base % 60_000) + 60_000;
  const monthSet = new Set(spec.months);
  const DAY = 86_400_000;
  const limit = start + 4 * 366 * DAY;
  for (let ts = start; ts <= limit; ts += DAY) {
    const date = new Date(ts);
    if (!monthSet.has(date.getUTCMonth() + 1)) continue;
    const dom = date.getUTCDate();
    const domOk = spec.doms.includes(dom);
    const jsDow = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
    const dowOk = spec.dows.includes(jsDow);
    const dayMatch =
      spec.domStar || spec.dowStar ? domOk && dowOk : domOk || dowOk;
    if (!dayMatch) continue;
    for (const hour of spec.hours) {
      for (const minute of spec.mins) {
        const candidate = Date.UTC(
          date.getUTCFullYear(),
          date.getUTCMonth(),
          dom,
          hour,
          minute,
          0,
          0,
        );
        if (candidate >= start) return candidate;
      }
    }
  }
  return null;
}

export function cronValidationError(cron: string): string | null {
  try {
    parseCron(cron);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
