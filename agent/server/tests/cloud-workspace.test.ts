import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { AgentStore } from "../src/store.js";
import {
  GitWorkspaceError,
  GitWorkspaceService,
  buildCloudRepoUrl,
  cloudDirFor,
  isValidCloudBranch,
  isValidCloudOwner,
  isValidCloudRepo,
} from "../src/git-workspace.js";
import type { GitWorkspaceServiceOptions } from "../src/git-workspace.js";
import { gitAuthHeader } from "../src/git-providers.js";
import type { CloudWorkspaceSource } from "../src/types.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(TEST_DIR, "..");
const AGENT_DIR = path.resolve(SERVER_DIR, "..");
const TSX_CLI = path.join(AGENT_DIR, "node_modules", "tsx", "dist", "cli.mjs");

interface LocalShellExecutorLike {
  token: string;
  url: string;
  start(): Promise<{ url: string; token: string; port: number }>;
  stop(): Promise<void>;
}
interface LocalShellExecutorCtor {
  new (options: {
    root: string;
    token?: string;
    git?: { allowFileUrls?: boolean };
  }): LocalShellExecutorLike;
}
const require = createRequire(import.meta.url);
const { LocalShellExecutor } = require("../../../desktop/lib/shell-executor.js") as {
  LocalShellExecutor: LocalShellExecutorCtor;
};

const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Prism Test",
  GIT_AUTHOR_EMAIL: "prism-test@example.com",
  GIT_COMMITTER_NAME: "Prism Test",
  GIT_COMMITTER_EMAIL: "prism-test@example.com",
};

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function normalize(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

async function makeRemote(
  baseDir: string,
  owner = "acme",
  repo = "demo",
  branch = "main",
): Promise<{ seed: string; bare: string; url: string }> {
  const seed = path.join(baseDir, "seed-" + owner.replace(/\//g, "-") + "-" + repo);
  const bare = path.join(baseDir, "remotes", ...owner.split("/"), repo + ".git");
  await fs.mkdir(seed, { recursive: true });
  await fs.mkdir(path.dirname(bare), { recursive: true });
  git(seed, ["init", "-b", branch]);
  await fs.writeFile(path.join(seed, "a.txt"), "v1\n");
  git(seed, ["add", "a.txt"]);
  git(seed, ["commit", "-m", "init"]);
  git(path.dirname(bare), ["init", "--bare", bare]);
  git(bare, ["symbolic-ref", "HEAD", "refs/heads/" + branch]);
  git(seed, ["remote", "add", "origin", bare]);
  git(seed, ["push", "-u", "origin", branch]);
  return { seed, bare, url: pathToFileURL(bare).href };
}

interface Harness {
  base: string;
  workspaceRoot: string;
  store: AgentStore;
  audits: Array<{ type: string; payload: Record<string, unknown> }>;
  makeService(overrides?: Partial<GitWorkspaceServiceOptions>): GitWorkspaceService;
}

async function withHarness(fn: (harness: Harness) => Promise<void>): Promise<void> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "prism-cloud-ws-"));
  const workspaceRoot = path.join(base, "workspace");
  await fs.mkdir(workspaceRoot, { recursive: true });
  const store = new AgentStore(path.join(base, "agent.db"), workspaceRoot);
  const executor = new LocalShellExecutor({
    root: workspaceRoot,
    token: "executor-token",
    git: { allowFileUrls: true },
  });
  const started = await executor.start();
  const audits: Array<{ type: string; payload: Record<string, unknown> }> = [];
  const makeService = (
    overrides: Partial<GitWorkspaceServiceOptions> = {},
  ): GitWorkspaceService =>
    new GitWorkspaceService({
      store,
      workspaceRoot,
      executor: { url: started.url, token: started.token },
      gitRepos: {
        authHeaderFor: (provider) =>
          provider === "github"
            ? gitAuthHeader("github", "test-token")
            : undefined,
      },
      audit: (type, payload) => audits.push({ type, payload }),
      repoUrlFor: (_provider, owner, repo) =>
        pathToFileURL(
          path.join(base, "remotes", ...owner.split("/"), repo + ".git"),
        ).href,
      ...overrides,
    });
  try {
    await fn({ base, workspaceRoot, store, audits, makeService });
  } finally {
    await executor.stop();
    store.close();
    await fs.rm(base, { recursive: true, force: true }).catch(() => undefined);
  }
}

