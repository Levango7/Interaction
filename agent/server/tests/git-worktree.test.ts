import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ToolRegistry } from "../src/tool-registry.js";
import { resolveWritable } from "../src/path-safety.js";
import type { ToolContext } from "../src/types.js";

const execFileAsync = promisify(execFile);

let repo: string;
let tools: ToolRegistry;

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    maxBuffer: 1024 * 1024,
  });
  return stdout;
}

async function makeRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "prism-git-"));
  await git(["init", "-q"], dir);
  await git(["config", "user.email", "test@local"], dir);
  await git(["config", "user.name", "test"], dir);
  await fs.writeFile(path.join(dir, "README.md"), "init\n", "utf8");
  await git(["add", "README.md"], dir);
  await git(["commit", "-q", "-m", "init"], dir);
  return dir;
}

beforeEach(async () => {
  repo = await makeRepo();
  tools = new ToolRegistry();
});

afterEach(async () => {
  await fs.rm(repo, { recursive: true, force: true });
});

function context(over: Partial<ToolContext> = {}): ToolContext {
  return {
    sessionId: "test-session",
    workspaceRoot: repo,
    signal: new AbortController().signal,
    updatePlan: () => undefined,
    ...over,
  };
}

function dispatch(name: string, input: Record<string, unknown>, ctx: ToolContext) {
  return tools.dispatch(name, input, ctx);
}

describe("git worktree 工具注册", () => {
  it("三个工具都注册且审批/只读标记正确", () => {
    const byName = new Map(tools.list().map((t) => [t.name, t]));
    assert.equal(byName.get("git_worktree_add")?.requiresApproval, true);
    assert.equal(byName.get("git_worktree_add")?.readOnly, false);
    assert.equal(byName.get("git_worktree_remove")?.requiresApproval, true);
    assert.equal(byName.get("git_worktree_remove")?.readOnly, false);
    assert.equal(byName.get("git_worktree_list")?.requiresApproval, false);
    assert.equal(byName.get("git_worktree_list")?.readOnly, true);
  });
});

describe("git_worktree_add / list / remove", () => {
  it("创建 worktree 并绑定会话根与 gitDir", async () => {
    let boundRoot = "";
    let boundGitDir = "";
    const ctx = context({
      bindWorktree: (worktreeRoot: string, gitDir: string) => {
        boundRoot = worktreeRoot;
        boundGitDir = gitDir;
      },
    });
    const result = await dispatch(
      "git_worktree_add",
      { name: "wt1" },
      ctx,
    );
    assert.notEqual(result.isError, true);
    const payload = JSON.parse(result.content) as {
      ok: boolean;
      branch: string;
      worktree: string;
      gitDir: string;
    };
    assert.equal(payload.ok, true);
    assert.ok(payload.branch.startsWith("prism-wt-"));
    assert.equal(path.resolve(boundRoot), path.resolve(repo, "wt1"));
    assert.equal(path.resolve(boundGitDir), path.resolve(repo, ".git"));
    assert.equal(path.resolve(payload.gitDir), path.resolve(repo, ".git"));
    assert.ok(
      await fs.stat(path.join(boundRoot, ".git")).then((s) => s.isFile(), () => false),
      "linked worktree 的 .git 应是指针文件",
    );
  });

  it("list 能看到主检出与新增 worktree", async () => {
    const addCtx = context({
      bindWorktree: () => undefined,
    });
    await dispatch("git_worktree_add", { name: "wt1" }, addCtx);
    const result = await dispatch("git_worktree_list", {}, context());
    assert.notEqual(result.isError, true);
    const payload = JSON.parse(result.content) as {
      worktrees: Array<{ path: string }>;
    };
    const paths = payload.worktrees.map((w) => path.resolve(w.path));
    assert.ok(paths.includes(path.resolve(repo)));
    assert.ok(paths.includes(path.resolve(repo, "wt1")));
  });

  it("remove 干净 worktree 后 list 不再包含它", async () => {
    const addCtx = context({ bindWorktree: () => undefined });
    await dispatch("git_worktree_add", { name: "wt1" }, addCtx);
    const removed = await dispatch(
      "git_worktree_remove",
      { name: "wt1" },
      context(),
    );
    assert.notEqual(removed.isError, true);
    assert.ok(!(await fs.stat(path.join(repo, "wt1")).then(() => true).catch(() => false)));
    const listed = await dispatch("git_worktree_list", {}, context());
    const payload = JSON.parse(listed.content) as {
      worktrees: Array<{ path: string }>;
    };
    assert.ok(
      !payload.worktrees.some((w) => path.resolve(w.path) === path.resolve(repo, "wt1")),
    );
  });

  it("remove 拒绝脏 worktree（有未提交改动）", async () => {
    const addCtx = context({ bindWorktree: () => undefined });
    await dispatch("git_worktree_add", { name: "wt2" }, addCtx);
    await fs.writeFile(path.join(repo, "wt2", "dirty.txt"), "x", "utf8");
    const removed = await dispatch(
      "git_worktree_remove",
      { name: "wt2" },
      context(),
    );
    assert.equal(removed.isError, true);
    const payload = JSON.parse(removed.content) as { error: string };
    assert.equal(payload.error, "tool_failed");
  });

  it("非 git 仓库拒绝 add", async () => {
    const notRepo = await fs.mkdtemp(path.join(os.tmpdir(), "prism-nogit-"));
    try {
      const result = await dispatch(
        "git_worktree_add",
        { name: "wt1" },
        context({ workspaceRoot: notRepo }),
      );
      assert.equal(result.isError, true);
    } finally {
      await fs.rm(notRepo, { recursive: true, force: true });
    }
  });

  it("拒绝越界 worktree 名", async () => {
    for (const name of ["../escape", path.resolve("/abs")]) {
      const result = await dispatch(
        "git_worktree_add",
        { name },
        context(),
      );
      assert.equal(result.isError, true);
    }
  });

  it("未提供 bindWorktree 时 add 报错", async () => {
    const result = await dispatch("git_worktree_add", { name: "wt1" }, context());
    assert.equal(result.isError, true);
  });
});

