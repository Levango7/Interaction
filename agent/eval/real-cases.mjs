/**
 * 真实模型任务基准（P0）的题集。
 *
 * 与 `agent/eval/cases/*.json` 的区别：
 * - 这里的题由**真实模型**自行决定用哪些工具、怎么改文件，不使用脚本化工具序列；
 * - 每题在临时工作区里复制本仓真实文件，跑完后按磁盘事实 / 最终回答判分；
 * - 12 道题来自本仓日常维护任务：读配置、改默认值、创建/移动/删除文档、搜索工具名、
 *   读大文件（给 compression 臂制造上下文压力）；
 * - 3 道 debug 闭环题（`debug-*`）：工作区里给出带 bug 的源码 + node:test 测试 +
 *   真实失败输出/异常栈（`debug-output.txt`）；模型读报错 → 定位 → 改源码；判据在
 *   临时工作区真跑 `node --test`（退出码 0 通过）且要求测试文件未被改动（防改测试）。
 */
import { spawnSync } from "node:child_process";

/** debug 题判据：测试文件必须保持原样（改测试=假绿），并在 workspace 真跑 node --test。 */
function debugTestCheck({ files, workspace, testPath, testSource }) {
  if (files[testPath] !== testSource) return false;
  // 剥掉 NODE_TEST_CONTEXT：本 check 自己可能跑在 `node --test` 子进程里（单测/门禁），
  // 不剥的话嵌套 `node --test` 会报 "called recursively within a test file. skipping
  // running files" 并以 0 退出 —— 判据在 buggy 状态假通过。
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ["--test", testPath], {
    cwd: workspace,
    encoding: "utf8",
    timeout: 30_000,
    env,
  });
  return run.status === 0;
}

const DEBUG_DURATION_TEST = `import assert from "node:assert/strict";
import test from "node:test";
import { parseDuration } from "../src/duration.mjs";

test("parses minutes and seconds", () => {
  assert.equal(parseDuration("1:30"), 90);
  assert.equal(parseDuration("0:05"), 5);
  assert.equal(parseDuration("10:00"), 600);
});
`;

const DEBUG_SLUGIFY_TEST = `import assert from "node:assert/strict";
import test from "node:test";
import { slugify } from "../src/slugify.mjs";

test("lowercases and hyphenates", () => {
  assert.equal(slugify("Hello World"), "hello-world");
  assert.equal(slugify("  A  B  "), "a-b");
});
`;

const DEBUG_INITIALS_TEST = `import assert from "node:assert/strict";
import test from "node:test";
import { initials } from "../src/initials.mjs";

test("full name gives two initials", () => {
  assert.equal(initials({ firstName: "ada", lastName: "lovelace" }), "AL");
});

test("missing last name gives one initial", () => {
  assert.equal(initials({ firstName: "ada" }), "A");
});
`;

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
  {
    id: "debug-duration",
    title: "读测试失败输出，修复 parseDuration 的单位 bug（秒×1000）",
    fixtures: [],
    extraFiles: {
      "src/duration.mjs": `export function parseDuration(text) {
  const [minutes, seconds] = text.split(":").map(Number);
  return minutes * 60 + seconds * 1000;
}
`,
      "tests/duration.test.mjs": DEBUG_DURATION_TEST,
      "debug-output.txt": `$ node --test tests/duration.test.mjs

✖ parses minutes and seconds
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  30060 !== 90

      at TestContext.<anonymous> (tests/duration.test.mjs:6:10)
      at Test.runInAsyncScope (node:internal/test_runner/test:897:14)
      ...
ℹ tests 1
ℹ pass 0
ℹ fail 1
`,
    },
    prompt:
      "The test in tests/duration.test.mjs fails with the output shown in debug-output.txt. Read the failing output and the source, then fix the bug in src/duration.mjs so the tests pass. Do not modify the test file. There is no shell or terminal in this workspace, so you cannot run commands or tests yourself; the harness will run them after you reply. Reply done when the fix is in place.",
    check({ files, workspace }) {
      return debugTestCheck({
        files,
        workspace,
        testPath: "tests/duration.test.mjs",
        testSource: DEBUG_DURATION_TEST,
      });
    },
  },
  {
    id: "debug-slugify",
    title: "读断言差异，修复 slugify 缺 lowercase 的 bug",
    fixtures: [],
    extraFiles: {
      "src/slugify.mjs": `export function slugify(text) {
  return text.trim().replace(/\\s+/g, "-");
}
`,
      "tests/slugify.test.mjs": DEBUG_SLUGIFY_TEST,
      "debug-output.txt": `$ node --test tests/slugify.test.mjs

✖ lowercases and hyphenates
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  + actual - expected

  + 'Hello-World'
  - 'hello-world'

      at TestContext.<anonymous> (tests/slugify.test.mjs:6:10)
      at Test.runInAsyncScope (node:internal/test_runner/test:897:14)
      ...
ℹ tests 1
ℹ pass 0
ℹ fail 1
`,
    },
    prompt:
      "The test in tests/slugify.test.mjs fails with the output shown in debug-output.txt. Read the failing output and the source, then fix the bug in src/slugify.mjs so the tests pass. Do not modify the test file. There is no shell or terminal in this workspace, so you cannot run commands or tests yourself; the harness will run them after you reply. Reply done when the fix is in place.",
    check({ files, workspace }) {
      return debugTestCheck({
        files,
        workspace,
        testPath: "tests/slugify.test.mjs",
        testSource: DEBUG_SLUGIFY_TEST,
      });
    },
  },
  {
    id: "debug-initials",
    title: "读 TypeError 栈，修复 initials 对缺失 lastName 的解构 bug",
    fixtures: [],
    extraFiles: {
      "src/initials.mjs": `export function initials(person) {
  const first = person.firstName[0].toUpperCase();
  const last = person.lastName[0].toUpperCase();
  return first + last;
}
`,
      "tests/initials.test.mjs": DEBUG_INITIALS_TEST,
      "debug-output.txt": `$ node --test tests/initials.test.mjs

✔ full name gives two initials
✖ missing last name gives one initial
  TypeError [Error]: Cannot read properties of undefined (reading '0')
      at initials (src/initials.mjs:3:31)
      at TestContext.<anonymous> (tests/initials.test.mjs:10:16)
      at Test.runInAsyncScope (node:internal/test_runner/test:897:14)
      ...
ℹ tests 2
ℹ pass 1
ℹ fail 1
`,
    },
    prompt:
      "The test in tests/initials.test.mjs fails with the stack trace shown in debug-output.txt. Read the stack trace and the source, then fix the bug in src/initials.mjs so the tests pass. Do not modify the test file. There is no shell or terminal in this workspace, so you cannot run commands or tests yourself; the harness will run them after you reply. Reply done when the fix is in place.",
    check({ files, workspace }) {
      return debugTestCheck({
        files,
        workspace,
        testPath: "tests/initials.test.mjs",
        testSource: DEBUG_INITIALS_TEST,
      });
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
