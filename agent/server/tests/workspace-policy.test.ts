import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { workspaceRootPolicy } from "../src/workspace-policy.js";

const base = path.resolve("/srv/prism/workspace");

describe("工作区根路径策略", () => {
  it("AGENT_WORKSPACE 之内：允许，且不算外部", () => {
    const inside = workspaceRootPolicy(path.join(base, "project-a"), {
      base,
      isLoopback: true,
      allowExternal: false,
    });
    assert.equal(inside.allowed, true);
    assert.equal(inside.external, false);
  });

  it("loopback + 工作区之外：放行但标外部（不构成本机提权，但要审计）", () => {
    const outside = workspaceRootPolicy(path.resolve("/srv/other"), {
      base,
      isLoopback: true,
      allowExternal: false,
    });
    assert.equal(outside.allowed, true);
    assert.equal(outside.external, true);
    assert.match(outside.reason, /loopback/);
  });

  it("非 loopback + 工作区之外：拒绝（真提权场景）", () => {
    const outside = workspaceRootPolicy(path.resolve("/srv/other"), {
      base,
      isLoopback: false,
      allowExternal: false,
    });
    assert.equal(outside.allowed, false);
    assert.equal(outside.external, true);
    assert.match(outside.reason, /AGENT_ALLOW_EXTERNAL_WORKSPACE/);
  });

  it("显式逃生门：两种场景都放行", () => {
    for (const isLoopback of [true, false]) {
      const outside = workspaceRootPolicy(path.resolve("/srv/other"), {
        base,
        isLoopback,
        allowExternal: true,
      });
      assert.equal(outside.allowed, true);
      assert.equal(outside.external, true);
      assert.match(outside.reason, /AGENT_ALLOW_EXTERNAL_WORKSPACE/);
    }
  });

  it("同名前缀不算「之内」——避免 /workspace-evil 越界", () => {
    const sibling = workspaceRootPolicy(base + "-evil", {
      base,
      isLoopback: true,
      allowExternal: false,
    });
    assert.equal(sibling.external, true);
  });
});
