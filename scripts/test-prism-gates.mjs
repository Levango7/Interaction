/**
 * test-prism-gates.mjs —— 三条 Prism 门禁（arch / contract / coverage）的自测。
 *
 * 每条门禁都要证明「它有射程」：不只是当前仓库恰好通过，而是喂一份**人造违规样本**
 * 必须报出对应规则码；喂合法样本必须放行（防尺子过敏）。所以每个 check 函数都是
 * 纯函数（源码文本进 → 违规清单出），真实仓库那一份作为「当前确实为绿」的回归断言。
 *
 * 用法：node --test scripts/test-prism-gates.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";

import { extractImports, resolveRelative, checkArch, loadRepoTrees } from "./lint-prism-arch.mjs";
import {
  normalizePath,
  regexLiteralToPath,
  extractRoutes,
  parseContract,
  checkContract,
  loadRepoInputs,
} from "./lint-prism-contract.mjs";
import { parseCoverage, evaluate } from "./check-prism-coverage.mjs";

const rulesOf = (issues) => issues.map((i) => i.rule);

/* ────────────────────────── arch ────────────────────────── */

test("arch: extractImports 取相对说明符（含 type / export from / 动态 import），忽略包名", () => {
  const src = [
    'import type { A } from "./types.js";',
    'export { b } from "./b.js";',
    'const c = import("./c.js");',
    'import { z } from "zod";',
    'import "./main.css";',
  ].join("\n");
  const specs = extractImports(src);
  for (const s of ["./types.js", "./b.js", "./c.js", "./main.css"]) assert.ok(specs.includes(s), `缺 ${s}`);
  assert.ok(!specs.includes("zod"));
});

test("arch: resolveRelative 映射 .js→.ts/.tsx、css 记为 asset、缺席记为 unresolved", () => {
  const files = new Set(["types.ts", "ui/Panel.tsx", "styles.css"]);
  assert.deepEqual(resolveRelative("kernel.ts", "./types.js", files), { kind: "module", target: "types.ts" });
  assert.deepEqual(resolveRelative("core/x.ts", "../ui/Panel.js", files), { kind: "module", target: "ui/Panel.tsx" });
  assert.equal(resolveRelative("main.tsx", "./styles.css", files).kind, "asset");
  assert.equal(resolveRelative("kernel.ts", "./nope.js", files).kind, "unresolved");
});

test("arch: 合法的 server/web 分层样本零违规（含 components↔ui 互引但无环）", () => {
  const server = {
    "types.ts": "export type A = 1;",
    "kernel.ts": 'import type { A } from "./types.js";\nexport const k = 1;',
    "index.ts": 'import { k } from "./kernel.js";\nimport { t } from "./tool.js";',
    "tool.ts": 'import type { A } from "./types.js";\nexport const t = 1;',
  };
  const web = {
    "lib/types.ts": "export type T = 1;",
    "lib/api.ts": 'import type { T } from "./types.js";',
    "components/Icon.tsx": "export const Icon = () => null;",
    "components/View.tsx": 'import { api } from "../lib/api.js";\nimport { Icon } from "./Icon.js";\nimport { Panel } from "../ui/Panel.js";',
    "ui/Panel.tsx": 'import { Icon } from "../components/Icon.js";',
    "ui/PrismApp.tsx": 'import { Panel } from "./Panel.js";\nimport { View } from "../components/View.js";',
    "App.tsx": 'import { PrismApp } from "./ui/PrismApp.js";',
    "main.tsx": 'import { App } from "./App.js";',
  };
  assert.deepEqual(checkArch({ server, web }), []);
});