describe("cloud workspace 校验与 URL", () => {
  it("按 provider 生成仓库 URL / 目录，并校验 owner/repo/branch", () => {
    assert.equal(
      buildCloudRepoUrl("github", "acme", "demo"),
      "https://github.com/acme/demo.git",
    );
    assert.equal(
      buildCloudRepoUrl("gitlab", "group/sub", "demo"),
      "https://gitlab.com/group/sub/demo.git",
    );
    assert.equal(cloudDirFor("github", "acme", "demo"), "cloud/github/acme/demo");
    assert.equal(
      cloudDirFor("gitlab", "group/sub", "demo"),
      "cloud/gitlab/group/sub/demo",
    );
    assert.equal(isValidCloudOwner("acme"), true);
    assert.equal(isValidCloudOwner("group/sub"), true);
    assert.equal(isValidCloudOwner("../evil"), false);
    assert.equal(isValidCloudOwner("acme/.."), false);
    assert.equal(isValidCloudOwner(""), false);
    assert.equal(isValidCloudRepo("demo"), true);
    assert.equal(isValidCloudRepo("../demo"), false);
    assert.equal(isValidCloudRepo("a/b"), false);
    assert.equal(isValidCloudBranch("main"), true);
    assert.equal(isValidCloudBranch("release/v1.2"), true);
    assert.equal(isValidCloudBranch("-upload-pack=evil"), false);
    assert.equal(isValidCloudBranch("a..b"), false);
    assert.equal(isValidCloudBranch("feature/.hidden"), false);
  });
});

