#!/usr/bin/env node
/**
 * check-prism-coverage.mjs —— Prism 内核（agent/server）测试覆盖率下限门禁。
 *
 * 为什么要有它：`agent/server` 有 74 个测试文件、全量行覆盖 95%，但**没有任何下限**——
 * 删测试、加一大片无测试的新分支都不会红。旧工坊曾因「单文件 HTML 无法插桩、覆盖率恒 0%」
 * 把覆盖率门禁拿掉；Prism 是多文件工程，这条理由不再成立。
 *
 * 口径（不新增任何依赖）：
 *   用 Node 内置 test runner 的 V8 覆盖率：`node --import tsx --test --experimental-test-coverage tests/*.test.ts`
 *   （cwd = agent/server）。tsx 的 sourcemap 把行号映射回 .ts，报告按 `# src` 段逐文件列出。
 *   解析报告表 → 全量三指标 + 核心模块行覆盖；不引 @vitest/coverage-v8 / c8。
 *
 * 下限（2027-01-02 全量实测定基，留出回旋但不留出裸奔）：
 *   全量：lines ≥ 90（实测 95.27）/ branches ≥ 75（85.46）/ functions ≥ 80（91.87）
 *   核心模块（10 个，行覆盖 ≥ 85）：kernel.ts 94.71 · store.ts 97.47 ·
 *     permission-policy.ts 98.86 · path-safety.ts 97.33 · workspace-tools.ts 95.84 ·
 *     workspace-changes.ts 89.24 · tool-registry.ts 99.18 · tool-surface.ts 100 ·
 *     mcp-client.ts 94.02 · pricing.ts 100
 *   核心模块若缺席报告（未被任何测试加载）⇒ 直接失败（不能当作通过）。
 *
 * 为什么只盖 server：web 用 vitest，覆盖率需要新增 `@vitest/coverage-v8` 依赖；
 * 本轮门禁只补「不引新依赖」的部分，web 覆盖率留作后续项（见 PR 说明）。
 *
 * 用法：node scripts/check-prism-coverage.mjs
 * 退出码：0 通过；1 测试失败或低于下限；2 环境/报告解析异常。
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "..");

/** 全量三指标下限（百分比）。 */
export const GLOBAL_FLOORS = { lines: 90, branches: 75, functions: 80 };
/** 核心模块行覆盖下限（百分比）。键 = 报告 `# src` 段里的文件名。 */
export const CORE_FLOORS = {
  "kernel.ts": 85,
  "store.ts": 85,
  "permission-policy.ts": 85,
  "path-safety.ts": 85,
  "workspace-tools.ts": 85,
  "workspace-changes.ts": 85,
  "tool-registry.ts": 85,
  "tool-surface.ts": 85,
  "mcp-client.ts": 85,
  "pricing.ts": 85,
};

/**
 * 解析 node --test --experimental-test-coverage 的输出。
 * 报告表随 test reporter 变前缀：TAP 是 `# src | …`（node 22 管道默认），spec 是 `ℹ src | …`
 * （node 24 默认，2027-01-02 CI 实测踩到）—— 两种前缀都认，其余形状不认。
 * 返回 { files: { 文件名: {lines, branches, functions} }, all: {lines, branches, functions} } | null
 */