test("arch: server 四条红线各自有射程（types 底 / index 不可入 / kernel 仅 index 可入 / 无环）", () => {
  // types.ts 反向 import 领域模块
  assert.ok(rulesOf(checkArch({ server: { "types.ts": 'import { x } from "./x.js";', "x.ts": "" } })).includes("ARCH-SERVER-TYPES"));
  // 工具模块反向 import kernel
  assert.ok(
    rulesOf(checkArch({
      server: {
        "kernel.ts": "",
        "index.ts": 'import "./kernel.js";',
        "tool.ts": 'import { k } from "./kernel.js";',
      },
    })).includes("ARCH-SERVER-KERNEL"),
  );
  // 别的模块 import index.ts
  assert.ok(
    rulesOf(checkArch({ server: { "index.ts": "", "tool.ts": 'import { r } from "./index.js";' } })).includes("ARCH-SERVER-ENTRY"),
  );
  // 环：a → b → a
  assert.ok(
    rulesOf(checkArch({
      server: {
        "types.ts": "",
        "index.ts": "",
        "a.ts": 'import { b } from "./b.js";',
        "b.ts": 'import { a } from "./a.js";',
      },
    })).includes("ARCH-CYCLE"),
  );
});

test("arch: web 四条红线各自有射程（lib 不依赖视图 / 入口链 / 原子组件零依赖）", () => {
  const base = {
    "lib/types.ts": "",
    "components/Icon.tsx": "",
    "components/BrandMark.tsx": "",
    "ui/PrismApp.tsx": "",
    "App.tsx": "",
    "main.tsx": "",
  };
  // lib → components
  assert.ok(
    rulesOf(checkArch({ web: { ...base, "lib/api.ts": 'import { Icon } from "../components/Icon.js";' } })).includes("ARCH-WEB-LIB"),
  );
  // components → App.tsx（只允许 main.tsx 引 App）
  assert.ok(
    rulesOf(checkArch({ web: { ...base, "components/View.tsx": 'import { App } from "../App.js";' } })).includes("ARCH-WEB-ENTRY"),
  );
  // components → ui/PrismApp.tsx（只允许 App.tsx 引它）
  assert.ok(
    rulesOf(checkArch({ web: { ...base, "components/View.tsx": 'import { P } from "../ui/PrismApp.js";' } })).includes("ARCH-WEB-ENTRY"),
  );
  // 原子组件 Icon 不得引项目内任何模块
  assert.ok(
    rulesOf(checkArch({ web: { ...base, "components/Icon.tsx": 'import { f } from "../lib/types.js";' } })).includes("ARCH-WEB-ATOM"),
  );
  // 谁也不能引 main.tsx
  assert.ok(
    rulesOf(checkArch({ web: { ...base, "components/View.tsx": 'import "../main.js";' } })).includes("ARCH-WEB-ENTRY"),
  );
  // 反向：main → App → PrismApp 合法链不报
  assert.deepEqual(
    checkArch({ web: { ...base, "App.tsx": 'import "./ui/PrismApp.js";', "main.tsx": 'import "./App.js";' } }),
    [],
  );
});

test("arch: 真实仓库通过（不是空目录放行）", () => {
  const trees = loadRepoTrees();
  assert.ok(Object.keys(trees.server).length >= 40, "server 源码文件数异常少");
  assert.ok(Object.keys(trees.web).length >= 60, "web 源码文件数异常少");
  assert.deepEqual(checkArch(trees), []);
});

/* ──────────────────────── contract ──────────────────────── */

test("contract: 路径归一与正则字面量转换", () => {
  assert.equal(normalizePath("/api/sessions/:id/changes/:changeId/revert?limit=1"), "/api/sessions/:/changes/:/revert");
  assert.equal(normalizePath("/api/workspaces/:id/files?path=."), "/api/workspaces/:/files");
  assert.equal(regexLiteralToPath("/^\\/api\\/mcp\\/servers\\/([^/]+)\\/reconnect$/"), "/api/mcp/servers/:/reconnect");
  assert.equal(regexLiteralToPath("/^\\/api\\/skill-drafts\\/([^/]+)$/"), "/api/skill-drafts/:");
  assert.equal(regexLiteralToPath("/^\\/not-api\\/([^/]+)$/"), null);
});

