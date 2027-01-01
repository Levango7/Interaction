#!/usr/bin/env node
/**
 * lint-prism-arch.mjs —— Prism agent 源码的分层与循环依赖门禁。
 *
 * 为什么要有它：`agent/server/src` 是 42 个文件的单目录平面结构，`agent/web/src`
 * 分 `lib / components / ui` 三个目录，但**目录名不是层**。旧工坊跑同一位置的是
 * `scripts/lint-layers.mjs`（随旧产线删除），Prism 独立工程后一直没有架构门禁：
 * `kernel.ts` / `store.ts` / `index.ts` 都在长，谁都能反向依赖谁也没人拦。
 *
 * 判据（每条都可机械核验；违规打印 [规则码] 文件 → 原因）：
 *   ARCH-CYCLE          任意源码文件之间不得形成静态 import 环（含 `import type` / `export ... from` / 动态 `import()`）
 *   ARCH-SERVER-TYPES   server/src/types.ts 不得 import 任何项目内模块（类型契约在最底层）
 *   ARCH-SERVER-ENTRY   server/src/index.ts 不得被其他源码模块 import（HTTP 壳在顶层）
 *   ARCH-SERVER-KERNEL  server/src/kernel.ts 只允许被 index.ts import（编排核心不被叶子反向依赖）
 *   ARCH-WEB-LIB        web/src/lib/** 不得 import components/**、ui/**、App.tsx、main.tsx（数据/契约层不依赖视图）
 *   ARCH-WEB-ENTRY      web/src/main.tsx 不得被引用；App.tsx 只允许被 main.tsx 引用；ui/PrismApp.tsx 只允许被 App.tsx 引用
 *   ARCH-WEB-ATOM       web/src/components/Icon.tsx、BrandMark.tsx 必须零项目内依赖（纯展示原子）
 *
 * 为什么不对 web 的 components ↔ ui 设单向层：两目录现在互有引用（LibraryView→ui/FilePreview、
 * SettingsView→ui/AuditLogPanel；ui/*→components/Icon 等），目录级单向规则在这里是**假规则**；
 * 它们之间的秩序由 ARCH-CYCLE（文件级无环）守，等真分层落定再收紧。
 *
 * 范围：agent/server/src/**\/*.ts、agent/web/src/**\/*.{ts,tsx}，排除 *.test.* / *.spec.*。
 * 用法：node scripts/lint-prism-arch.mjs
 * 退出码：0 通过；1 有违规；2 读不到源码目录。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "..");

/** 静态 import / export ... from / 动态 import() 里的相对说明符（去重；非相对=包名，忽略）。 */
export function extractImports(src) {
  const out = new Set();
  const fromRe = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  for (const m of src.matchAll(fromRe)) out.add(m[1]);
  for (const m of src.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.add(m[1]);
  return [...out].filter((s) => s.startsWith("."));
}

/**
 * 相对说明符 → 目标源码相对路径（posix，相对 src 根）。
 * TypeScript ESM 源码里写的是 `.js` 后缀而磁盘上是 `.ts`/`.tsx`，这里做映射。
 * 返回 { kind: "module", target } | { kind: "asset" } | { kind: "unresolved", target }。
 */
export function resolveRelative(fromRel, spec, fileSet) {
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
  if (/\.(css|svg|png|jpe?g|gif|webp|json|woff2?)$/.test(target)) return { kind: "asset", target };
  const cands = [];
  if (/\.jsx?$/.test(target)) {
    cands.push(target.replace(/\.jsx?$/, ".ts"), target.replace(/\.jsx?$/, ".tsx"));
  } else {
    cands.push(target, target + ".ts", target + ".tsx", target + "/index.ts", target + "/index.tsx");
  }
  for (const c of cands) if (fileSet.has(c)) return { kind: "module", target: c };
  return { kind: "unresolved", target };
}

function analyze(label, files) {
  const fileSet = new Set(Object.keys(files));
  const edges = new Map();
  const issues = [];
  for (const rel of fileSet) {
    const list = [];
    for (const spec of extractImports(files[rel])) {
      const r = resolveRelative(rel, spec, fileSet);
      if (r.kind === "module") list.push({ spec, target: r.target });
      else if (r.kind === "unresolved") {
        // 测试文件等被排除在 fileSet 外的目标不追究；源码之间的断链交给 typecheck。
        if (!/\.(test|spec)\./.test(r.target)) {
          issues.push({ rule: "ARCH-UNRESOLVED", file: rel, message: `相对导入解析不到源码文件：${spec}` });
        }
      }
    }
    edges.set(rel, list);
  }

  // 文件级无环（三色 DFS，环按实际路径打印）
  const state = new Map();
  const stack = [];
  const reported = new Set();
  const visit = (n, trail) => {
    state.set(n, 1);
    trail.push(n);
    for (const e of edges.get(n) ?? []) {
      const s = state.get(e.target) ?? 0;
      if (s === 0) visit(e.target, trail);
      else if (s === 1) {
        const cyc = [...trail.slice(trail.indexOf(e.target)), e.target];
        const key = cyc.join(">");
        if (!reported.has(key)) {
          reported.add(key);
          issues.push({ rule: "ARCH-CYCLE", file: `${label}:${e.target}`, message: `循环依赖：${cyc.join(" → ")}` });
        }
      }
    }
    trail.pop();
    state.set(n, 2);
  };
  for (const rel of fileSet) if ((state.get(rel) ?? 0) === 0) visit(rel, []);

  return { edges, issues };
}

/** 纯函数：喂两组「相对路径 → 源码文本」，返回全部违规。 */
export function checkArch({ server = {}, web = {} } = {}) {
  const issues = [];
  const add = (rule, file, message) => issues.push({ rule, file, message });

  // —— server ——
  {
    const { edges, issues: graphIssues } = analyze("server", server);
    for (const i of graphIssues) add(i.rule, i.file, i.message);
    for (const [from, list] of edges) {
      for (const { spec, target } of list) {
        if (from === "types.ts") {
          add("ARCH-SERVER-TYPES", from, `types.ts 是最底层类型契约，不得 import 项目内模块（${spec}）`);
        }
        if (target === "index.ts") {
          add("ARCH-SERVER-ENTRY", from, `index.ts 是 HTTP 入口，不得被其他源码模块 import（${spec}）`);
        }
        if (target === "kernel.ts" && from !== "index.ts") {
          add("ARCH-SERVER-KERNEL", from, `kernel.ts 只允许被 index.ts import（实际：${from} → ${spec}）`);
        }
      }
    }
  }

  // —— web ——
  {
    const { edges, issues: graphIssues } = analyze("web", web);
    for (const i of graphIssues) add(i.rule, i.file, i.message);
    const ATOMS = new Set(["components/Icon.tsx", "components/BrandMark.tsx"]);
    for (const [from, list] of edges) {
      for (const { spec, target } of list) {
        if (from.startsWith("lib/") && !target.startsWith("lib/")) {
          add("ARCH-WEB-LIB", from, `lib/ 是数据/契约层，不得依赖视图层（${spec}）`);
        }
        if (target === "main.tsx") {
          add("ARCH-WEB-ENTRY", from, `main.tsx 是入口，不得被其他模块 import（${spec}）`);
        }
        if (target === "App.tsx" && from !== "main.tsx") {
          add("ARCH-WEB-ENTRY", from, `App.tsx 只允许被 main.tsx import（实际：${from} → ${spec}）`);
        }
        if (target === "ui/PrismApp.tsx" && from !== "App.tsx") {
          add("ARCH-WEB-ENTRY", from, `ui/PrismApp.tsx 只允许被 App.tsx import（实际：${from} → ${spec}）`);
        }
        if (ATOMS.has(from)) {
          add("ARCH-WEB-ATOM", from, `原子展示组件必须零项目内依赖（实际 import：${spec}）`);
        }
      }
    }
  }
  return issues;
}

/** 读取一个 src 目录为「相对路径 → 源码文本」；排除测试文件。 */
export function readSourceTree(dir) {
  const out = {};
  const walk = (d, base) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      const rel = base ? base + "/" + entry.name : entry.name;
      if (entry.isDirectory()) walk(full, rel);
      else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
        out[rel] = fs.readFileSync(full, "utf8");
      }
    }
  };
  walk(dir, "");
  return out;
}

export function loadRepoTrees(root = REPO_ROOT) {
  return {
    server: readSourceTree(path.join(root, "agent", "server", "src")),
    web: readSourceTree(path.join(root, "agent", "web", "src")),
  };
}

function main() {
  let trees;
  try {
    trees = loadRepoTrees();
  } catch (e) {
    console.error(`[lint-prism-arch] 读不到 agent 源码目录：${e.message}`);
    return 2;
  }
  const serverCount = Object.keys(trees.server).length;
  const webCount = Object.keys(trees.web).length;
  if (!serverCount || !webCount) {
    console.error(`[lint-prism-arch] 源码目录为空（server=${serverCount}, web=${webCount}）—— 路径或选择器错了`);
    return 2;
  }
  const issues = checkArch(trees);
  if (issues.length) {
    console.error(`[lint-prism-arch] ✗ ${issues.length} 处违规：`);
    for (const i of issues) console.error(`  [${i.rule}] ${i.file} — ${i.message}`);
    return 1;
  }
  console.log(`[lint-prism-arch] ✓ server ${serverCount} 文件 / web ${webCount} 文件：0 环、0 违规（分层：types<领域<kernel<index；lib<视图<App<main）`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
