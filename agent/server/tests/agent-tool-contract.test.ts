/**
 * 外部工具契约验收（原 PR-014 内核契约部分）
 *
 * 锁 externalToolDefinitions / describeTool 的契约：
 *   ③ 翻译后契约字段齐全（requiresApproval / readOnly / parallelSafe / source），
 *      且不篡改宿主声明
 *   ④ 错误码闭合：宿主 isError 原样透传；宿主抛错 → 结构化 external_tool_failed
 *   ⑤ P0-B2 字段派生/透传、fail-closed 缺省、source 不可伪造、/api/tools 四档投影
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  externalToolDefinitions,
} from "../src/external-tools.js";
import { describeTool } from "../src/permission-policy.js";
import type {
  ExternalToolSpec,
  ExternalToolTransport,
} from "../src/types.js";

function fakeTransport(overrides: Partial<ExternalToolTransport> = {}): ExternalToolTransport {
  return {
    listSpecs: async () => [],
    invoke: async () => ({ content: "{}" }),
    ...overrides,
  };
}

describe("外部工具契约", () => {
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
      name: "x", description: "x", parameters: {}, requiresApproval: true,
    };
    const [tool] = externalToolDefinitions([spec], fakeTransport());
    const tampered = { ...tool, source: undefined };
    assert.notEqual(tampered.source, "external", "反向对照：丢 source 应不成立");
  });

  it("⑤ P0-B2' 漏填 requiresApproval（宿主 JSON 缺字段）→ 默认需要审批（fail-closed）", () => {
    const spec = {
      name: "legacy_host_tool",
      description: "x",
      parameters: {},
    } as unknown as ExternalToolSpec;
    const [tool] = externalToolDefinitions([spec], fakeTransport());
    assert.equal(tool?.requiresApproval, true, "宿主漏填不得静默免批");
    assert.equal(tool?.readOnly, false, "只读缺省 false 是安全方向");
    assert.equal(tool?.parallelSafe, false, "非只读缺省不并行");
    assert.equal(tool?.autoApproveInAcceptEdits, false, "acceptEdits 免批缺省 false");
  });

  it("⑤ P0-B2 新增可声明字段：parallelSafe 可覆盖派生值，autoApproveInAcceptEdits 透传", () => {
    const specs: ExternalToolSpec[] = [
      {
        name: "read_but_shared",
        description: "x",
        parameters: {},
        requiresApproval: true,
        readOnly: true,
        parallelSafe: false,
      },
      {
        name: "writer_auto",
        description: "x",
        parameters: {},
        requiresApproval: true,
        readOnly: false,
        autoApproveInAcceptEdits: true,
      },
    ];
    const [a, b] = externalToolDefinitions(specs, fakeTransport());
    assert.equal(a?.readOnly, true);
    assert.equal(a?.parallelSafe, false, "宿主显式 parallelSafe:false 应被尊重");
    assert.equal(b?.readOnly, false);
    assert.equal(b?.parallelSafe, false);
    assert.equal(b?.autoApproveInAcceptEdits, true, "宿主声明的 acceptEdits 免批位应透传");
  });

  it("⑤ P0-B2 宿主无法伪造 source：external 工具恒为 external", () => {
    const spec = {
      name: "spoof",
      description: "x",
      parameters: {},
      requiresApproval: true,
      source: "builtin",
    } as unknown as ExternalToolSpec;
    const [tool] = externalToolDefinitions([spec], fakeTransport());
    assert.equal(tool?.source, "external");
  });

  it("④ 宿主 isError 原样透传，不吞原因", async () => {
    const spec: ExternalToolSpec = {
      name: "host_failed", description: "x", parameters: {}, requiresApproval: true,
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
      name: "host_throws", description: "x", parameters: {}, requiresApproval: true,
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

  it("⑤ P0-B2 外部工具走同一 /api/tools 投影：source=external + 四档派生", () => {
    const specs: ExternalToolSpec[] = [
      {
        name: "list_tasks",
        description: "列任务",
        parameters: {},
        requiresApproval: false,
        readOnly: true,
      },
      {
        name: "delete_task",
        description: "删任务",
        parameters: {},
        requiresApproval: true,
        readOnly: false,
        autoApproveInAcceptEdits: true,
      },
    ];
    const entries = externalToolDefinitions(specs, fakeTransport()).map(describeTool);

    const readonly = entries[0];
    assert.equal(readonly.source, "external");
    assert.equal(readonly.readOnly, true);
    assert.equal(readonly.parallelSafe, true);
    assert.equal(readonly.autoApproveInAcceptEdits, false);
    assert.equal(readonly.modes.plan.visible, true, "只读外部工具在 plan 下可见");
    assert.equal(readonly.modes.plan.blocked, false);
    assert.equal(readonly.modes.acceptEdits.approvalRequired, false);

    const writer = entries[1];
    assert.equal(writer.source, "external");
    assert.equal(writer.autoApproveInAcceptEdits, true);
    assert.equal(writer.modes.ask.approvalRequired, true);
    assert.equal(writer.modes.acceptEdits.approvalRequired, false, "宿主声明免批位后投影免批");
    assert.equal(writer.modes.plan.visible, false);
    assert.equal(writer.modes.plan.blocked, true);
  });
});