test("contract: extractRoutes 认三种分发形态 + 归因不到就报 unresolved", () => {
  const idx = `
async function route(request, response): Promise<void> {
  if (pathname === "/api/weather" && method === "GET") { return; }
  if (method === "POST" && pathname === "/api/reverse-order") { return; }
  if (pathname === "/api/health") { return; }
  const itemMatch = pathname.match(/^\\/api\\/items\\/([^/]+)$/);
  if (itemMatch && method === "DELETE") { return; }
  const thingMatch = pathname.match(
    /^\\/api\\/things\\/([^/]+)\\/sub$/,
  );
  if (thingMatch) {
    const id = thingMatch[1];
    if (method === "PATCH") { return; }
    if (method === "DELETE") { return; }
  }
}
function other() { if (pathname === "/api/not-in-route") { return; } }
`;
  const { routes, bare, unresolved } = extractRoutes(idx);
  const keys = routes.map((r) => r.method + " " + r.path).sort();
  assert.deepEqual(keys, [
    "DELETE /api/items/:",
    "DELETE /api/things/:/sub",
    "GET /api/weather",
    "PATCH /api/things/:/sub",
    "POST /api/reverse-order",
  ]);
  assert.deepEqual(bare, ["/api/health"]);
  assert.deepEqual(unresolved, []);
  // route() 之外的 pathname 分发不算（范围限定在 route 函数体内）

  const weird = `
async function route() {
  const z = pathname.match(somePattern);
  if (z) { if (method === "GET") { return; } }
}
`;
  assert.equal(extractRoutes(weird).unresolved.length, 1);
});

test("contract: parseContract 只读 §2.2 表格与 §2.3 事件清单（不误吞相邻小节）", () => {
  const md = [
    "### 2.2 端点表（**冻结清单**）",
    "",
    "| Method | Path | 用途 |",
    "|---|---|---|",
    "| GET | `/api/a?x=` | a |",
    "| POST | `/api/b/:id` | b |",
    "",
    "#### 2.2.1 错误码闭合清单",
    "| GET | `/api/not-a-route` | 不在端点表 |",
    "",
    "### 2.3 SSE 事件类型（**冻结清单**）",
    "",
    "`one.a` · `two.b`",
    "",
    "**契约保证**：",
    "- `three.c` 不属于 §2.3 清单",
  ].join("\n");
  const c = parseContract(md);
  assert.deepEqual(c.routes, [
    { method: "GET", path: "/api/a" },
    { method: "POST", path: "/api/b/:" },
  ]);
  assert.deepEqual(c.events, ["one.a", "two.b"]);
});

test("contract: 双向漂移都有射程（缺登记 / 缺实现 / 事件 / bare 覆盖）", () => {
  const indexSource = `
async function route() {
  if (pathname === "/api/weather" && method === "GET") { return; }
  if (pathname === "/api/health") { return; }
}
`;
  const contractOk = [
    "### 2.2 端点表（**冻结清单**）",
    "| GET | `/api/weather` | w |",
    "| GET | `/api/health` | h |",
    "### 2.3 SSE 事件类型",
    "`ok.event`",
    "**契约保证**：",
  ].join("\n");
  const typesSource = 'export type EventType =\n  | "ok.event";\n';
  // 恰好一致（health 只有 pathname 分发、契约登记 GET → bare 覆盖）
  assert.deepEqual(checkContract({ indexSource, typesSource, contractMd: contractOk }).issues, []);

  // 代码多实现一条 → UNDOCUMENTED_ROUTE
  const more = indexSource.replace('return; }\n}', 'return; }\n  if (pathname === "/api/extra" && method === "GET") { return; }\n}');
  assert.ok(rulesOf(checkContract({ indexSource: more, typesSource, contractMd: contractOk }).issues).includes("UNDOCUMENTED_ROUTE"));

  // 契约多登记一条 → MISSING_ROUTE
  const contractMore = contractOk.replace("| GET | `/api/weather` | w |", "| GET | `/api/weather` | w |\n| DELETE | `/api/weather` | w |");
  assert.ok(rulesOf(checkContract({ indexSource, typesSource, contractMd: contractMore }).issues).includes("MISSING_ROUTE"));

  // 代码有事件、契约全文没提 → UNDOCUMENTED_EVENT
  const typesMore = 'export type EventType =\n  | "ok.event"\n  | "fresh.event";\n';
  assert.ok(rulesOf(checkContract({ indexSource, typesSource: typesMore, contractMd: contractOk }).issues).includes("UNDOCUMENTED_EVENT"));

  // 契约 §2.3 列了事件、代码 EventType 没有 → MISSING_EVENT
  const contractEvent = contractOk.replace("`ok.event`", "`ok.event` · `ghost.event`");
  assert.ok(rulesOf(checkContract({ indexSource, typesSource, contractMd: contractEvent }).issues).includes("MISSING_EVENT"));
});

