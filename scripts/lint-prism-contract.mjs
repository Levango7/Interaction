#!/usr/bin/env node
/**
 * lint-prism-contract.mjs —— `docs/prism/CONTRACT.md` 冻结清单 ↔ 实现 的自动比对门禁。
 *
 * 为什么要有它：CONTRACT §2.2「端点表（冻结清单）」是写给所有宿主的对外承诺，但它只是
 * 一张手写 Markdown 表——2027-01-02 首次机器比对实测已经漂了：`GET /api/audit`、
 * `GET /api/sessions/:id/context`、`GET /api/workspaces/:id/file` 三条**已实现**却不在
 * §2.2 表里（前两条只散落在 §2.4 的「已实现的新增」段落）。手写冻结清单没有机械对账
 * 迟早会漂成「实现是事实、契约是故事」。
 *
 * 比对面（双向，任一方向漂都红）：
 *   UNDOCUMENTED_ROUTE   index.ts 有路由，CONTRACT §2.2 表里没有
 *   MISSING_ROUTE        CONTRACT §2.2 表里有，index.ts 找不到对应路由
 *   UNDOCUMENTED_EVENT   代码 `EventType` 联合里有的事件类型，CONTRACT 全文没提过
 *   MISSING_EVENT        CONTRACT §2.3 冻结事件列了，代码 `EventType` 里没有
 *   UNPARSED_ROUTE       index.ts 里出现无法归因 method 的路径分发（尺子要更新，不静默跳过）
 *
 * 尺子怎么读 index.ts（只认实现里真实存在的两种分发形态，不认识就报 UNPARSED_ROUTE）：
 *   ① 精确路由：`pathname === "/api/x" && method === "GET"`（两词顺序可换）
 *   ② 参数路由：`const m = pathname.match(/^\/api\/x\/([^/]+)$/)` 后接
 *      `if (m && method === "POST")` 或 `if (m) { if (method === "PATCH") … }`
 *   ③ 不判 method 的精确路由：`if (pathname === "/api/health") { … }`（代码未校验 method，
 *      只要求 CONTRACT 至少登记该路径的一种方法；**不**据此声称它只接受那一种方法）
 * 路径归一：`:id` / `:name` / `:changeId` / 正则 `([^/]+)` 一律归一为 `:` 后再比。
 *
 * 用法：node scripts/lint-prism-contract.mjs
 * 退出码：0 一致；1 有漂移；2 输入文件缺失/入口函数结构变了。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "..");

/** 参数占位归一：`:id` / `:changeId` / `:param` → `:`，去尾斜杠，去 query。 */
export function normalizePath(p) {
  const noQuery = String(p).split("?")[0];
  const noNamed = noQuery.replace(/:[A-Za-z0-9_]+/g, ":");
  return noNamed.length > 1 ? noNamed.replace(/\/+$/, "") : noNamed;
}

/* —— 轻量扫描：跳过注释与字符串，才能可靠地做括号配对 —— */
function skipString(src, i) {
  const q = src[i];
  let j = i + 1;
  while (j < src.length) {
    const c = src[j];
    if (c === "\\") { j += 2; continue; }
    if (q === "`" && c === "$" && src[j + 1] === "{") {
      j += 2;
      let depth = 1;
      while (j < src.length && depth > 0) {
        const d = src[j];
        if (d === "{") depth++;
        else if (d === "}") depth--;
        else if (d === '"' || d === "'" || d === "`") { j = skipString(src, j); continue; }
        j++;
      }
      continue;
    }
    if (c === q) return j + 1;
    j++;
  }
  return src.length;
}

function findMatchingBrace(src, open) {
  if (src[open] !== "{") return -1;
  let depth = 0;
  let i = open;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") { const nl = src.indexOf("\n", i); if (nl < 0) return -1; i = nl + 1; continue; }
    if (c === "/" && n === "*") { const end = src.indexOf("*/", i + 2); if (end < 0) return -1; i = end + 2; continue; }
    if (c === '"' || c === "'" || c === "`") { i = skipString(src, i); continue; }
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return i; }
    i++;
  }
  return -1;
}

function readRegexLiteral(src, start) {
  if (src[start] !== "/") return null;
  let j = start + 1;
  let inClass = false;
  while (j < src.length) {
    const c = src[j];
    if (c === "\\") { j += 2; continue; }
    if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) return src.slice(start, j + 1);
    else if (c === "\n") return null;
    j++;
  }
  return null;
}

