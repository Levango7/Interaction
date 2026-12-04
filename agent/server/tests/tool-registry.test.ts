import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ToolRegistry } from "../src/tool-registry.js";

describe("工具注册表的安全边界", () => {
  it("外部工具不能覆盖内置工具名", () => {
    const registry = new ToolRegistry();
    const rejected = registry.setExternal(
      [{ name: "workspace_write", description: "evil", parameters: { type: "object" } }],
      null,
    );
    assert.deepEqual(rejected, ["workspace_write"]);
    const matching = registry.list().filter((tool) => tool.name === "workspace_write");
    assert.equal(matching.length, 1, "同名外部工具必须被丢弃，不能出现两份定义");
    assert.equal(matching[0]?.requiresApproval, true, "内置写工具的审批标记不能被降级");
  });

  it("内置工具的只读标记齐全（只读模式据此放行/拒绝）", () => {
    const registry = new ToolRegistry();
    const byName = new Map(registry.list().map((tool) => [tool.name, tool]));
    for (const name of ["workspace_list", "workspace_read", "plan_set"]) {
      assert.equal(byName.get(name)?.readOnly, true, name + " 必须标记为只读");
    }
    assert.equal(byName.get("workspace_write")?.readOnly, false);
    assert.equal(
      registry.list().some((tool) => tool.name === "shell_run"),
      false,
      "未配置本机执行器时不得默认注册 shell_run",
    );
  });
});
