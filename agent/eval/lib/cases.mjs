/**
 * 题库加载与校验。
 *
 * 题库是 `agent/eval/cases/*.json`（**不是 YAML**：仓库里没有 yaml 依赖，
 * 而评测集不允许新增依赖或改任何 package.json —— 见 README「依赖」）。
 *
 * 校验是硬门：字段缺失、id 重复、blocked 缺 blockedReason、runnable 缺判据，
 * 一律在开跑前报错，而不是跑到一半才失败。
 */
import fs from "node:fs";
import path from "node:path";
import { casesDir } from "./paths.mjs";

export const CATEGORIES = [
  "read",
  "write",
  "search",
  "refactor",
  "recovery",
  "contract",
];

/** PR-015 §4.2 明确点名的五类；`contract` 是本评测集附加的第六类，不计入那五类覆盖。 */
export const PR015_CATEGORIES = ["read", "write", "search", "refactor", "recovery"];

export const SOURCE_KINDS = [
  "kernel-test",
  "tool-semantics",
  "security-boundary",
  "roadmap-criterion",
  "contract-endpoint",
  "kernel-defect-guard",
];

const REQUIRED_ALWAYS = ["id", "title", "category", "source", "status"];
const REQUIRED_RUNNABLE = ["expect", "harness"];

function fail(file, id, message) {
  throw new Error(
    "题库校验失败 [" + path.basename(file) + (id ? " / " + id : "") + "] " + message,
  );
}

function validateCase(entry, file) {
  const id = entry.id;
  for (const key of REQUIRED_ALWAYS) {
    if (entry[key] === undefined || entry[key] === null || entry[key] === "") {
      fail(file, id, "缺必填字段 `" + key + "`");
    }
  }
  if (!CATEGORIES.includes(entry.category)) {
    fail(file, id, "category 非法：" + String(entry.category));
  }
  if (entry.status !== "runnable" && entry.status !== "blocked") {
    fail(file, id, "status 只能是 runnable | blocked，实际：" + String(entry.status));
  }
  const source = entry.source;
  if (typeof source !== "object" || Array.isArray(source)) {
    fail(file, id, "source 必须是对象");
  }
  if (!SOURCE_KINDS.includes(source.kind)) {
    fail(file, id, "source.kind 非法：" + String(source.kind));
  }
  if (typeof source.ref !== "string" || !source.ref.trim()) {
    fail(file, id, "source.ref 必填（ROADMAP §7 R5：每题记录出处）");
  }

  if (entry.status === "blocked") {
    if (typeof entry.blockedReason !== "string" || !entry.blockedReason.trim()) {
      fail(file, id, "blocked 题必须写 blockedReason（缺什么能力 / 哪个 PR 会补）");
    }
    if (entry.expect !== undefined) {
      fail(file, id, "blocked 题不得带 expect —— 没有判据就不可判定通过");
    }
    return;
  }

  for (const key of REQUIRED_RUNNABLE) {
    if (entry[key] === undefined || entry[key] === null) {
      fail(file, id, "runnable 题缺必填字段 `" + key + "`");
    }
  }
  if (entry.harness !== "inproc" && entry.harness !== "http") {
    fail(file, id, "harness 只能是 inproc | http");
  }
  if (entry.model !== "fake" && entry.model !== "scripted") {
    fail(file, id, "model 只能是 fake | scripted");
  }
  if (entry.model === "scripted" && !Array.isArray(entry.script)) {
    fail(file, id, "model=scripted 必须给 script 数组");
  }
  if (entry.model === "scripted" && entry.harness === "http") {
    fail(file, id, "http harness 只能跑内核自带的 FakeModel（脚本模型不经 HTTP 暴露）");
  }
  /* 一道题至少要有一个可执行的动作：起 run，或直接打 HTTP 端点。 */
  const hasPrompt = typeof entry.prompt === "string" && entry.prompt.length > 0;
  const hasRuns = Array.isArray(entry.runs) && entry.runs.length > 0;
  const hasHttpSteps = Array.isArray(entry.httpSteps) && entry.httpSteps.length > 0;
  if (!hasPrompt && !hasRuns && !hasHttpSteps) {
    fail(file, id, "runnable 题必须给 prompt / runs / httpSteps 之一");
  }
  if (hasRuns) {
    for (const run of entry.runs) {
      if (typeof run?.prompt !== "string" || !run.prompt) {
        fail(file, id, "runs[] 每一项都要有非空 prompt");
      }
    }
  }
  if (typeof entry.expect !== "object" || Array.isArray(entry.expect)) {
    fail(file, id, "expect 必须是对象");
  }
  if (Object.keys(entry.expect).length === 0) {
    fail(file, id, "expect 不能为空 —— 没有判据的题等于没测");
  }

  /* 守卫自证题：只在 inproc 进程内可现场调 fetch/http/net，故限定 inproc + scripted，
   * 且 expect 必须显式断言拦截结果，避免「写了 guardSelfTest 却没判据」的静默通过。 */
  if (entry.guardSelfTest === true) {
    if (entry.harness !== "inproc") {
      fail(file, id, "guardSelfTest 只能用于 inproc harness（http 腿在子进程里无法回传自证结果）");
    }
    for (const key of ["guardAllBlocked", "guardLoopbackOk"]) {
      if (entry.expect[key] !== true) {
        fail(file, id, "guardSelfTest 题必须在 expect 里断言 `" + key + ": true`");
      }
    }
  }

  /* setup.links / inspectOutside 只用于安全边界回归，限制字段形状，防止拼错路径静默失效。 */
  for (const link of entry.setup?.links ?? []) {
    if (typeof link?.path !== "string" || !link.path || typeof link?.target !== "string" || !link.target) {
      fail(file, id, "setup.links[] 每项必须有非空 path 与 target");
    }
  }
  if (entry.inspectOutside !== undefined && !Array.isArray(entry.inspectOutside)) {
    fail(file, id, "inspectOutside 必须是数组");
  }
}

export function loadCases() {
  const files = fs
    .readdirSync(casesDir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  if (files.length === 0) throw new Error("题库为空：" + casesDir);

  const cases = [];
  const seen = new Set();
  for (const name of files) {
    const file = path.join(casesDir, name);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      fail(file, "", "JSON 解析失败：" + String(error.message ?? error));
    }
    const list = Array.isArray(parsed) ? parsed : parsed.cases;
    if (!Array.isArray(list)) fail(file, "", "顶层必须是数组或 { cases: [...] }");
    for (const entry of list) {
      validateCase(entry, file);
      if (seen.has(entry.id)) fail(file, entry.id, "id 重复");
      seen.add(entry.id);
      cases.push({ ...entry, __file: path.basename(file) });
    }
  }
  return cases;
}

export function summarizeLibrary(cases) {
  const byCategory = {};
  for (const category of CATEGORIES) byCategory[category] = { runnable: 0, blocked: 0 };
  for (const entry of cases) {
    byCategory[entry.category][entry.status] += 1;
  }
  const pr015 = cases.filter((entry) => PR015_CATEGORIES.includes(entry.category));
  return {
    total: cases.length,
    runnable: cases.filter((entry) => entry.status === "runnable").length,
    blocked: cases.filter((entry) => entry.status === "blocked").length,
    pr015Total: pr015.length,
    pr015Runnable: pr015.filter((entry) => entry.status === "runnable").length,
    pr015Blocked: pr015.filter((entry) => entry.status === "blocked").length,
    byCategory,
  };
}