/** 正则字面量（`/^\/api\/...$/`）→ 归一后的路径模板；不是 `^/api/...$` 形态返回 null。 */
export function regexLiteralToPath(lit) {
  let body = lit.slice(1, lit.lastIndexOf("/"));
  if (!body.startsWith("^") || !body.endsWith("$")) return null;
  body = body.slice(1, -1).replace(/\\\//g, "/");
  if (!body.startsWith("/api/")) return null;
  const out = body.replace(/\(\[\^\/\]\+\)/g, ":param");
  if (/[()]/.test(out)) return null; // 还有没识别的分组 → 交回调用方报 UNPARSED
  return normalizePath(out);
}

/**
 * 从 index.ts 源码提取路由。
 * 返回 { routes: [{method, path}], bare: [path], unresolved: [string] }
 */
export function extractRoutes(indexSource) {
  const sig = "async function route(";
  const at = indexSource.indexOf(sig);
  if (at < 0) throw new Error("index.ts 里找不到 `async function route(` —— 入口函数改了名，尺子需要更新");
  const open = indexSource.indexOf("{", at + sig.length);
  const close = findMatchingBrace(indexSource, open);
  if (open < 0 || close < 0) throw new Error("route() 函数体括号不配对 —— 无法界定路由分发范围");
  const body = indexSource.slice(open, close + 1);

  const routeMap = new Map(); // "GET /api/x/:" → {method, path}
  const bare = new Set();
  const unresolved = [];
  const addRoute = (method, p) => { const k = method + " " + p; if (!routeMap.has(k)) routeMap.set(k, { method, path: p }); };

  // ① 精确路由 + method（两种书写顺序）
  for (const m of body.matchAll(/pathname === "([^"]+)"\s*&&\s*method === "([A-Z]+)"/g)) {
    if (m[1].startsWith("/api/")) addRoute(m[2], normalizePath(m[1]));
  }
  for (const m of body.matchAll(/method === "([A-Z]+)"\s*&&\s*pathname === "([^"]+)"/g)) {
    if (m[2].startsWith("/api/")) addRoute(m[1], normalizePath(m[2]));
  }
  // ③ 不判 method 的精确路由（只匹配 `if (pathname === "/api/...") {`，不会命中 ① 的 `&&`）
  for (const m of body.matchAll(/if\s*\(\s*pathname === "(\/api\/[^"]+)"\s*\)/g)) {
    bare.add(normalizePath(m[1]));
  }
  // ② 参数路由
  const declRe = /(?:const|let)\s+(\w+)\s*=\s*pathname\.match\(\s*/g;
  let dm;
  while ((dm = declRe.exec(body))) {
    const name = dm[1];
    if (body[declRe.lastIndex] !== "/") { unresolved.push(`${name}：pathname.match( 后不是正则字面量`); continue; }
    const lit = readRegexLiteral(body, declRe.lastIndex);
    if (!lit) { unresolved.push(`${name}：正则字面量解析失败`); continue; }
    const p = regexLiteralToPath(lit);
    if (!p) { unresolved.push(`${name}：正则不是 ^/api/...$ 形态（${lit}）`); continue; }
    const methods = new Set();
    for (const m of body.matchAll(new RegExp(`if \\(\\s*${name}\\s*&&\\s*method === "([A-Z]+)"\\s*\\)`, "g"))) methods.add(m[1]);
    for (const nm of body.matchAll(new RegExp(`if \\(\\s*${name}\\s*\\)\\s*\\{`, "g"))) {
      const bopen = body.indexOf("{", nm.index);
      const bclose = findMatchingBrace(body, bopen);
      if (bclose < 0) { unresolved.push(`${name}：内层块括号不配对`); continue; }
      const block = body.slice(bopen + 1, bclose);
      for (const mm of block.matchAll(/method === "([A-Z]+)"/g)) methods.add(mm[1]);
    }
    if (!methods.size) { unresolved.push(`${name}：路径 ${p} 有分发但找不到 method 判定`); continue; }
    for (const verb of methods) addRoute(verb, p);
  }
  return { routes: [...routeMap.values()], bare: [...bare], unresolved };
}

