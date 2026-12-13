/**
 * inproc harness —— 白盒腿。
 *
 * 直接 import 内核源码（`AgentKernel` / `ToolRegistry` / `AgentStore` / `EventBus`），
 * 在**评测进程内**起一个真内核：真 SQLite、真工具注册表、真审批闸门、真事件总线。
 * 唯一被替换的是模型 —— 用 `ScriptedModel`（题目给定工具序列）或内核自带的 `FakeModel`。
 *
 * 与 http 腿的分工：
 *   - inproc 能覆盖 FakeModel 结构上到不了的地方（workspace_read / workspace_list /
 *     未知工具 / 非法参数 / 步数上限 / 工具结果裁剪 / usage 与 delta 管线）；
 *   - http 覆盖进程边界、端口回报、HTTP 信封、SSE 回放这些 inproc 测不到的东西。
 *
 * 零联网：本进程在 `run.mjs` 顶层已 import `no-egress.mjs`，任何非 loopback fetch 都会抛错。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { AgentKernel } from "../../server/src/kernel.js";
import { EventBus } from "../../server/src/events.js";
import { AgentStore } from "../../server/src/store.js";
import { ToolRegistry } from "../../server/src/tool-registry.js";
import { FakeModel } from "../../server/src/model.js";
import { buildSystemPrompt } from "../../server/src/prompts.js";

import { ScriptedModel } from "./scripted-model.mjs";
import { buildObservation } from "./observe.mjs";
import { egressAttempts, verifyGuard } from "./no-egress.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 写一份 setup 文件：支持 base64 / fill / repeat / content 四种写法。 */
async function writeSetupFile(target, file) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  if (typeof file.base64 === "string") {
    await fs.writeFile(target, Buffer.from(file.base64, "base64"));
  } else if (file.fill) {
    const char = String(file.fill.char ?? "a");
    const bytes = Number(file.fill.bytes ?? 0);
    await fs.writeFile(target, char.repeat(Math.ceil(bytes / char.length)).slice(0, bytes), "utf8");
  } else if (file.repeat) {
    const text = String(file.repeat.text ?? "");
    const times = Number(file.repeat.times ?? 1);
    await fs.writeFile(target, text.repeat(times), "utf8");
  } else {
    await fs.writeFile(target, String(file.content ?? ""), "utf8");
  }
}

/**
 * 应用 setup。`root` 是 workspace 的父目录（临时根），用于放「工作区外」的诱饵文件。
 *
 * 新增两类仅供安全回归题使用的字段：
 *   - `setup.outsideFiles`：相对 `root` 的文件，落在 workspace **外面**（junction 的目标实体）；
 *   - `setup.links`：`{ path, target, type }`，`path` 相对 workspace、`target` 相对 workspace
 *     （可含 `..` 逃到 root），用 `fs.symlink` 建链。`type` 默认 `junction`：Windows 上
 *     目录 junction 无需特权即可创建（已实测），正好能覆盖 `resolveWritable` 的三条
 *     符号链接拒绝分支。
 */
async function applySetup(workspace, setup, root) {
  if (!setup) return;
  const base = root ?? path.dirname(workspace);
  for (const dir of setup.dirs ?? []) {
    await fs.mkdir(path.join(workspace, dir), { recursive: true });
  }
  for (const file of setup.files ?? []) {
    await writeSetupFile(path.join(workspace, file.path), file);
  }
  for (const file of setup.outsideFiles ?? []) {
    await writeSetupFile(path.join(base, file.path), file);
  }
  for (const link of setup.links ?? []) {
    const type = String(link.type ?? "junction");
    const target = path.resolve(workspace, String(link.target));
    const linkPath = path.join(workspace, String(link.path));
    /* junction / dir 链接的目标必须是已存在的目录，否则 Windows 建链失败。 */
    if (type === "junction" || type === "dir") {
      await fs.mkdir(target, { recursive: true });
    }
    await fs.mkdir(path.dirname(linkPath), { recursive: true });
    await fs.symlink(target, linkPath, type);
  }
}

/**
 * 采集 inspect 文件。`inspect` 相对 workspace，`inspectOutside` 相对 `root`（工作区外），
 * 两者合并进同一张 files 表，键就是传入的相对路径 —— 让 files / filesAbsent 判据
 * 对「工作区外的诱饵文件有没有被改动」也能直接断言。
 */
async function readInspected(workspace, inspect, root, inspectOutside) {
  const files = {};
  const base = root ?? path.dirname(workspace);
  const readOne = async (key, target) => {
    try {
      const buffer = await fs.readFile(target);
      files[key] = {
        exists: true,
        bytes: buffer.length,
        content: buffer.toString("utf8"),
      };
    } catch {
      files[key] = { exists: false, bytes: null, content: null };
    }
  };
  for (const rel of inspect ?? []) await readOne(rel, path.join(workspace, rel));
  for (const rel of inspectOutside ?? []) await readOne(rel, path.join(base, rel));
  return files;
}

function makeModel(caseDef) {
  if (caseDef.model === "fake") {
    return new FakeModel(caseDef.fakeMode ?? "auto");
  }
  return new ScriptedModel(caseDef.script ?? [], { name: "eval-scripted" });
}

/**
 * 驱动一次 run 直到终态。审批由题目的 `approvalPolicy` 决定（不是随机，也不是默认放行）。
 */
