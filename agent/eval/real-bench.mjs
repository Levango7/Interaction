#!/usr/bin/env node
/**
 * Prism 真实模型任务基准（P0，opt-in）。
 *
 * 与 `run.mjs` 的区别：
 * - **真实网络**：不 import no-egress，调 OpenAI-compatible 端点；
 * - 真实模型自行决定工具调用，不用脚本模型；
 * - 15 道题（12 道本仓维护任务 + 3 道 debug 闭环题）× 3 组（baseline / verifier / compression）。
 *
 * 用法（密钥只从环境变量读，不落盘、不打印）：
 *   PRISM_REAL_BENCH_CONFIRM=1 \
 *   AGENT_MODEL_BASE_URL=https://openrouter.ai/api/v1 \
 *   AGENT_MODEL_API_KEY=... \
 *   AGENT_MODEL_NAME=<free model> \
 *   AGENT_VERIFIER_MODEL_NAME=<another free model> \
 *   node agent/eval/real-bench.mjs --repeat 1
 *
 * 选项：--arms baseline,verifier,compression | --only <substr> | --repeat <n> | --no-write
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveTsxCli, repoRoot } from "./lib/paths.mjs";

if (process.env.PRISM_REAL_BENCH_TSX !== "1") {
  let tsx;
  try {
    tsx = resolveTsxCli();
  } catch (error) {
    process.stderr.write(String(error?.message ?? error) + "\n");
    process.exit(2);
  }
  const child = spawnSync(
    process.execPath,
    [tsx, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: "inherit", env: { ...process.env, PRISM_REAL_BENCH_TSX: "1" } },
  );
  process.exit(child.status ?? 1);
}

/* ------------------------------------------------------------------ *
 * 以下只在 tsx 下执行
 * ------------------------------------------------------------------ */

