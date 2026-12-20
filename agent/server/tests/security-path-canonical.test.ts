import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { resolveWritable } from "../src/path-safety.js";
import { workspaceTools } from "../src/workspace-tools.js";
import type { ToolContext, ToolDefinition } from "../src/types.js";

const writeTool = workspaceTools.find((tool) => tool.name === "workspace_write") as ToolDefinition;
const readTool = workspaceTools.find((tool) => tool.name === "workspace_read") as ToolDefinition;

function context(root: string, gitDir?: string): ToolContext {
  return {
    sessionId: "s1",
    workspaceRoot: root,
    ...(gitDir ? { gitDir } : {}),
    signal: new AbortController().signal,
    updatePlan() {},
  };
}

describe("规范化后的敏感路径边界", () => {
  let root: string;
  let gitDir: string;
  let ctx: ToolContext;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-path-canonical-"));
    gitDir = path.join(root, ".git");
    await fs.mkdir(path.join(gitDir, "hooks"), { recursive: true });
    await fs.mkdir(path.join(gitDir, "refs", "heads"), { recursive: true });
    await fs.writeFile(path.join(gitDir, "config"), "[core]\n");
    ctx = context(root);
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("gitDir 绑定下 .git/./hooks、refs/../hooks、Hooks 都被拒", async () => {
    const gitCtx = context(root, gitDir);
    for (const target of [
      ".git/./hooks/post-checkout",
      ".git/refs/../hooks/post-commit",
      ".git/Hooks/post-checkout",
      ".git/./config",
    ]) {
      await assert.rejects(
        () => writeTool.invoke({ path: target, content: "x" }, gitCtx),
        /git hooks and config|sensitive paths/,
        target,
      );
    }
    await assert.rejects(
      () => resolveWritable(root, ".git/./hooks/post-checkout", gitDir),
      /git hooks and config/,
    );
    // 正常 index 重定向仍可用。
    assert.equal(
      await resolveWritable(root, ".git/index", gitDir),
      path.join(gitDir, "index"),
    );
  });

  it("普通工作区（无 gitDir）仍拒 .git 危险路径，但保留 .git/index 原行为", async () => {
    await assert.rejects(
      () => writeTool.invoke({ path: ".git/./hooks/post-checkout", content: "x" }, ctx),
      /git hooks and config|sensitive paths/,
    );
    await assert.rejects(
      () => resolveWritable(root, "foo/../.git/hooks/post-checkout"),
      /git hooks and config/,
    );
    const result = await writeTool.invoke(
      { path: ".git/index", content: "x" },
      ctx,
    );
    assert.notEqual(result.isError, true);
  });

  it("workspace_read 不能通过 .git/./config 别名读配置", async () => {
    await assert.rejects(
      () => readTool.invoke({ path: ".git/./config" }, ctx),
      /sensitive paths/,
    );
  });

  it("workspace_read 不能通过目录 symlink 读取 .ssh 里的内容", async (t) => {
    await fs.mkdir(path.join(root, ".ssh"), { recursive: true });
    await fs.writeFile(path.join(root, ".ssh", "known_hosts"), "SECRET_MARKER");
    try {
      await fs.symlink(".ssh", path.join(root, "aliasdir"), "dir");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        t.skip("当前环境不允许创建 symlink");
        return;
      }
      throw error;
    }
    await assert.rejects(
      () => readTool.invoke({ path: "aliasdir/known_hosts" }, ctx),
      /sensitive paths/,
    );
  });
});