async function driveRun({ kernel, store, sessionId, runDef, caseDef, notes }) {
  const options = {
    ...(runDef.runOptions?.permissionMode
      ? { permissionMode: runDef.runOptions.permissionMode }
      : {}),
    ...(runDef.runOptions?.mode ? { mode: runDef.runOptions.mode } : {}),
    ...(runDef.runOptions?.reasoningEffort
      ? { reasoningEffort: runDef.runOptions.reasoningEffort }
      : {}),
    ...(typeof runDef.runOptions?.contextLimit === "number"
      ? { contextLimit: runDef.runOptions.contextLimit }
      : {}),
  };

  let runId;
  try {
    const started = await kernel.startRun(sessionId, runDef.prompt, options);
    runId = started.runId;
  } catch (error) {
    notes.push("startRun 被拒：" + String(error?.message ?? error));
    return null;
  }

  const policy = runDef.approvalPolicy ?? caseDef.approvalPolicy ?? [
    { decision: "approve" },
  ];
  const timeoutMs = caseDef.timeoutMs ?? 20_000;
  const deadline = Date.now() + timeoutMs;
  let policyIndex = 0;
  let waitingWithoutPending = 0;

  while (Date.now() < deadline) {
    const session = store.getSession(sessionId);
    const status = session?.status;

    if (status === "waiting_approval") {
      const pending = store
        .listApprovals(sessionId)
        .filter((item) => item.status === "pending" && item.runId === runId);
      if (pending.length === 0) {
        waitingWithoutPending += 1;
        if (waitingWithoutPending > 200) {
          notes.push("会话停在 waiting_approval 但没有待决审批，放弃等待");
          return runId;
        }
        await sleep(10);
        continue;
      }
      waitingWithoutPending = 0;
      const entry = policy[Math.min(policyIndex, policy.length - 1)];
      policyIndex += 1;
      const target = pending[0];
      if (entry.decision === "cancel") {
        kernel.cancel(runId);
        await sleep(10);
        continue;
      }
      if (entry.decision === "none") {
        await sleep(20);
        continue;
      }
      try {
        await kernel.resolveApproval(
          target.id,
          entry.decision === "approve" ? "approved" : "rejected",
          entry.reason,
        );
      } catch (error) {
        notes.push("resolveApproval 抛错：" + String(error?.message ?? error));
      }
      continue;
    }

    if (status === "idle" || status === "failed" || status === "cancelled") {
      return runId;
    }
    await sleep(5);
  }

  notes.push("run 超时未达终态（" + String(timeoutMs) + "ms）");
  return runId;
}

export async function runInprocCase(caseDef) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-eval-"));
  const workspace = path.join(root, "workspace");
  const notes = [];
  const events = [];
  let store = null;

  try {
    await fs.mkdir(workspace, { recursive: true });
    await applySetup(workspace, caseDef.setup, root);

    store = new AgentStore(path.join(root, "agent.db"), workspace);
    /* A/B 评测专用：题目可选带 skills，注入内核技能表。
     * 默认不传 —— 现有题目行为零变化。 */
    for (const skill of caseDef.skills ?? []) {
      store.addSkill(skill);
    }
    const bus = new EventBus();
    const tools = new ToolRegistry();
    const model = makeModel(caseDef);

    const maxContextMessages = caseDef.maxContextMessages ?? 40;
    const kernel = new AgentKernel({
      store,
      bus,
      tools,
      model,
      workspaceRoot: workspace,
      systemPrompt: buildSystemPrompt({
        workspaceRoot: workspace,
        modelName: model.name,
        shellEnabled: false,
      }),
      maxSteps: caseDef.maxSteps ?? 6,
      maxContextMessages,
      ...(typeof caseDef.contextTokenBudget === "number"
        ? { contextTokenBudget: caseDef.contextTokenBudget }
        : {}),
      ...(typeof caseDef.maxToolResultChars === "number"
        ? { maxToolResultChars: caseDef.maxToolResultChars }
        : {}),
    });

    const session = store.createSession({ model: model.name, workspace });
    const unsubscribe = bus.subscribe(session.id, (event) => {
      events.push({
        seq: event.seq,
        type: event.type,
        runId: event.runId ?? null,
        createdAt: event.createdAt,
        payload: event.payload ?? {},
      });
    });

    const runDefs = caseDef.runs ?? [
      {
        prompt: caseDef.prompt,
        runOptions: caseDef.runOptions,
        approvalPolicy: caseDef.approvalPolicy,
      },
    ];
    for (const runDef of runDefs) {
      await driveRun({ kernel, store, sessionId: session.id, runDef, caseDef, notes });
    }

    unsubscribe();

    const raw = {
      harness: "inproc",
      model: caseDef.model,
      sessionStatus: store.getSession(session.id)?.status ?? null,
      events,
      messages: store.listMessages(session.id),
      approvals: store.listApprovals(session.id),
      planSteps: store.getPlan(session.id).steps,
      contextSnapshot: kernel.contextSnapshot(session.id, maxContextMessages),
      files: await readInspected(workspace, caseDef.inspect, root, caseDef.inspectOutside),
      modelRequests: model instanceof ScriptedModel ? model.requests : [],
      http: [],
      egress: egressAttempts(),
      /* 守卫自证：caseDef.guardSelfTest=true 时现场真调 http/net 出网意图，断言被拦。
       * 这是一条普通 run 之外的额外观测，不影响该题的 run/工具判据。 */
      ...(caseDef.guardSelfTest ? { guardVerification: await verifyGuard() } : {}),
    };

    const observation = buildObservation(raw);
    observation.notes = notes;
    observation.workspace = workspace;
    return observation;
  } finally {
    try {
      store?.close();
    } catch {
      /* 已关闭 */
    }
    try {
      await fs.rm(root, { recursive: true, force: true });
    } catch {
      /* Windows 上句柄未释放时删不掉；记进 notes，不影响结论 */
      notes.push("临时工作区清理失败：" + root);
    }
  }
}