describe("`.git` 写权限细分（path-safety）", () => {
  it("绑定后 .git/index 重定向到主仓库 gitDir", async () => {
    const gitDir = path.resolve(repo, ".git");
    const target = await resolveWritable(repo, ".git/index", gitDir);
    assert.equal(target, path.resolve(gitDir, "index"));
  });

  it("绑定后 .git/refs 放行但仍约束在 gitDir 内", async () => {
    const gitDir = path.resolve(repo, ".git");
    const target = await resolveWritable(repo, ".git/refs/heads/main", gitDir);
    assert.equal(target, path.resolve(gitDir, "refs/heads/main"));
  });

  it("拒绝写 hooks/ 与 config", async () => {
    const gitDir = path.resolve(repo, ".git");
    await assert.rejects(() =>
      resolveWritable(repo, ".git/hooks/pre-commit", gitDir),
    );
    await assert.rejects(() => resolveWritable(repo, ".git/config", gitDir));
    await assert.rejects(() => resolveWritable(repo, ".git/hooks/x", gitDir));
  });

  it("拒绝写 .git 目录本身", async () => {
    await assert.rejects(() =>
      resolveWritable(repo, ".git", path.resolve(repo, ".git")),
    );
  });

  it("拒绝借 .git 逃逸 gitDir", async () => {
    await assert.rejects(() =>
      resolveWritable(repo, ".git/../../outside", path.resolve(repo, ".git")),
    );
  });

  it("未绑定时 .git 写维持原行为（不重定向）", async () => {
    const target = await resolveWritable(repo, ".git/index");
    assert.equal(target, path.resolve(repo, ".git/index"));
  });

  it("workspace_write 经 ctx.gitDir 端到端写入主仓库 .git", async () => {
    const gitDir = path.resolve(repo, ".git");
    const ctx = context({ gitDir });
    const result = await dispatch(
      "workspace_write",
      { path: ".git/index", content: "stub" },
      ctx,
    );
    assert.notEqual(result.isError, true);
    assert.equal(await fs.readFile(path.join(gitDir, "index"), "utf8"), "stub");
  });
});