test("contract: 真实仓库一致（CONTRACT §2.2 ↔ index.ts 路由；EventType ↔ §2.3/2.4）", () => {
  const inputs = loadRepoInputs();
  const result = checkContract(inputs);
  assert.deepEqual(result.issues, []);
  assert.ok(result.stats.contractRoutes >= 50, "契约登记路由数异常少");
  assert.equal(result.stats.codeRoutes, result.stats.contractRoutes, "代码路由数应等于契约登记数（含 bare）");
  assert.ok(result.stats.codeEvents >= 18);
});

/* ──────────────────────── coverage ──────────────────────── */

const SAMPLE_OUTPUT = `
# tests 42
# src                                                  |        |          |         |
#  kernel.ts                                           |  94.71 |    83.33 |   78.63 | 1-2
#  store.ts                                            |  97.47 |    86.61 |   92.47 |
# tests                                                |        |          |         |
#  kernel.test.ts                                      | 100.00 |   100.00 |  100.00 |
# all files                                            |  95.27 |    85.46 |   91.87 |
`;

test("coverage: parseCoverage 只取 src 段逐文件与 all files 汇总", () => {
  const cov = parseCoverage(SAMPLE_OUTPUT);
  assert.ok(cov);
  assert.deepEqual(Object.keys(cov.files).sort(), ["kernel.ts", "store.ts"]);
  assert.equal(cov.files["kernel.ts"].lines, 94.71);
  assert.equal(cov.files["kernel.ts"].branches, 83.33);
  assert.equal(cov.files["kernel.ts"].functions, 78.63);
  assert.deepEqual(cov.all, { lines: 95.27, branches: 85.46, functions: 91.87 });
  assert.equal(parseCoverage("no coverage here"), null);
});

test("coverage: parseCoverage 同时认 TAP `#` 与 spec `ℹ` 两种前缀（node 22 / node 24 实测）", () => {
  const spec = [
    "ℹ src                                                  |        |          |         |",
    "ℹ  kernel.ts                                           |  94.71 |    83.33 |   78.63 | 1-2",
    "ℹ tests                                                |        |          |         |",
    "ℹ  kernel.test.ts                                      | 100.00 |   100.00 |  100.00 |",
    "ℹ all files                                            |  95.27 |    85.46 |   91.87 |",
  ].join("\n");
  const cov = parseCoverage(spec);
  assert.ok(cov);
  assert.equal(cov.files["kernel.ts"].lines, 94.71);
  assert.equal(cov.files["kernel.test.ts"], undefined);
  assert.deepEqual(cov.all, { lines: 95.27, branches: 85.46, functions: 91.87 });
});

test("coverage: evaluate 抓到全局低 / 核心缺席 / 核心低，合法样本放行", () => {
  const cov = parseCoverage(SAMPLE_OUTPUT);
  const core = { "kernel.ts": 85, "store.ts": 85 };

  // 全过
  assert.deepEqual(evaluate(cov, { global: { lines: 90, branches: 75, functions: 80 }, core }).issues, []);

  // 全局行低于下限
  const low = { ...cov, all: { ...cov.all, lines: 89.99 } };
  const g = evaluate(low, { global: { lines: 90, branches: 75, functions: 80 }, core }).issues;
  assert.ok(g.some((i) => i.scope === "global" && i.metric === "lines" && i.actual === 89.99));

  // 核心模块未出现在报告里（没被任何测试加载）
  const missing = evaluate(cov, { global: { lines: 90, branches: 75, functions: 80 }, core: { ...core, "kernel.ts": 85, "ghost.ts": 85 } }).issues;
  assert.ok(missing.some((i) => i.scope === "core" && i.name === "ghost.ts" && i.missing));

  // 核心模块低于下限
  const under = evaluate(cov, { global: { lines: 90, branches: 75, functions: 80 }, core: { ...core, "kernel.ts": 95 } }).issues;
  assert.ok(under.some((i) => i.scope === "core" && i.name === "kernel.ts" && i.actual === 94.71 && i.floor === 95));
});
