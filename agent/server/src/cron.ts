/**
 * 5 字段 Cron 解析与「下次触发时刻」计算（移植自旧产品线
 * `server/src/cron.js`，零依赖）。
 *
 * 为什么放在内核：定时执行（ROADMAP §3 #8）需要一个权威侧把 cron
 * 变成「下次触发的绝对时刻」。客户端解析有两个硬伤：① 页面关掉就
 * 没有下一次；② 每个客户端各自算，内核无法扫描「谁到期了」。
 * 所以解析放内核（单一权威），宿主只提交 cron 字符串与业务目标。
 *
 * 支持的语法（刻意收窄）：
 *   · 5 字段：分 时 日 月 周（空格分隔）；多余/缺失字段直接报错，不猜。
 *   · 每个字段：`*` | 数字 | `a-b` | `a-b/n` | 星号加步长 | 用逗号组合上述任意片段。
 *   · 不支持 L / W / # / ? / @yearly 之类宏 —— 不支持就明着拒绝，
 *     比起「解析成了一个宽松的值然后不准时」更诚实。
 *   · 周：0 和 7 都是周日（与 cron 同口径）。
 *
 * 时区：一律 UTC 字段（getUTC*）。行为与进程时区无关、可测试可复现。
 *
 * 「下次触发」的搜索上界是 4 年（覆盖闰年周期），找不到（如
 * `0 9 31 2 *`，2 月没有 31 号）返回 null —— 创建时即以此拒绝，
 * 而不是存一个永远不会触发的计划。
 */

const FIELD_RANGES = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day-of-month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day-of-week", min: 0, max: 7 },
] as const;

export class CronError extends Error {
  readonly code = "bad_cron";
  constructor(message: string) {
    super(message);
    this.name = "CronError";
  }
}

/** 解析单个字段片段（不含逗号），返回该片段覆盖的数值数组。 */
function parsePart(part: string, range: { name: string; min: number; max: number }): number[] {
  if (part === "*") {
    const out: number[] = [];
    for (let v = range.min; v <= range.max; v += 1) out.push(v);
    return out;
  }
  const star = /^\*\/(\d+)$/.exec(part);
  if (star) {
    const step = Number(star[1]);
    if (!(step >= 1)) {
      throw new CronError(range.name + "：步长必须 >=1：" + part);
    }
    const out: number[] = [];
    for (let v = range.min; v <= range.max; v += step) out.push(v);
    return out;
  }
  const m = /^(\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part);
  if (!m) {
    throw new CronError(
      range.name +
        "：不支持的字段片段「" +
        part +
        "」（支持 * / 数字 / a-b / a-b/n / */n / 逗号组合；不支持 L W # ?）",
    );
  }
  const lower = Number(m[1]);
  const hasRange = m[2] !== undefined;
  const hasStep = m[3] !== undefined;
  const upper = hasRange ? Number(m[2]) : hasStep ? range.max : lower;
  const step = hasStep ? Number(m[3]) : 1;
  if (lower < range.min || upper > range.max) {
    throw new CronError(
      range.name + "：取值越界（允许 " + range.min + "-" + range.max + "）：" + part,
    );
  }
  if (upper < lower) {
    throw new CronError(range.name + "：区间上界小于下界：" + part);
  }
  if (!(step >= 1)) {
    throw new CronError(range.name + "：步长必须 >=1：" + part);
  }
  const out: number[] = [];
  for (let v = lower; v <= upper; v += step) out.push(v);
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

/** 解析整条 cron 表达式。 */
export function parseCron(cron: string): ParsedCron {
  const parts = String(cron ?? "").trim().split(/\s+/);
  if (parts.length !== 5 || parts.some((p) => p === "")) {
    throw new CronError(
      "需要恰好 5 个字段（分 时 日 月 周），收到 " + parts.length + " 个：" + cron,
    );
  }
  const fields: number[][] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const range = FIELD_RANGES[i];
    const part = parts[i];
    if (!range || part === undefined) {
      throw new CronError("字段越界：" + cron);
    }
    const set = new Set<number>();
    part
      .split(",")
      .forEach((piece) =>
        parsePart(piece, range).forEach((v) => set.add(v)),
      );
    fields.push(Array.from(set).sort((a, b) => a - b));
  }
  /* 周：cron 允许 0 或 7 表示周日，JS 的 getUTCDay 用 0。统一归一到 7，
     两侧同口径才不会漏匹配（`0 0 * * 0` 这种「每周日」写法若不归一，
     解析出 [0] 而比较侧给 7 ⇒ 永不触发）。 */
  const dows = (fields[4] ?? []).map((v) => (v === 0 ? 7 : v));
  return {
    mins: fields[0] ?? [],
    hours: fields[1] ?? [],
    doms: fields[2] ?? [],
    months: fields[3] ?? [],
    dows,
    domStar: parts[2] === "*",
    dowStar: parts[4] === "*",
  };
}

/**
 * 计算下次触发时刻（epoch ms）。
 * @param cron 5 字段表达式
 * @param from 基准时刻（默认现在）；返回值严格大于 from（同一分钟内不算）
 * @returns epoch ms；4 年内找不到合法时刻返回 null
 * 日与周的匹配遵循 Vixie cron 规则：两侧都受限时任一命中即可；一侧为 * 时由另一侧决定。
 */
export function nextCronTime(cron: string, from?: number | Date): number | null {
  const c = parseCron(cron);
  const base =
    from instanceof Date
      ? from.getTime()
      : Number(from) > 0
        ? Number(from)
        : Date.now();
  const start = base - (base % 60_000) + 60_000;
  const monthSet = new Set(c.months);
  const DAY = 86_400_000;
  const limit = start + 4 * 366 * DAY;
  for (let ts = start; ts <= limit; ts += DAY) {
    const d = new Date(ts);
    if (!monthSet.has(d.getUTCMonth() + 1)) continue;
    const dom = d.getUTCDate();
    const domOk = c.doms.includes(dom);
    const jsDow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
    const dowOk = c.dows.includes(jsDow);
    const dayMatch = c.domStar || c.dowStar ? domOk && dowOk : domOk || dowOk;
    if (!dayMatch) continue;
    for (const hi of c.hours) {
      for (const mi of c.mins) {
        const cand = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), dom, hi, mi, 0, 0);
        if (cand >= start) return cand;
      }
    }
  }
  return null;
}

/** 校验 + 返回人类可读的错误（无错误返回 null）。供路由直接回 400 用。 */
export function cronValidationError(cron: string): string | null {
  try {
    parseCron(cron);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
