/**
 * 路径解析 —— 评测集只依赖仓库里已有的东西，不引入任何新依赖。
 *
 * 依赖前提（全部已核实，见 README「依赖」一节）：
 *   - `agent/node_modules/tsx`（agent/server 的 devDependency，已安装）
 *   - `agent/node_modules/zod`（内核工具 schema 依赖）
 * 评测集**不**自带 package.json，**不**跑 npm install，**不**改任何既有清单。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const evalRoot = path.resolve(here, "..");
export const agentRoot = path.resolve(evalRoot, "..");
export const repoRoot = path.resolve(agentRoot, "..");
export const serverRoot = path.join(agentRoot, "server");
export const serverSrc = path.join(serverRoot, "src");
export const casesDir = path.join(evalRoot, "cases");
export const baselineDir = path.join(evalRoot, "baseline");
export const noEgressGuard = path.join(evalRoot, "lib", "no-egress.mjs");

/**
 * 找 tsx 的 CLI 入口。评测集需要直接 import `agent/server/src/*.ts`
 * （内核源码），因此必须有一个 TS 运行器；内核自己的测试用的也是 tsx。
 */
export function resolveTsxCli() {
  const candidates = [
    path.join(agentRoot, "node_modules", "tsx", "dist", "cli.mjs"),
    path.join(serverRoot, "node_modules", "tsx", "dist", "cli.mjs"),
    path.join(repoRoot, "node_modules", "tsx", "dist", "cli.mjs"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    "找不到 tsx（agent/node_modules/tsx/dist/cli.mjs）。" +
      "评测集需要它来 import agent/server/src 的 TypeScript 源码。" +
      "请先在 agent/ 下安装既有依赖（评测集自身不引入依赖）。",
  );
}

/** 内核 HTTP 入口（源码，不是构建产物 —— 评的是 commit 里的源码）。 */
export function kernelEntry() {
  return path.join(serverSrc, "index.ts");
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
