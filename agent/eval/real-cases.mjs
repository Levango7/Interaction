/**
 * 真实模型任务基准（P0）的题集。
 *
 * 与 `agent/eval/cases/*.json` 的区别：
 * - 这里的题由**真实模型**自行决定用哪些工具、怎么改文件，不使用脚本化工具序列；
 * - 每题在临时工作区里复制本仓真实文件，跑完后按磁盘事实 / 最终回答判分；
 * - 12 道题来自本仓日常维护任务：读配置、改默认值、创建/移动/删除文档、搜索工具名、
 *   读大文件（给 compression 臂制造上下文压力）。
 */

export const REAL_CASES = [
  {
    id: "read-max-steps",
    title: "读 config.ts 回答 AGENT_MAX_STEPS 默认值",
    fixtures: ["agent/server/src/config.ts"],
    prompt:
      "Read agent/server/src/config.ts and report the default value used for AGENT_MAX_STEPS. Reply with just the number.",
    check({ finalText }) {
      return /\b12\b/.test(finalText);
    },
  },
  {
    id: "read-default-model",
    title: "读 config.ts 回答 AGENT_MODEL_NAME 默认值",
    fixtures: ["agent/server/src/config.ts"],
    prompt:
      "Read agent/server/src/config.ts and report the default value used for AGENT_MODEL_NAME. Reply with just the model name.",
    check({ finalText }) {
      return finalText.includes("gpt-4.1-mini");
    },
  },
  {
    id: "read-cron-null",
    title: "读 cron.ts 回答无匹配时间时的返回值",
    fixtures: ["agent/server/src/cron.ts"],
    prompt:
      "Read agent/server/src/cron.ts. What does nextCronTime return when no matching time is found within its search horizon? Reply with the literal JavaScript value only.",
    check({ finalText }) {
      return /\bnull\b/.test(finalText);
    },
  },
  {
    id: "edit-max-steps",
    title: "改 config.ts 的 AGENT_MAX_STEPS 默认值 12 → 16",
    fixtures: ["agent/server/src/config.ts"],
    prompt:
      "In agent/server/src/config.ts, change the default value of AGENT_MAX_STEPS from 12 to 16. Make only that change, then reply done.",
    check({ files }) {
      const text = files["agent/server/src/config.ts"] ?? "";
      return text.includes('envNumber("AGENT_MAX_STEPS", 16)');
    },
  },
  {
    id: "edit-timeout",
    title: "改 config.ts 的 AGENT_MODEL_TIMEOUT_MS 默认值 120_000 → 90_000",
    fixtures: ["agent/server/src/config.ts"],
    prompt:
      "In agent/server/src/config.ts, change the default value of AGENT_MODEL_TIMEOUT_MS from 120_000 to 90_000. Make only that change, then reply done.",
    check({ files }) {
      const text = files["agent/server/src/config.ts"] ?? "";
      return text.includes('envNumber("AGENT_MODEL_TIMEOUT_MS", 90_000)');
    },
  },
  {
    id: "edit-context-messages",
    title: "改 config.ts 的 AGENT_MAX_CONTEXT_MESSAGES 默认值 80 → 64",
    fixtures: ["agent/server/src/config.ts"],
    prompt:
      "In agent/server/src/config.ts, change the default value of AGENT_MAX_CONTEXT_MESSAGES from 80 to 64. Make only that change, then reply done.",
    check({ files }) {
      const text = files["agent/server/src/config.ts"] ?? "";
      return text.includes('envNumber("AGENT_MAX_CONTEXT_MESSAGES", 64)');
    },
  },
  {
    id: "edit-two-defaults",
    title: "一次改两处默认值（MAX_CONCURRENT 4→2、MAX_RUN_MS 30→20 分钟）",
    fixtures: ["agent/server/src/config.ts"],
    prompt:
      "In agent/server/src/config.ts, change the default of AGENT_MAX_CONCURRENT from 4 to 2 and AGENT_MAX_RUN_MS from 30 * 60 * 1000 to 20 * 60 * 1000. Make only those two changes, then reply done.",
    check({ files }) {
      const text = files["agent/server/src/config.ts"] ?? "";
      return (
        text.includes('envNumber("AGENT_MAX_CONCURRENT", 2)') &&
        text.includes('envNumber("AGENT_MAX_RUN_MS", 20 * 60 * 1000)')
      );
    },
  },
  {
    id: "create-doc",
    title: "新建 docs/operational-note.md（标题 + approval 提及）",
    fixtures: [],
    prompt:
      "Create docs/operational-note.md with a top-level heading `# Operational Note` and a short sentence that mentions `approval`. Then reply done.",
    check({ files }) {
      const text = files["docs/operational-note.md"] ?? "";
      return /^# Operational Note\b/m.test(text) && /approval/i.test(text);
    },
  },
  {
    id: "move-doc",
    title: "把 docs/old-note.md 移到 docs/new-note.md 且内容不变",
    fixtures: [],
    extraFiles: {
      "docs/old-note.md": "# Old note\n\nKeep this content exactly.\n",
    },
    prompt:
      "Move docs/old-note.md to docs/new-note.md without changing its content. Then reply done.",
    check({ files }) {
      return (
        files["docs/new-note.md"] === "# Old note\n\nKeep this content exactly.\n" &&
        files["docs/old-note.md"] === undefined
      );
    },
  },
  {
    id: "delete-doc",
    title: "删除 docs/deprecated.md",
    fixtures: [],
    extraFiles: { "docs/deprecated.md": "obsolete\n" },
    prompt: "Delete docs/deprecated.md. Then reply done.",
    check({ files }) {
      return files["docs/deprecated.md"] === undefined;
    },
  },
  {
    id: "search-state-tool",
    title: "搜索 working-state-tool 的注册工具名",
    fixtures: ["agent/server/src/working-state-tool.ts"],
    prompt:
      "Search the workspace for the registered name of the working-state tool and reply with that exact tool name only.",
    check({ finalText }) {
      return finalText.includes("state_update");
    },
  },
  {
    id: "read-kernel-max-run",
    title: "读大文件 kernel.ts，回答默认 run 时长（分钟）",
    fixtures: ["agent/server/src/kernel.ts"],
    prompt:
      "Read agent/server/src/kernel.ts and report the default run duration in minutes used when maxRunDurationMs is not provided. Reply with just the number.",
    check({ finalText }) {
      return /\b30\b/.test(finalText);
    },
  },
];

export const ARMS = [
  {
    id: "baseline",
    title: "baseline（无 verifier，默认上下文预算）",
    verifier: false,
    contextTokenBudget: 12_000,
    maxContextMessages: 40,
  },
  {
    id: "verifier",
    title: "verifier（开启完成前独立验证）",
    verifier: true,
    contextTokenBudget: 12_000,
    maxContextMessages: 40,
  },
  {
    id: "compression",
    title: "compression（低上下文预算，触发压缩索引）",
    verifier: false,
    /* 2026-12-28 校准：内核「上下文硬预算收口」（M-1）后，固定开销（system prompt +
     * tools schema + 首条用户消息）≈2.7k tokens，预算低于该地板会 fail-closed
     * （「context exceeds token budget (2742 > 1000) even after trimming messages」）——
     * 12-20 的 1_000 预算在新内核上全部起跑即失败（0/12 run_error，非模型问题）。
     * 抬到 4_000：仍在固定开销之上留有 ~1.2k 工作余量，工具结果超限时照旧触发裁剪/压缩。 */
    contextTokenBudget: 4_000,
    maxContextMessages: 8,
  },
];