describe("GitWorkspaceService：clone / status / pull", () => {
  it("clone 建云端工作区：目录/source 持久化/审计；重复 409；参数/未连接/无执行器拒绝", async () => {
    await withHarness(async (h) => {
      await makeRemote(path.join(h.base), "acme", "demo");
      const service = h.makeService();
      const workspace = await service.cloneWorkspace(h.store.defaultProjectId, {
        provider: "github",
        owner: "acme",
        repo: "demo",
        branch: "main",
      });
      assert.equal(workspace.source?.kind, "cloud");
      if (!workspace.source || workspace.source.kind !== "cloud") {
        throw new Error("expected cloud source");
      }
      assert.equal(workspace.source.provider, "github");
      assert.equal(workspace.source.owner, "acme");
      assert.equal(workspace.source.repo, "demo");
      assert.equal(workspace.source.branch, "main");
      assert.equal(workspace.source.url, "https://github.com/acme/demo.git");
      assert.equal(workspace.source.lastPulledAt, null);
      assert.equal(
        workspace.root,
        path.join(h.workspaceRoot, "cloud", "github", "acme", "demo"),
      );
      assert.equal(
        normalize(await fs.readFile(path.join(workspace.root, "a.txt"), "utf8")),
        "v1\n",
      );
      assert.equal(h.store.getWorkspace(workspace.id)?.source?.kind, "cloud");
      assert.equal(h.store.getWorkspaceByRoot(workspace.root)?.id, workspace.id);
      assert.ok(h.audits.some((entry) => entry.type === "workspace.cloud_cloned"));
      assert.ok(!JSON.stringify(h.audits).includes("test-token"), "审计不得含凭据");

      await assert.rejects(
        service.cloneWorkspace(h.store.defaultProjectId, {
          provider: "github",
          owner: "acme",
          repo: "demo",
          branch: "main",
        }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "cloud_workspace_exists" &&
          error.status === 409,
      );
      await assert.rejects(
        service.cloneWorkspace(h.store.defaultProjectId, {
          provider: "bitbucket",
          owner: "acme",
          repo: "demo",
          branch: "main",
        }),
        (error: unknown) =>
          error instanceof GitWorkspaceError && error.code === "invalid_git_provider",
      );
      await assert.rejects(
        service.cloneWorkspace(h.store.defaultProjectId, {
          provider: "github",
          owner: "../evil",
          repo: "demo",
          branch: "main",
        }),
        (error: unknown) =>
          error instanceof GitWorkspaceError && error.code === "invalid_repo",
      );
      await assert.rejects(
        service.cloneWorkspace(h.store.defaultProjectId, {
          provider: "github",
          owner: "acme",
          repo: "demo",
          branch: "bad..branch",
        }),
        (error: unknown) =>
          error instanceof GitWorkspaceError && error.code === "invalid_branch",
      );
      await assert.rejects(
        service.cloneWorkspace(h.store.defaultProjectId, {
          provider: "gitlab",
          owner: "group",
          repo: "demo",
          branch: "main",
        }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "git_provider_not_connected" &&
          error.status === 409,
      );
      await assert.rejects(
        service.cloneWorkspace("missing-project", {
          provider: "github",
          owner: "acme",
          repo: "demo",
          branch: "main",
        }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "project_not_found" &&
          error.status === 404,
      );
      const status = await service.workspaceStatus(workspace.id);
      assert.equal(status.status.branch, "main");
      assert.equal(status.status.clean, true);
    });
  });

  it("无执行器 clone → 503；本地工作区 status/pull → 400 workspace_not_cloud；不存在 → 404", async () => {
    await withHarness(async (h) => {
      await makeRemote(path.join(h.base), "acme", "demo");
      const noExecutor = h.makeService({ executor: undefined });
      await assert.rejects(
        noExecutor.cloneWorkspace(h.store.defaultProjectId, {
          provider: "github",
          owner: "acme",
          repo: "demo",
          branch: "main",
        }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "git_executor_unavailable" &&
          error.status === 503,
      );
      const service = h.makeService();
      await assert.rejects(
        service.workspaceStatus(h.store.defaultWorkspaceId),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "workspace_not_cloud" &&
          error.status === 400,
      );
      await assert.rejects(
        service.pullWorkspace(h.store.defaultWorkspaceId),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "workspace_not_cloud" &&
          error.status === 400,
      );
      await assert.rejects(
        service.workspaceStatus("missing-workspace"),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "workspace_not_found" &&
          error.status === 404,
      );
    });
  });

  it("pull 快进更新 lastPulledAt/status；分叉 409 带 status 且不改 lastPulledAt、不 merge", async () => {
    await withHarness(async (h) => {
      const remote = await makeRemote(path.join(h.base), "acme", "demo");
      const service = h.makeService();
      const workspace = await service.cloneWorkspace(h.store.defaultProjectId, {
        provider: "github",
        owner: "acme",
        repo: "demo",
        branch: "main",
      });
      await fs.writeFile(path.join(remote.seed, "a.txt"), "v2\n");
      git(remote.seed, ["add", "a.txt"]);
      git(remote.seed, ["commit", "-m", "v2"]);
      git(remote.seed, ["push"]);
      const pulled = await service.pullWorkspace(workspace.id);
      assert.equal(pulled.workspace.source?.kind, "cloud");
      const pulledSource =
        pulled.workspace.source?.kind === "cloud"
          ? pulled.workspace.source
          : null;
      assert.ok(pulledSource && typeof pulledSource.lastPulledAt === "number");
      assert.equal(
        normalize(await fs.readFile(path.join(workspace.root, "a.txt"), "utf8")),
        "v2\n",
      );
      assert.equal(pulled.status?.clean, true);
      assert.ok(h.audits.some((entry) => entry.type === "workspace.cloud_pulled"));
      const before = pulledSource?.lastPulledAt ?? null;

      await fs.writeFile(path.join(workspace.root, "a.txt"), "local\n");
      git(workspace.root, ["add", "a.txt"]);
      git(workspace.root, ["commit", "-m", "local"]);
      await fs.writeFile(path.join(remote.seed, "a.txt"), "remote\n");
      git(remote.seed, ["add", "a.txt"]);
      git(remote.seed, ["commit", "-m", "remote"]);
      git(remote.seed, ["push"]);

      await assert.rejects(
        service.pullWorkspace(workspace.id),
        (error: unknown) => {
          if (!(error instanceof GitWorkspaceError)) return false;
          assert.equal(error.code, "git_pull_not_fast_forward");
          assert.equal(error.status, 409);
          const details = error.details as
            | { status?: { ahead?: number; behind?: number } }
            | undefined;
          assert.ok(details?.status);
          assert.ok((details.status.ahead ?? 0) >= 1);
          assert.ok((details.status.behind ?? 0) >= 1);
          return true;
        },
      );
      assert.equal(
        normalize(await fs.readFile(path.join(workspace.root, "a.txt"), "utf8")),
        "local\n",
      );
      const after = h.store.getWorkspace(workspace.id);
      assert.equal(after?.source?.kind, "cloud");
      if (after?.source?.kind === "cloud") {
        assert.equal(after.source.lastPulledAt, before);
      }
      assert.ok(
        h.audits.some((entry) => entry.type === "workspace.cloud_pull_conflict"),
      );
    });
  });

  it("diff / push：显式确认必填；commit+push 到 bare；无改动跳过 commit；远端领先 409 且带 status", async () => {
    await withHarness(async (h) => {
      const remote = await makeRemote(path.join(h.base), "acme", "demo");
      const service = h.makeService();
      const workspace = await service.cloneWorkspace(h.store.defaultProjectId, {
        provider: "github",
        owner: "acme",
        repo: "demo",
        branch: "main",
      });
      git(workspace.root, ["config", "user.name", "Prism Test"]);
      git(workspace.root, ["config", "user.email", "prism-test@example.com"]);
      await fs.writeFile(path.join(workspace.root, "a.txt"), "pushed v1\n");
      const diff = await service.workspaceDiff(workspace.id);
      assert.match(diff.diff.stat, /a\.txt/);

      await assert.rejects(
        service.pushWorkspace(workspace.id, {
          message: "update a",
          confirm: false,
        }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "confirmation_required" &&
          error.status === 400,
      );
      await assert.rejects(
        service.pushWorkspace(workspace.id, { message: "  ", confirm: true }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "invalid_commit_message" &&
          error.status === 400,
      );

      const pushed = await service.pushWorkspace(workspace.id, {
        message: "update a",
        confirm: true,
      });
      assert.equal(pushed.committed, true);
      assert.equal(pushed.status?.clean, true);
      assert.match(
        git(remote.bare, ["log", "-1", "--pretty=%s", "refs/heads/main"]),
        /update a/,
      );
      assert.ok(
        h.audits.some(
          (entry) =>
            entry.type === "workspace.cloud_pushed" &&
            entry.payload.committed === true,
        ),
      );

      const noop = await service.pushWorkspace(workspace.id, {
        message: "nothing new",
        confirm: true,
      });
      assert.equal(noop.committed, false);

      git(remote.seed, ["pull", "--ff-only"]);
      await fs.writeFile(path.join(remote.seed, "a.txt"), "remote ahead\n");
      git(remote.seed, ["add", "a.txt"]);
      git(remote.seed, ["commit", "-m", "remote ahead"]);
      git(remote.seed, ["push"]);
      await assert.rejects(
        service.pushWorkspace(workspace.id, {
          message: "local attempt",
          confirm: true,
        }),
        (error: unknown) => {
          if (!(error instanceof GitWorkspaceError)) return false;
          assert.equal(error.code, "git_push_rejected");
          assert.equal(error.status, 409);
          const details = error.details as
            | { status?: { behind?: number } }
            | undefined;
          assert.ok((details?.status?.behind ?? 0) >= 1);
          return true;
        },
      );
      assert.ok(
        h.audits.some((entry) => entry.type === "workspace.cloud_push_rejected"),
      );
    });
  });

  it("branches / checkout / delete：分支列表、干净树切换、脏树与未知分支拒绝；删除需确认且拒活跃会话", async () => {
    await withHarness(async (h) => {
      await makeRemote(path.join(h.base), "acme", "demo");
      const service = h.makeService();
      const workspace = await service.cloneWorkspace(h.store.defaultProjectId, {
        provider: "github",
        owner: "acme",
        repo: "demo",
        branch: "main",
      });
      git(workspace.root, ["branch", "feature"]);
      const branches = await service.workspaceBranches(workspace.id);
      assert.ok(branches.branches.local.includes("main"));
      assert.ok(branches.branches.local.includes("feature"));
      assert.ok(branches.branches.remote.some((name) => name.endsWith("/main")));

      const switched = await service.checkoutWorkspace(workspace.id, {
        branch: "feature",
      });
      assert.equal(switched.status?.branch, "feature");
      assert.equal(
        switched.workspace.source?.kind === "cloud"
          ? switched.workspace.source.branch
          : null,
        "feature",
      );
      assert.ok(
        h.audits.some((entry) => entry.type === "workspace.cloud_branch_switched"),
      );

      await fs.writeFile(path.join(workspace.root, "a.txt"), "dirty\n");
      await assert.rejects(
        service.checkoutWorkspace(workspace.id, { branch: "main" }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "git_checkout_dirty" &&
          error.status === 409,
      );
      git(workspace.root, ["checkout", "--", "a.txt"]);
      await assert.rejects(
        service.checkoutWorkspace(workspace.id, { branch: "no-such-branch" }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "git_branch_not_found" &&
          error.status === 404,
      );
      await assert.rejects(
        service.checkoutWorkspace(workspace.id, { branch: "-b evil" }),
        (error: unknown) =>
          error instanceof GitWorkspaceError && error.code === "invalid_branch",
      );

      await assert.rejects(
        service.deleteWorkspace(workspace.id, { confirm: false }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "confirmation_required" &&
          error.status === 400,
      );
      const session = h.store.createSession({
        model: "fake",
        workspace: workspace.root,
        workspaceId: workspace.id,
        projectId: h.store.defaultProjectId,
      });
      h.store.updateSession(session.id, { status: "running" });
      await assert.rejects(
        service.deleteWorkspace(workspace.id, { confirm: true }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "workspace_busy" &&
          error.status === 409,
      );
      h.store.updateSession(session.id, { status: "idle" });
      await assert.rejects(
        service.deleteWorkspace(h.store.defaultWorkspaceId, { confirm: true }),
        (error: unknown) =>
          error instanceof GitWorkspaceError &&
          error.code === "workspace_not_cloud" &&
          error.status === 400,
      );
      const removed = await service.deleteWorkspace(workspace.id, {
        confirm: true,
      });
      assert.equal(removed.deleted, true);
      assert.equal(h.store.getWorkspace(workspace.id), undefined);
      assert.equal(
        await fs
          .access(workspace.root)
          .then(() => true)
          .catch(() => false),
        false,
      );
      assert.ok(
        h.audits.some((entry) => entry.type === "workspace.cloud_deleted"),
      );
    });
  });
});

describe("store workspace source 迁移", () => {
  it("旧库 workspaces 表补 source_json，旧行无 source；新行 source 持久化并可更新", async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "prism-cloud-store-"));
    const root = path.join(base, "ws");
    await fs.mkdir(root, { recursive: true });
    const dbPath = path.join(base, "legacy.db");
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(
      `CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        root TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    );
    legacy
      .prepare(
        `INSERT INTO workspaces (id, project_id, name, root, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("old-ws", "old-project", "old", root, 0, 1, 1);
    legacy.close();

    const store = new AgentStore(dbPath, root);
    try {
      assert.equal(store.getWorkspace("old-ws")?.source, undefined);
      const source: CloudWorkspaceSource = {
        kind: "cloud",
        provider: "github",
        owner: "a",
        repo: "b",
        branch: "main",
        url: "https://github.com/a/b.git",
        clonedAt: 1,
        lastPulledAt: null,
      };
      const created = store.createWorkspace({
        projectId: store.defaultProjectId,
        name: "cloud",
        root: path.join(root, "cloud", "github", "a", "b"),
        source,
      });
      assert.equal(created.source?.kind, "cloud");
      const updated = store.updateWorkspaceSource(created.id, {
        ...source,
        lastPulledAt: 42,
      });
      assert.equal(
        updated?.source?.kind === "cloud" ? updated.source.lastPulledAt : null,
        42,
      );
      assert.equal(store.getWorkspaceByRoot(created.root)?.id, created.id);
    } finally {
      store.close();
      await fs.rm(base, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});

describe("HTTP：cloud workspace 路由错误映射", () => {
  let root: string;
  let port: number;
  let token: string;
  let child: ChildProcess | undefined;
  let defaultProjectId: string;
  let defaultWorkspaceId: string;

  interface HttpResult {
    status: number;
    json: {
      ok: boolean;
      data?: {
        defaultProjectId?: string;
        defaultWorkspaceId?: string;
      };
      error?: { code: string; message: string };
    };
  }

  async function freePort(): Promise<number> {
    const probe = net.createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const address = probe.address();
    const chosen = address && typeof address === "object" ? address.port : 0;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    return chosen;
  }

  async function api(
    method: string,
    pathname: string,
    body?: Record<string, unknown>,
  ): Promise<HttpResult> {
    const headers: Record<string, string> = {};
    if (body) headers["content-type"] = "application/json";
    if (token) headers.authorization = "Bearer " + token;
    const response = await fetch(
      "http://127.0.0.1:" + String(port) + pathname,
      {
        method,
        headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
    return {
      status: response.status,
      json: (await response.json()) as HttpResult["json"],
    };
  }

  before(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "prism-cloud-http-"));
    port = await freePort();
    const kernelEnv: NodeJS.ProcessEnv = {
      ...process.env,
      AGENT_PORT: String(port),
      AGENT_DB: path.join(root, "agent.db"),
      AGENT_WORKSPACE: path.join(root, "workspace"),
      AGENT_DEMO_MODEL: "1",
    };
    delete kernelEnv.AGENT_AUTH_TOKEN;
    delete kernelEnv.AGENT_AUTH_TOKEN_FILE;
    delete kernelEnv.AGENT_SHELL_EXECUTOR_URL;
    delete kernelEnv.AGENT_SHELL_EXECUTOR_TOKEN;
    child = spawn(process.execPath, [TSX_CLI, "src/index.ts"], {
      cwd: SERVER_DIR,
      env: kernelEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", () => undefined);
    child.stderr?.on("data", () => undefined);
    const started = Date.now();
    for (;;) {
      try {
        const response = await fetch(
          "http://127.0.0.1:" + String(port) + "/api/health",
        );
        if (response.ok) break;
      } catch {
        /* server still starting */
      }
      if (Date.now() - started > 15_000) throw new Error("server did not start");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    token = (await fs.readFile(path.join(root, ".agent-token"), "utf8")).trim();
    const projects = await api("GET", "/api/projects");
    defaultProjectId = projects.json.data?.defaultProjectId ?? "";
    defaultWorkspaceId = projects.json.data?.defaultWorkspaceId ?? "";
    assert.ok(defaultProjectId);
    assert.ok(defaultWorkspaceId);
  });

  after(async () => {
    if (child && child.exitCode === null) {
      const exited = new Promise<void>((resolve) =>
        child?.once("exit", () => resolve()),
      );
      child.kill("SIGTERM");
      await Promise.race([
        exited,
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
      if (child.exitCode === null) {
        const killed = new Promise<void>((resolve) =>
          child?.once("exit", () => resolve()),
        );
        child.kill("SIGKILL");
        await Promise.race([
          killed,
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
      }
    }
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        await fs.rm(root, { recursive: true, force: true });
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  });

  it("clone 路由：非法 provider 400；未连接 provider 409（不触网）；本地工作区 status/pull 400；未知 404", async () => {
    const invalid = await api(
      "POST",
      "/api/projects/" + defaultProjectId + "/workspaces/cloud",
      { provider: "bitbucket", owner: "acme", repo: "demo", branch: "main" },
    );
    assert.equal(invalid.status, 400);
    assert.equal(invalid.json.error?.code, "invalid_git_provider");

    const notConnected = await api(
      "POST",
      "/api/projects/" + defaultProjectId + "/workspaces/cloud",
      { provider: "github", owner: "acme", repo: "demo", branch: "main" },
    );
    assert.equal(notConnected.status, 409);
    assert.equal(notConnected.json.error?.code, "git_provider_not_connected");

    const localStatus = await api(
      "GET",
      "/api/workspaces/" + defaultWorkspaceId + "/cloud/status",
    );
    assert.equal(localStatus.status, 400);
    assert.equal(localStatus.json.error?.code, "workspace_not_cloud");

    const localPull = await api(
      "POST",
      "/api/workspaces/" + defaultWorkspaceId + "/cloud/pull",
    );
    assert.equal(localPull.status, 400);
    assert.equal(localPull.json.error?.code, "workspace_not_cloud");

    const missing = await api(
      "GET",
      "/api/workspaces/missing-workspace/cloud/status",
    );
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error?.code, "workspace_not_found");

    const localDiff = await api(
      "GET",
      "/api/workspaces/" + defaultWorkspaceId + "/cloud/diff",
    );
    assert.equal(localDiff.status, 400);
    assert.equal(localDiff.json.error?.code, "workspace_not_cloud");

    const missingConfirm = await api(
      "POST",
      "/api/workspaces/" + defaultWorkspaceId + "/cloud/push",
      { message: "x" },
    );
    assert.equal(missingConfirm.status, 400);
    assert.equal(missingConfirm.json.error?.code, "confirmation_required");

    const localPush = await api(
      "POST",
      "/api/workspaces/" + defaultWorkspaceId + "/cloud/push",
      { message: "x", confirm: true },
    );
    assert.equal(localPush.status, 400);
    assert.equal(localPush.json.error?.code, "workspace_not_cloud");

    const localBranches = await api(
      "GET",
      "/api/workspaces/" + defaultWorkspaceId + "/cloud/branches",
    );
    assert.equal(localBranches.status, 400);
    assert.equal(localBranches.json.error?.code, "workspace_not_cloud");

    const localCheckout = await api(
      "POST",
      "/api/workspaces/" + defaultWorkspaceId + "/cloud/checkout",
      { branch: "main" },
    );
    assert.equal(localCheckout.status, 400);
    assert.equal(localCheckout.json.error?.code, "workspace_not_cloud");

    const deleteNoConfirm = await api(
      "DELETE",
      "/api/workspaces/" + defaultWorkspaceId,
    );
    assert.equal(deleteNoConfirm.status, 400);
    assert.equal(deleteNoConfirm.json.error?.code, "confirmation_required");

    const localDelete = await api(
      "DELETE",
      "/api/workspaces/" + defaultWorkspaceId + "?confirm=true",
    );
    assert.equal(localDelete.status, 400);
    assert.equal(localDelete.json.error?.code, "workspace_not_cloud");

    const missingBranches = await api(
      "GET",
      "/api/workspaces/missing-workspace/cloud/branches",
    );
    assert.equal(missingBranches.status, 404);
    assert.equal(missingBranches.json.error?.code, "workspace_not_found");
  });
});