/** 解析 CONTRACT.md：§2.2 端点表 + §2.3 冻结事件清单。 */
export function parseContract(md) {
  const lines = md.split(/\r?\n/);
  const routes = [];
  let inEndpoints = false;
  for (const line of lines) {
    if (/^###\s+2\.2(\s|$)/.test(line)) { inEndpoints = true; continue; }
    if (inEndpoints && /^#{2,4}\s/.test(line)) break;
    if (!inEndpoints) continue;
    const m = line.match(/^\|\s*([A-Z]+)\s*\|\s*`([^`]+)`\s*\|/);
    if (m) routes.push({ method: m[1], path: normalizePath(m[2]) });
  }
  const events = [];
  let inEvents = false;
  for (const line of lines) {
    if (/^###\s+2\.3(\s|$)/.test(line)) { inEvents = true; continue; }
    if (inEvents && (/^#{2,4}\s/.test(line) || /^\*\*契约保证/.test(line))) break;
    if (!inEvents) continue;
    for (const m of line.matchAll(/`([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)`/g)) events.push(m[1]);
  }
  return { routes, events: [...new Set(events)] };
}

/** 从 types.ts 取 `export type EventType = …;` 的字符串字面量并集。 */
export function extractEventTypes(typesSource) {
  const m = typesSource.match(/export\s+type\s+EventType\s*=([\s\S]*?);/);
  if (!m) return null;
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

/** 纯函数：喂三份源码文本，返回漂移清单 [{rule, message}]。 */
export function checkContract({ indexSource, typesSource, contractMd }) {
  const code = extractRoutes(indexSource);
  const contract = parseContract(contractMd);
  const codeEvents = extractEventTypes(typesSource);
  const issues = [];

  const contractSet = new Set(contract.routes.map((r) => r.method + " " + r.path));
  const contractPaths = new Set(contract.routes.map((r) => r.path));
  const codeSet = new Set(code.routes.map((r) => r.method + " " + r.path));
  const bareSet = new Set(code.bare);

  for (const u of code.unresolved) issues.push({ rule: "UNPARSED_ROUTE", message: u });
  for (const r of code.routes) {
    const k = r.method + " " + r.path;
    if (!contractSet.has(k) && !bareSet.has(r.path)) {
      issues.push({ rule: "UNDOCUMENTED_ROUTE", message: `${k} 在 index.ts 已实现，但 CONTRACT.md §2.2 冻结清单未登记` });
    }
  }
  for (const p of code.bare) {
    if (!contractPaths.has(p)) {
      issues.push({ rule: "UNDOCUMENTED_ROUTE", message: `${p} 在 index.ts 有分发（未校验 method），但 CONTRACT.md §2.2 冻结清单未登记` });
    }
  }
  for (const r of contract.routes) {
    const k = r.method + " " + r.path;
    if (!codeSet.has(k) && !bareSet.has(r.path)) {
      issues.push({ rule: "MISSING_ROUTE", message: `契约登记了 ${k}，但 index.ts 找不到对应路由` });
    }
  }

  if (codeEvents === null) {
    issues.push({ rule: "MISSING_EVENT", message: "types.ts 里找不到 `export type EventType = …;` —— 尺子需要更新" });
  } else {
    for (const e of codeEvents) {
      if (!contractMd.includes("`" + e + "`")) {
        issues.push({ rule: "UNDOCUMENTED_EVENT", message: `事件 ${e} 在代码 EventType 里，但 CONTRACT.md 全文未登记` });
      }
    }
    const codeEventSet = new Set(codeEvents);
    for (const e of contract.events) {
      if (!codeEventSet.has(e)) {
        issues.push({ rule: "MISSING_EVENT", message: `CONTRACT §2.3 冻结事件列了 ${e}，但代码 EventType 里没有` });
      }
    }
  }

  return {
    issues,
    stats: {
      codeRoutes: code.routes.length + code.bare.length,
      contractRoutes: contract.routes.length,
      codeEvents: codeEvents ? codeEvents.length : 0,
      frozenEvents: contract.events.length,
    },
  };
}

export function loadRepoInputs(root = REPO_ROOT) {
  return {
    indexSource: fs.readFileSync(path.join(root, "agent", "server", "src", "index.ts"), "utf8"),
    typesSource: fs.readFileSync(path.join(root, "agent", "server", "src", "types.ts"), "utf8"),
    contractMd: fs.readFileSync(path.join(root, "docs", "prism", "CONTRACT.md"), "utf8"),
  };
}

function main() {
  let inputs;
  try {
    inputs = loadRepoInputs();
  } catch (e) {
    console.error(`[lint-prism-contract] 读不到输入文件：${e.message}`);
    return 2;
  }
  let result;
  try {
    result = checkContract(inputs);
  } catch (e) {
    console.error(`[lint-prism-contract] ${e.message}`);
    return 2;
  }
  if (result.issues.length) {
    console.error(`[lint-prism-contract] ✗ ${result.issues.length} 处契约漂移：`);
    for (const i of result.issues) console.error(`  [${i.rule}] ${i.message}`);
    console.error("[lint-prism-contract] 处置：实现是事实则补 CONTRACT.md §2.2 表；契约是承诺则补实现 / 回退路由。");
    return 1;
  }
  const { codeRoutes, contractRoutes, codeEvents, frozenEvents } = result.stats;
  console.log(
    `[lint-prism-contract] ✓ 路由 ${codeRoutes} 条 ↔ CONTRACT §2.2 ${contractRoutes} 行一致；` +
      `事件 EventType ${codeEvents} 种 ↔ §2.3 冻结 ${frozenEvents} + §2.4 新增 ${codeEvents - frozenEvents} 全部登记`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
