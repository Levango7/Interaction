import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { z } from "zod";
import { ToolArgumentError } from "./path-safety.js";
import type { ToolDefinition } from "./types.js";

const execFileAsync = promisify(execFile);

/**
 * git worktree 工具 —— ROADMAP §3 #1「工作树」。
 *
 * 会话可绑定一个 linked worktree：绑定后本次 run（与后续 run）的
 * workspaceRoot 切到 worktree，主仓库 .git 经 gitDir 暴露给写工具
 * （`git commit` 需要的 index/refs 写入），hooks/ 与 config 仍拒。
 */

function runGit(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("git", args, { cwd, maxBuffer: 1024 * 1024 });
}

function safeBranchName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 40);
}

const addSchema = z.object({
  name: z.string().min(1).max(120),
});

const listSchema = z.object({});

const removeSchema = z.object({
  name: z.string().min(1).max(120),
});

export const gitTools: ToolDefinition[] = [
  {
    name: "git_worktree_add",
    description:
      "Create a linked git worktree under the workspace and bind the session to it: " +
      "subsequent runs and workspace writes happen inside the new worktree while " +
      "the main repository .git stays reachable for commits. Requires approval.",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description:
            "Relative directory name for the new worktree (created under the workspace root)",
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
    requiresApproval: true,
    readOnly: false,
    parse(input) {
      return addSchema.parse(input);
    },
    async invoke(input, ctx) {
      const name = String(input.name);
      if (name.includes("\0") || path.isAbsolute(name) || name.includes("..")) {
        throw new ToolArgumentError("invalid worktree name");
      }
      if (!ctx.bindWorktree) {
        throw new ToolArgumentError("worktree binding is not available");
      }
      const root = await runGit(ctx.workspaceRoot, ["rev-parse", "--show-toplevel"]).catch(() => null);
      if (!root) {
        throw new ToolArgumentError("workspace is not inside a git repository");
      }
      const worktreePath = path.resolve(ctx.workspaceRoot, name);
      const branch = "prism-wt-" + ctx.sessionId.slice(0, 8) + "-" + safeBranchName(name);
      const added = await runGit(ctx.workspaceRoot, [
        "worktree",
        "add",
        worktreePath,
        "-b",
        branch,
      ]).catch((error: Error & { stderr?: string }) => {
        throw new ToolArgumentError(
          "git worktree add failed: " + (error.stderr?.trim() || error.message),
        );
      });
      const toplevel = await runGit(worktreePath, ["rev-parse", "--show-toplevel"]).then(
        (r) => r.stdout.trim(),
      );
      const commonDir = await runGit(worktreePath, ["rev-parse", "--git-common-dir"]).then(
        (r) => r.stdout.trim(),
      );
      const gitDir = path.isAbsolute(commonDir)
        ? commonDir
        : path.resolve(worktreePath, commonDir);
      ctx.bindWorktree(toplevel, gitDir);
      return {
        content: JSON.stringify(
          {
            ok: true,
            name,
            branch,
            worktree: toplevel,
            gitDir,
            stdout: added.stdout.trim(),
          },
          null,
          2,
        ),
      };
    },
  },
  {
    name: "git_worktree_list",
    description: "List git worktrees of the repository containing the workspace. Read-only.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    requiresApproval: false,
    readOnly: true,
    parallelSafe: true,
    parse(input) {
      return listSchema.parse(input);
    },
    async invoke(_input, ctx) {
      const result = await runGit(ctx.workspaceRoot, [
        "worktree",
        "list",
        "--porcelain",
      ]).catch((error: Error & { stderr?: string }) => {
        throw new ToolArgumentError(
          "git worktree list failed: " + (error.stderr?.trim() || error.message),
        );
      });
      const worktrees: Array<{ path: string; branch?: string; detached?: boolean }> = [];
      let current: { path: string; branch?: string; detached?: boolean } | null = null;
      for (const line of result.stdout.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) {
          if (current) worktrees.push(current);
          current = null;
          continue;
        }
        const [key, ...rest] = trimmed.split(/\s+/);
        const value = rest.join(" ");
        if (key === "worktree") {
          current = { path: value };
        } else if (key === "branch" && current) {
          current.branch = value;
        } else if (key === "detached" && current) {
          current.detached = true;
        }
      }
      if (current) worktrees.push(current);
      return {
        content: JSON.stringify({ ok: true, worktrees }, null, 2),
      };
    },
  },
  {
    name: "git_worktree_remove",
    description:
      "Remove a linked git worktree under the workspace. Refuses to remove a worktree with uncommitted changes (pass a clean worktree). Requires approval.",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Relative directory name of the worktree to remove",
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
    requiresApproval: true,
    readOnly: false,
    parse(input) {
      return removeSchema.parse(input);
    },
    async invoke(input, ctx) {
      const name = String(input.name);
      if (name.includes("\0") || path.isAbsolute(name) || name.includes("..")) {
        throw new ToolArgumentError("invalid worktree name");
      }
      const worktreePath = path.resolve(ctx.workspaceRoot, name);
      const removed = await runGit(ctx.workspaceRoot, [
        "worktree",
        "remove",
        worktreePath,
      ]).catch((error: Error & { stderr?: string }) => {
        throw new ToolArgumentError(
          "git worktree remove failed: " + (error.stderr?.trim() || error.message),
        );
      });
      return {
        content: JSON.stringify(
          { ok: true, name, removed: worktreePath, stdout: removed.stdout.trim() },
          null,
          2,
        ),
      };
    },
  },
];