const { AgentKernel } = await import("../server/src/kernel.js");
const { EventBus } = await import("../server/src/events.js");
const { AgentStore } = await import("../server/src/store.js");
const { ToolRegistry } = await import("../server/src/tool-registry.js");
const { OpenAIModel } = await import("../server/src/model.js");
const { buildSystemPrompt } = await import("../server/src/prompts.js");
const { REAL_CASES, ARMS } = await import("./real-cases.mjs");
const { classifyRow, countFailures } = await import("./lib/failure-class.mjs");
const { summarizeRoi, renderRoiSection } = await import("./lib/roi.mjs");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv) {
  const out = { arms: null, only: null, repeat: 1, write: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--arms") out.arms = String(argv[++i] ?? "").split(",").filter(Boolean);
    else if (arg === "--only") out.only = String(argv[++i] ?? "");
    else if (arg === "--repeat") out.repeat = Math.max(1, Number(argv[++i] ?? 1));
    else if (arg === "--no-write") out.write = false;
    else {
      console.error("unknown arg: " + arg);
      process.exit(2);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (process.env.PRISM_REAL_BENCH_CONFIRM !== "1") {
  console.error(
    "Refusing to call a real model endpoint without PRISM_REAL_BENCH_CONFIRM=1.",
  );
  process.exit(2);
}

const baseUrl = process.env.AGENT_MODEL_BASE_URL;
const apiKey = process.env.AGENT_MODEL_API_KEY;
const modelName = process.env.AGENT_MODEL_NAME;
const verifierModelName = process.env.AGENT_VERIFIER_MODEL_NAME || modelName;
if (!baseUrl || !apiKey || !modelName) {
  console.error(
    "Missing env: AGENT_MODEL_BASE_URL, AGENT_MODEL_API_KEY, AGENT_MODEL_NAME are required.",
  );
  process.exit(2);
}

const arms = ARMS.filter((arm) => !args.arms || args.arms.includes(arm.id));
const cases = REAL_CASES.filter((caseDef) => !args.only || caseDef.id.includes(args.only));
if (arms.length === 0 || cases.length === 0) {
  console.error("No arms or cases selected.");
  process.exit(2);
}

function makeModel(name) {
  return new OpenAIModel({
    baseUrl,
    apiKey,
    model: name,
    temperature: 0,
    timeoutMs: 120_000,
    minIntervalMs: 300,
  });
}

async function readWorkspaceFiles(workspace) {
  const files = {};
  const walk = async (dir) => {
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(workspace, full).split(path.sep).join("/");
        files[rel] = await fsp.readFile(full, "utf8");
      }
    }
  };
  await walk(workspace);
  return files;
}

async function runOne(caseDef, arm) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "prism-real-bench-"));
  const workspace = path.join(root, "workspace");
  const started = Date.now();
  let store = null;
  try {
    await fsp.mkdir(workspace, { recursive: true });
    for (const rel of caseDef.fixtures ?? []) {
      const src = path.join(repoRoot, rel);
      const dst = path.join(workspace, rel);
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      await fsp.copyFile(src, dst);
    }
    for (const [rel, content] of Object.entries(caseDef.extraFiles ?? {})) {
      const dst = path.join(workspace, rel);
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      await fsp.writeFile(dst, content, "utf8");
    }

    store = new AgentStore(path.join(root, "agent.db"), workspace);
    const bus = new EventBus();
    const tools = new ToolRegistry();
    const model = makeModel(modelName);
    const verifierModel = arm.verifier ? makeModel(verifierModelName) : null;
    const systemPrompt = buildSystemPrompt({
      workspaceRoot: workspace,
      modelName: model.name,
      shellEnabled: false,
    });
    const kernel = new AgentKernel({
      store,
      bus,
      tools,
      model,
      ...(verifierModel ? { verifier: { model: verifierModel, timeoutMs: 60_000 } } : {}),
      workspaceRoot: workspace,
      systemPrompt,
      maxSteps: 10,
      maxContextMessages: arm.maxContextMessages,
      contextTokenBudget: arm.contextTokenBudget,
      maxRunDurationMs: 120_000,
    });
    const session = store.createSession({ model: model.name, workspace });
    const events = [];
    const unsubscribe = bus.subscribe(session.id, (event) => {
      events.push({ type: event.type, payload: event.payload ?? {} });
    });

    let runId = null;
    let startError = null;
    try {
      const startedRun = await kernel.startRun(session.id, caseDef.prompt, {
        permissionMode: "acceptEdits",
        mode: "code",
      });
      runId = startedRun.runId;
    } catch (error) {
      startError = error instanceof Error ? error.message : String(error);
    }

    let approvals = 0;
    if (runId) {
      const deadline = Date.now() + 150_000;
      while (Date.now() < deadline) {
        const status = store.getSession(session.id)?.status;
        if (status === "waiting_approval") {
          const pending = store
            .listApprovals(session.id)
            .filter((item) => item.status === "pending" && item.runId === runId);
          if (pending.length > 0) {
            approvals += 1;
            await kernel.resolveApproval(pending[0].id, "approved");
            await sleep(20);
            continue;
          }
        }
        if (status === "idle" || status === "failed" || status === "cancelled") break;
        await sleep(50);
      }
    }

    unsubscribe();
    const messages = store.listMessages(session.id);
    const finalMessage = [...messages]
      .reverse()
      .find((message) => message.role === "assistant" && String(message.content ?? "").trim());
    const finalText = String(finalMessage?.content ?? "");
    const files = await readWorkspaceFiles(workspace);
    const usageEvent = [...events].reverse().find((event) => event.type === "usage.updated");
    const usage = usageEvent?.payload?.usage ?? null;
    const failedEvent = [...events].reverse().find((event) => event.type === "run.failed");
    const runError = failedEvent?.payload?.message ?? null;
    const toolCalls =
      events.filter((event) => event.type === "tool.started").length ||
      messages.filter((message) => message.role === "tool").length;
    const steps = messages.filter((message) => message.role === "assistant").length;
    const finalStatus = store.getSession(session.id)?.status ?? null;
    let checkPassed = false;
    let checkError = null;
    try {
      checkPassed = Boolean(caseDef.check({ finalText, files, workspace }));
    } catch (error) {
      checkError = error instanceof Error ? error.message : String(error);
    }
    /* 判据通过但 run 因 step limit / time budget 失败不算成功。 */
    const success =
      checkPassed && finalStatus === "idle" && !startError && !runError;

    const row = {
      caseId: caseDef.id,
      title: caseDef.title,
      success,
      failureClass: classifyRow({ success, startError, runError, checkError }),
      checkPassed,
      checkError,
      startError,
      runError,
      finalStatus,
      steps,
      toolCalls,
      approvals,
      usage: usage
        ? {
            inputTokens: usage.inputTokens ?? null,
            outputTokens: usage.outputTokens ?? null,
            totalTokens: usage.totalTokens ?? null,
          }
        : null,
      durationMs: Date.now() - started,
      finalTextPreview: finalText.slice(0, 200),
    };
    return row;
  } finally {
    try {
      store?.close();
    } catch {
      /* already closed */
    }
    try {
      await fsp.rm(root, { recursive: true, force: true });
    } catch {
      /* Windows 句柄未释放时忽略清理失败 */
    }
  }
}