export function parseCoverage(output) {
  const files = {};
  let all = null;
  let inSrc = false;
  for (const raw of String(output || "").split(/\r?\n/)) {
    const head = raw.match(/^\s*(?:#|\u2139)\s*(.*)$/);
    if (!head) continue;
    const cells = head[1].split("|").map((c) => c.trim());
    const name = cells[0];
    if (name === "src") { inSrc = true; continue; }
    if (name === "tests" || name === "vendor" || name === "all files") inSrc = false;
    if (name === "all files") {
      const nums = cells.slice(1, 4).map(Number);
      if (nums.length === 3 && nums.every((n) => Number.isFinite(n))) {
        all = { lines: nums[0], branches: nums[1], functions: nums[2] };
      }
      continue;
    }
    if (inSrc && name && cells.length >= 4) {
      const nums = cells.slice(1, 4).map(Number);
      if (nums.every((n) => Number.isFinite(n))) {
        files[name] = { lines: nums[0], branches: nums[1], functions: nums[2] };
      }
    }
  }
  return all ? { files, all } : null;
}

/** 纯函数：覆盖率报告 × 下限 → { issues, coreRows }。 */
export function evaluate(coverage, { global = GLOBAL_FLOORS, core = CORE_FLOORS } = {}) {
  const issues = [];
  const coreRows = [];
  for (const metric of ["lines", "branches", "functions"]) {
    const actual = coverage.all[metric];
    if (!(actual >= global[metric])) {
      issues.push({ scope: "global", metric, actual, floor: global[metric] });
    }
  }
  for (const [name, floor] of Object.entries(core)) {
    const row = coverage.files[name];
    if (!row) {
      issues.push({ scope: "core", name, missing: true, floor });
      coreRows.push({ name, actual: null, floor });
      continue;
    }
    coreRows.push({ name, actual: row.lines, floor });
    if (!(row.lines >= floor)) issues.push({ scope: "core", name, actual: row.lines, floor });
  }
  return { issues, coreRows };
}

function main() {
  const serverDir = path.join(REPO_ROOT, "agent", "server");
  const testsDir = path.join(serverDir, "tests");
  let testFiles;
  try {
    testFiles = fs.readdirSync(testsDir).filter((f) => f.endsWith(".test.ts")).sort().map((f) => "tests/" + f);
  } catch (e) {
    console.error(`[check-prism-coverage] 读不到 ${testsDir}：${e.message}`);
    return 2;
  }
  if (!testFiles.length) {
    console.error("[check-prism-coverage] tests/ 下没有 *.test.ts —— 找不到测试，不是通过");
    return 2;
  }

  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", "--test", "--experimental-test-coverage", ...testFiles],
    {
      cwd: serverDir,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
    },
  );
  if (run.error) {
    console.error(`[check-prism-coverage] 起测试进程失败：${run.error.message}`);
    return 2;
  }
  if (run.status !== 0) {
    const tail = `${run.stdout || ""}\n${run.stderr || ""}`.trim().split(/\r?\n/).slice(-30);
    console.error(`[check-prism-coverage] ✗ 测试未通过（exit ${run.status}）—— 覆盖率不判定，先修测试：`);
    console.error(tail.join("\n"));
    return 1;
  }
  const cov = parseCoverage(`${run.stdout || ""}\n${run.stderr || ""}`);
  if (!cov) {
    const tail = `${run.stdout || ""}\n${run.stderr || ""}`.trim().split(/\r?\n/).slice(-20);
    console.error("[check-prism-coverage] ✗ 找不到覆盖率报告表（node 输出格式变了？）—— 不静默通过：");
    console.error(tail.join("\n"));
    return 2;
  }
  const { issues, coreRows } = evaluate(cov);
  console.log(
    `[check-prism-coverage] 全量：行 ${cov.all.lines.toFixed(2)}%（≥${GLOBAL_FLOORS.lines}） · ` +
      `分支 ${cov.all.branches.toFixed(2)}%（≥${GLOBAL_FLOORS.branches}） · ` +
      `函数 ${cov.all.functions.toFixed(2)}%（≥${GLOBAL_FLOORS.functions}） · 测试文件 ${testFiles.length} 个`,
  );
  if (issues.length) {
    console.error(`[check-prism-coverage] ✗ ${issues.length} 项低于下限：`);
    for (const i of issues) {
      if (i.scope === "global") console.error(`  [GLOBAL] ${i.metric} ${i.actual}% < 下限 ${i.floor}%`);
      else if (i.missing) console.error(`  [CORE] ${i.name} 未出现在覆盖率报告里（未被任何测试加载？）`);
      else console.error(`  [CORE] ${i.name} 行覆盖 ${i.actual}% < 下限 ${i.floor}%`);
    }
    return 1;
  }
  console.log(
    "[check-prism-coverage] 核心模块行覆盖：" +
      coreRows.map((r) => `${r.name.replace(/\.ts$/, "")} ${r.actual.toFixed(2)}%`).join(" · "),
  );
  console.log("[check-prism-coverage] ✓ 通过");
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
