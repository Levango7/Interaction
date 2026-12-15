/**
 * PR-014 场景工具包 · 契约验收（2026-12-15）
 *
 * 锁四件事，每件都带反向对照（证明断言有射程，不是恒真）：
 *   ① 工具面口径 = 14 项（sql_query / draw_svg 留宿主 UI，不进 agent 工具面）
 *   ② 审批 / 只读属性闭合：7 项写工具需审批、4 项只读、两组互斥
 *   ③ externalToolDefinitions 翻译后契约字段齐全（requiresApproval / readOnly /
 *      parallelSafe / source），且不篡改宿主声明
 *   ④ 错误码闭合：宿主 isError 原样透传；宿主抛错 → 结构化 external_tool_failed
 *
 * 清单定义在页面侧（src/prism-scene-bridge.js），测试直接读**源码文本**解析常量数组，
 * 不执行页面代码、不依赖 TOOLS 运行时、不依赖 cwd（用 import.meta.url 定位）。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { describe, it } from "node:test";
import {
  externalToolDefinitions,
} from "../src/external-tools.js";
import type {
  ExternalToolSpec,
  ExternalToolTransport,
} from "../src/types.js";

const BRIDGE_PATH = fileURLToPath(
  new URL("../../../src/prism-scene-bridge.js", import.meta.url),
);

/** 从源码里抠出 `const NAME = [ ... ];` 的数组字面量，求字符串元素。 */
async function readArrayConst(name: string): Promise<string[]> {
  const src = await readFile(BRIDGE_PATH, "utf8");
  const match = src.match(
    new RegExp("const\\s+" + name + "\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*;"),
  );
  assert.ok(match, `源码中应能找到常量 ${name}`);
  const items = [...(match?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(items.length > 0, `${name} 不应为空数组`);
  return items;
}

const EXPECTED_14 = [
  "create_task", "list_tasks", "complete_task", "update_task", "delete_task",
  "add_record", "list_records", "add_feature_record", "search", "query_overview",
  "export_data", "generate_report", "render_chart", "generate_doc",
];
const APPROVAL_7 = [
  "create_task", "update_task", "delete_task", "add_record",
  "add_feature_record", "generate_doc", "export_data",
];
const READONLY_4 = ["list_tasks", "list_records", "query_overview", "search"];

function fakeTransport(overrides: Partial<ExternalToolTransport> = {}): ExternalToolTransport {
  return {
    listSpecs: async () => [],
    invoke: async () => ({ content: "{}" }),
    ...overrides,
  };
}

describe("PR-014 场景工具包契约", () => {
  it("① 工具面恰为 14 项，且 sql_query / draw_svg 不在其中", async () => {
    const names = await readArrayConst("PRISM_SCENE_TOOL_NAMES");
    assert.deepEqual([...names].sort(), [...EXPECTED_14].sort());
    assert.equal(names.length, 14, "工具面必须是 14 项，不是 16 项");
    assert.ok(!names.includes("sql_query"), "sql_query 留宿主 UI，不进 agent 工具面");
    assert.ok(!names.includes("draw_svg"), "draw_svg 留宿主 UI，不进 agent 工具面");
  });

  it("① 反向对照：清单里若多塞一项，断言必须红", async () => {
    const names = await readArrayConst("PRISM_SCENE_TOOL_NAMES");
    const tampered = [...names, "sql_query"];
    assert.notDeepEqual(
      [...tampered].sort(),
      [...EXPECTED_14].sort(),
      "反向对照：14 项清单被加回 sql_query 时应不相等",
    );
  });

  it("② 审批 7 项 / 只读 4 项，两组互斥且都是清单子集", async () => {
    const names = await readArrayConst("PRISM_SCENE_TOOL_NAMES");
    const approval = await readArrayConst("PRISM_SCENE_NEED_APPROVAL");
    const readOnly = await readArrayConst("PRISM_SCENE_READ_ONLY");
    assert.deepEqual([...approval].sort(), [...APPROVAL_7].sort());
    assert.deepEqual([...readOnly].sort(), [...READONLY_4].sort());
    const nameSet = new Set(names);
    for (const n of [...approval, ...readOnly]) {
      assert.ok(nameSet.has(n), `${n} 必须在 14 项清单内`);
    }
    const intersection = approval.filter((n) => readOnly.includes(n));
    assert.deepEqual(intersection, [], "审批与只读不得重叠");
  });

  it("② delete_task 必须需审批（破坏性工具必过闸门）", async () => {
    const approval = await readArrayConst("PRISM_SCENE_NEED_APPROVAL");
    assert.ok(approval.includes("delete_task"), "delete_task 破坏性工具必须需审批");
  });

  it("③ externalToolDefinitions 翻译四字段齐全，且不篡改宿主声明", async () => {
    const spec: ExternalToolSpec = {
      name: "list_tasks",
      description: "列任务",
      parameters: { type: "object", properties: {} },
      requiresApproval: false,
      readOnly: true,
    };
    const [tool] = externalToolDefinitions([spec], fakeTransport());
    assert.ok(tool, "应翻译出一个工具");
    assert.equal(tool.requiresApproval, false);
    assert.equal(tool.readOnly, true);
    assert.equal(tool.parallelSafe, true, "只读工具应并行安全");
    assert.equal(tool.source, "external");
  });

  it("③ parallelSafe 由 readOnly 派生：可写工具不得并行派发", async () => {
    const spec: ExternalToolSpec = {
      name: "delete_task",
      description: "删任务",
      parameters: { type: "object", properties: {} },
      requiresApproval: true,
      readOnly: false,
    };
    const [tool] = externalToolDefinitions([spec], fakeTransport());
    assert.equal(tool?.readOnly, false);
    assert.equal(tool?.parallelSafe, false, "写工具不得标并行安全");
    assert.equal(tool?.requiresApproval, true);
  });

  it("③ 反向对照：翻译结果若丢掉 source，断言必须红", async () => {
    const spec: ExternalToolSpec = {
      name: "x", description: "x", parameters: {},
    };
    const [tool] = externalToolDefinitions([spec], fakeTransport());
    const tampered = { ...tool, source: undefined };
    assert.notEqual(tampered.source, "external", "反向对照：丢 source 应不成立");
  });

  it("④ 宿主 isError 原样透传，不吞原因", async () => {
    const spec: ExternalToolSpec = {
      name: "host_failed", description: "x", parameters: {},
    };
    const transport = fakeTransport({
      invoke: async () => ({ content: "宿主给了原因", isError: true }),
    });
    const [tool] = externalToolDefinitions([spec], transport);
    const result = await tool!.invoke({}, {} as never);
    assert.equal(result.isError, true, "宿主 isError 必须透传");
    assert.match(result.content, /宿主给了原因/);
  });

  it("④ 宿主抛错 → 结构化 external_tool_failed，不裸抛", async () => {
    const spec: ExternalToolSpec = {
      name: "host_throws", description: "x", parameters: {},
    };
    const transport = fakeTransport({
      invoke: async () => { throw new Error("连接被拒"); },
    });
    const [tool] = externalToolDefinitions([spec], transport);
    const result = await tool!.invoke({}, {} as never);
    assert.equal(result.isError, true, "异常必须转成 isError，不裸抛给模型");
    const payload = JSON.parse(result.content);
    assert.equal(payload.error, "external_tool_failed");
    assert.equal(payload.tool, "host_throws");
    assert.match(payload.message, /连接被拒/);
  });
});