function summarize(rows) {
  const avg = (values) =>
    values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  const tokenRows = rows.filter((row) => row.usage);
  return {
    runs: rows.length,
    success: rows.filter((row) => row.success).length,
    successRate: rows.length ? rows.filter((row) => row.success).length / rows.length : 0,
    failures: countFailures(rows),
    roi: summarizeRoi(rows),
    avgSteps: avg(rows.map((row) => row.steps)),
    avgToolCalls: avg(rows.map((row) => row.toolCalls)),
    avgApprovals: avg(rows.map((row) => row.approvals)),
    avgInputTokens: tokenRows.length ? avg(tokenRows.map((row) => row.usage.inputTokens ?? 0)) : null,
    avgOutputTokens: tokenRows.length ? avg(tokenRows.map((row) => row.usage.outputTokens ?? 0)) : null,
    avgDurationMs: avg(rows.map((row) => row.durationMs)),
  };
}

const results = [];
for (const arm of arms) {
  const rows = [];
  for (let repeat = 0; repeat < args.repeat; repeat++) {
    for (const caseDef of cases) {
      const row = await runOne(caseDef, arm);
      rows.push(row);
      process.stdout.write(
        `[${arm.id}] ${caseDef.id} ${row.success ? "PASS" : "FAIL(" + row.failureClass + ")"} ` +
          `steps=${row.steps} tools=${row.toolCalls} ` +
          `tokens=${row.usage ? `${row.usage.inputTokens ?? 0}+${row.usage.outputTokens ?? 0}` : "n/a"} ` +
          `ms=${row.durationMs}\n`,
      );
    }
  }
  results.push({ arm, summary: summarize(rows), rows });
}

const gitSha = (() => {
  const proc = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  return proc.status === 0 ? String(proc.stdout ?? "").trim() : null;
})();

const report = {
  generatedAt: new Date().toISOString(),
  gitSha,
  endpointHost: new URL(baseUrl).host,
  model: modelName,
  verifierModel: verifierModelName,
  arms: results,
};

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "real-baseline");
if (args.write) {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
  const lines = [
    "# Prism 真实模型任务基准",
    "",
    `- 生成时间：${report.generatedAt}`,
    `- 基线 commit：${report.gitSha ?? "unknown"}`,
    `- 端点：${report.endpointHost}`,
    `- 模型：\`${report.model}\`；验证模型：\`${report.verifierModel}\``,
    "",
    `失败类型口径：\`step_limit\`/\`time_budget\` = 预算饿死（文件可能已改对，属 harness 校准问题）；`,
    "`run_error` = 端点/工具/内核错误；`check_failed` = run 正常结束但判据不通过（模型能力失败）。",
    "",
    "| 组 | 成功率 | 失败分类 | 平均步数 | 平均工具调用 | 平均审批 | 平均 input/output tokens | 平均耗时 ms |",
    "|---|---|---|---|---|---|---|---|",
  ];
  for (const item of results) {
    const s = item.summary;
    const failureNote = Object.entries(s.failures)
      .filter(([cls, count]) => cls !== "pass" && count > 0)
      .map(([cls, count]) => `${cls}×${count}`)
      .join(" ");
    lines.push(
      `| ${item.arm.id} | ${s.success}/${s.runs} (${Math.round(s.successRate * 100)}%) | ` +
        `${failureNote || "—"} | ` +
        `${s.avgSteps.toFixed(1)} | ${s.avgToolCalls.toFixed(1)} | ${s.avgApprovals.toFixed(1)} | ` +
        `${s.avgInputTokens == null ? "n/a" : Math.round(s.avgInputTokens)} / ` +
        `${s.avgOutputTokens == null ? "n/a" : Math.round(s.avgOutputTokens)} | ` +
        `${Math.round(s.avgDurationMs)} |`,
    );
  }
  lines.push("");
  lines.push(...renderRoiSection(results));
  lines.push("## 逐题结果", "");
  for (const item of results) {
    lines.push(`### ${item.arm.id}`, "");
    lines.push("| 题目 | 结果 | 失败类型 | 判据 | 步数 | 工具 | tokens(in/out) | 耗时 ms | 备注 |");
    lines.push("|---|---|---|---|---|---|---|---|---|");
    for (const row of item.rows) {
      lines.push(
        `| ${row.caseId} | ${row.success ? "PASS" : "FAIL"} | ${row.failureClass} | ` +
          `${row.checkPassed ? "pass" : "fail"} | ${row.steps} | ${row.toolCalls} | ` +
          `${row.usage ? `${row.usage.inputTokens ?? "?"}/${row.usage.outputTokens ?? "?"}` : "n/a"} | ` +
          `${row.durationMs} | ${row.checkError ?? row.startError ?? row.runError ?? ""} |`,
      );
    }
    lines.push("");
  }
  fs.writeFileSync(path.join(outDir, "report.md"), lines.join("\n") + "\n");
  console.log("wrote " + path.join(outDir, "report.{json,md}"));
}
