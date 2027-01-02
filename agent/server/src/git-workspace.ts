/**
 * 云端工作区编排（PR-028 P0，CLOUD-GIT-2）。
 *
 * 口径（docs/prism/CLOUD-WORKSPACE-AND-EXECUTOR.md）：云端仓库只做本机 clone 镜像；
 * git 操作交给执行器 `/git/*` 固定 argv 完成；token 只在内核内存（GitRepository），
 * 仅在调用执行器时拼成 Basic header 放进请求体 `authHeader`，不落库、不回显、不给模型。
 * 错误详情/审计事件一律不带 token 与 authHeader。
 */
import path from "node:path";
import fsp from "node:fs/promises";
import { isGitProvider } from "./git-providers.js";
import type { GitProviderId, GitRepository } from "./git-providers.js";
import type { AgentStore } from "./store.js";
import type {
  CloudGitProvider,
  CloudWorkspaceSource,
  Workspace,
} from "./types.js";

const PROVIDER_HOSTS: Record<CloudGitProvider, string> = {
  github: "github.com",
  gitlab: "gitlab.com",
  gitee: "gitee.com",
};

const OWNER_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;

const CLONE_TIMEOUT_MS = 11 * 60 * 1000;
const PULL_TIMEOUT_MS = 130_000;
const PUSH_TIMEOUT_MS = 330_000;
const CHECKOUT_TIMEOUT_MS = 60_000;
const STATUS_TIMEOUT_MS = 30_000;
const MAX_COMMIT_MESSAGE_CHARS = 2000;

export class GitWorkspaceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "GitWorkspaceError";
  }
}

export interface GitWorkspaceExecutor {
  url: string;
  token: string;
}

export interface GitWorkspaceStatusEntry {
  status: string;
  path: string;
}

export interface GitWorkspaceStatus {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  clean: boolean;
  entries: GitWorkspaceStatusEntry[];
  raw: string;
}

export interface GitWorkspaceServiceOptions {
  store: AgentStore;
  workspaceRoot: string;
  executor?: GitWorkspaceExecutor;
  gitRepos?: Pick<GitRepository, "authHeaderFor">;
  audit?: (type: string, payload: Record<string, unknown>) => void;
  /** 测试可注入本地 bare repo 的 file:// URL；生产缺省按 provider+owner+repo 生成。 */
  repoUrlFor?: (
    provider: CloudGitProvider,
    owner: string,
    repo: string,
  ) => string;
}

export function buildCloudRepoUrl(
  provider: CloudGitProvider,
  owner: string,
  repo: string,
): string {
  return "https://" + PROVIDER_HOSTS[provider] + "/" + owner + "/" + repo + ".git";
}

export function cloudDirFor(
  provider: CloudGitProvider,
  owner: string,
  repo: string,
): string {
  return ["cloud", provider, ...owner.split("/"), repo].join("/");
}

export function isValidCloudOwner(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 200) return false;
  const segments = value.split("/");
  return segments.length > 0 && segments.every((part) => OWNER_SEGMENT_RE.test(part));
}

export function isValidCloudRepo(value: unknown): value is string {
  return typeof value === "string" && REPO_RE.test(value) && value !== "." && value !== "..";
}

export function isValidCloudBranch(value: unknown): value is string {
  if (typeof value !== "string" || !BRANCH_RE.test(value)) return false;
  if (value.includes("..") || value.includes("//")) return false;
  if (value.endsWith("/") || value.endsWith(".") || value.endsWith(".lock")) return false;
  return value
    .split("/")
    .every(
      (part) =>
        part.length > 0 &&
        !part.startsWith(".") &&
        !part.endsWith(".lock") &&
        part !== "@",
    );
}

export class GitWorkspaceService {
  private readonly store: AgentStore;
  private readonly workspaceRoot: string;
  private readonly executor?: GitWorkspaceExecutor;
  private readonly gitRepos?: Pick<GitRepository, "authHeaderFor">;
  private readonly audit?: (type: string, payload: Record<string, unknown>) => void;
  private readonly repoUrlFor: (
    provider: CloudGitProvider,
    owner: string,
    repo: string,
  ) => string;

  constructor(options: GitWorkspaceServiceOptions) {
    this.store = options.store;
    this.workspaceRoot = path.resolve(options.workspaceRoot);
    this.executor = options.executor;
    this.gitRepos = options.gitRepos;
    this.audit = options.audit;
    this.repoUrlFor = options.repoUrlFor ?? buildCloudRepoUrl;
  }

  private executorConfig(): GitWorkspaceExecutor {
    if (
      !this.executor ||
      typeof this.executor.url !== "string" ||
      !this.executor.url.trim() ||
      typeof this.executor.token !== "string" ||
      !this.executor.token.trim()
    ) {
      throw new GitWorkspaceError(
        "git_executor_unavailable",
        "git executor is not configured",
        503,
      );
    }
    return this.executor;
  }

  private requireAuthHeader(provider: CloudGitProvider): string {
    const header = this.gitRepos?.authHeaderFor(provider as GitProviderId);
    if (!header) {
      throw new GitWorkspaceError(
        "git_provider_not_connected",
        "connect the git provider before using cloud workspace",
        409,
      );
    }
    return header;
  }

  private async requestExecutor(
    method: "GET" | "POST",
    pathWithQuery: string,
    body?: unknown,
    timeoutMs = STATUS_TIMEOUT_MS,
  ): Promise<Record<string, unknown>> {
    const executor = this.executorConfig();
    const base = executor.url.replace(/\/+$/, "");
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("git executor timeout"));
    }, timeoutMs);
    timer.unref?.();
    try {
      const response = await fetch(base + pathWithQuery, {
        method,
        headers: {
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          authorization: "Bearer " + executor.token,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      const text = await response.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      if (!response.ok) {
        const record =
          parsed && typeof parsed === "object"
            ? (parsed as Record<string, unknown>)
            : {};
        const code =
          typeof record.error === "string" ? record.error : "git_executor_error";
        const detail =
          typeof record.detail === "string"
            ? record.detail
            : "git executor returned HTTP " + String(response.status);
        let status = 502;
        if (response.status === 409) status = 409;
        else if (response.status === 400 || response.status === 404) status = response.status;
        else if (response.status === 413) status = 413;
        else if (response.status === 504) status = 504;
        const details =
          record.details && typeof record.details === "object"
            ? record.details
            : { executorStatus: response.status };
        throw new GitWorkspaceError(code, detail, status, details);
      }
      return parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : {};
    } catch (error) {
      if (error instanceof GitWorkspaceError) throw error;
      if (timedOut) {
        throw new GitWorkspaceError(
          "git_executor_timeout",
          "git executor request timed out",
          504,
        );
      }
      throw new GitWorkspaceError(
        "git_executor_unreachable",
        error instanceof Error ? error.message : "git executor unreachable",
        502,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private parseStatus(raw: Record<string, unknown>): GitWorkspaceStatus {
    const entries = Array.isArray(raw.entries)
      ? raw.entries
          .filter((entry): entry is Record<string, unknown> =>
            Boolean(entry && typeof entry === "object"),
          )
          .map((entry) => ({
            status: typeof entry.status === "string" ? entry.status : "",
            path: typeof entry.path === "string" ? entry.path : "",
          }))
      : [];
    return {
      branch: typeof raw.branch === "string" ? raw.branch : "",
      upstream: typeof raw.upstream === "string" ? raw.upstream : null,
      ahead: typeof raw.ahead === "number" ? raw.ahead : 0,
      behind: typeof raw.behind === "number" ? raw.behind : 0,
      clean: raw.clean === true,
      entries,
      raw: typeof raw.raw === "string" ? raw.raw : "",
    };
  }

  private requireCloudWorkspace(workspaceId: string): {
    workspace: Workspace;
    source: CloudWorkspaceSource;
    dir: string;
  } {
    const workspace = this.store.getWorkspace(workspaceId);
    if (!workspace) {
      throw new GitWorkspaceError("workspace_not_found", "workspace not found", 404);
    }
    const source = workspace.source;
    if (!source || source.kind !== "cloud") {
      throw new GitWorkspaceError(
        "workspace_not_cloud",
        "workspace is not a cloud workspace",
        400,
      );
    }
    const rel = path.relative(this.workspaceRoot, path.resolve(workspace.root));
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new GitWorkspaceError(
        "workspace_not_cloud",
        "cloud workspace is outside kernel workspace root",
        400,
      );
    }
    const dir = rel.split(path.sep).join("/");
    if (!dir.startsWith("cloud/")) {
      throw new GitWorkspaceError(
        "workspace_not_cloud",
        "cloud workspace is outside cloud directory",
        400,
      );
    }
    return { workspace, source, dir };
  }

  private async fetchStatus(dir: string): Promise<GitWorkspaceStatus> {
    const raw = await this.requestExecutor(
      "GET",
      "/git/status?dir=" + encodeURIComponent(dir),
      undefined,
      STATUS_TIMEOUT_MS,
    );
    return this.parseStatus(raw);
  }

  private async safeStatus(dir: string): Promise<GitWorkspaceStatus | null> {
    try {
      return await this.fetchStatus(dir);
    } catch {
      return null;
    }
  }

  async cloneWorkspace(
    projectId: string,
    input: {
      provider?: unknown;
      owner?: unknown;
      repo?: unknown;
      branch?: unknown;
    },
  ): Promise<Workspace> {
    const project = this.store.getProject(projectId);
    if (!project) {
      throw new GitWorkspaceError("project_not_found", "project not found", 404);
    }
    if (!isGitProvider(input.provider)) {
      throw new GitWorkspaceError(
        "invalid_git_provider",
        "provider must be github, gitlab or gitee",
        400,
      );
    }
    const provider = input.provider as CloudGitProvider;
    if (!isValidCloudOwner(input.owner)) {
      throw new GitWorkspaceError("invalid_repo", "owner is invalid", 400);
    }
    if (!isValidCloudRepo(input.repo)) {
      throw new GitWorkspaceError("invalid_repo", "repo is invalid", 400);
    }
    if (!isValidCloudBranch(input.branch)) {
      throw new GitWorkspaceError("invalid_branch", "branch is invalid", 400);
    }
    const owner = input.owner;
    const repo = input.repo;
    const branch = input.branch;
    const authHeader = this.requireAuthHeader(provider);
    this.executorConfig();
    const dir = cloudDirFor(provider, owner, repo);
    const root = path.resolve(this.workspaceRoot, ...dir.split("/"));
    const existing = this.store.getWorkspaceByRoot(root);
    if (existing) {
      throw new GitWorkspaceError(
        "cloud_workspace_exists",
        "workspace already exists for this repository",
        409,
        { workspaceId: existing.id },
      );
    }
    const sourceUrl = buildCloudRepoUrl(provider, owner, repo);
    const cloneUrl = this.repoUrlFor(provider, owner, repo);
    await this.requestExecutor(
      "POST",
      "/git/clone",
      { url: cloneUrl, dir, branch, authHeader },
      CLONE_TIMEOUT_MS,
    );
    const source: CloudWorkspaceSource = {
      kind: "cloud",
      provider,
      owner,
      repo,
      branch,
      url: sourceUrl,
      clonedAt: Date.now(),
      lastPulledAt: null,
    };
    let workspace: Workspace;
    try {
      workspace = this.store.createWorkspace({
        projectId,
        name: owner + "/" + repo,
        root,
        source,
      });
    } catch (error) {
      throw new GitWorkspaceError(
        "workspace_create_failed",
        error instanceof Error ? error.message : "failed to create workspace",
        500,
      );
    }
    this.audit?.("workspace.cloud_cloned", {
      workspaceId: workspace.id,
      projectId,
      provider,
      owner,
      repo,
      branch,
    });
    return workspace;
  }

  async workspaceStatus(
    workspaceId: string,
  ): Promise<{ workspace: Workspace; status: GitWorkspaceStatus }> {
    const { workspace, dir } = this.requireCloudWorkspace(workspaceId);
    const status = await this.fetchStatus(dir);
    return { workspace, status };
  }

  async pullWorkspace(
    workspaceId: string,
  ): Promise<{ workspace: Workspace; status: GitWorkspaceStatus | null }> {
    const { workspace, source, dir } = this.requireCloudWorkspace(workspaceId);
    const authHeader = this.requireAuthHeader(source.provider);
    try {
      await this.requestExecutor(
        "POST",
        "/git/pull",
        { dir, authHeader },
        PULL_TIMEOUT_MS,
      );
    } catch (error) {
      if (
        error instanceof GitWorkspaceError &&
        (error.code === "git_pull_not_fast_forward" ||
          error.code === "git_pull_dirty_worktree")
      ) {
        let status: GitWorkspaceStatus | null;
        try {
          status = await this.fetchStatus(dir);
        } catch {
          status = null;
        }
        this.audit?.("workspace.cloud_pull_conflict", {
          workspaceId,
          provider: source.provider,
          code: error.code,
        });
        throw new GitWorkspaceError(error.code, error.message, 409, { status });
      }
      throw error;
    }
    const updatedSource: CloudWorkspaceSource = {
      ...source,
      lastPulledAt: Date.now(),
    };
    const updated = this.store.updateWorkspaceSource(workspaceId, updatedSource) ?? workspace;
    let status: GitWorkspaceStatus | null;
    try {
      status = await this.fetchStatus(dir);
    } catch {
      status = null;
    }
    this.audit?.("workspace.cloud_pulled", {
      workspaceId,
      provider: source.provider,
      owner: source.owner,
      repo: source.repo,
      branch: source.branch,
    });
    return { workspace: updated, status };
  }

  async workspaceDiff(
    workspaceId: string,
  ): Promise<{ workspace: Workspace; diff: { stat: string } }> {
    const { workspace, dir } = this.requireCloudWorkspace(workspaceId);
    const raw = await this.requestExecutor(
      "GET",
      "/git/diff?dir=" + encodeURIComponent(dir),
      undefined,
      STATUS_TIMEOUT_MS,
    );
    return {
      workspace,
      diff: { stat: typeof raw.stat === "string" ? raw.stat : "" },
    };
  }

  async pushWorkspace(
    workspaceId: string,
    input: { message?: unknown; confirm?: unknown } = {},
  ): Promise<{
    workspace: Workspace;
    status: GitWorkspaceStatus | null;
    committed: boolean;
  }> {
    if (input.confirm !== true) {
      throw new GitWorkspaceError(
        "confirmation_required",
        "explicit confirmation is required before commit and push",
        400,
      );
    }
    if (typeof input.message !== "string" || !input.message.trim()) {
      throw new GitWorkspaceError(
        "invalid_commit_message",
        "commit message is required",
        400,
      );
    }
    const message = input.message;
    if (message.length > MAX_COMMIT_MESSAGE_CHARS || message.includes("\0")) {
      throw new GitWorkspaceError(
        "invalid_commit_message",
        "commit message is invalid",
        400,
      );
    }
    const { workspace, source, dir } = this.requireCloudWorkspace(workspaceId);
    const authHeader = this.requireAuthHeader(source.provider);
    let committed = true;
    try {
      await this.requestExecutor(
        "POST",
        "/git/commit",
        { dir, message },
        PULL_TIMEOUT_MS,
      );
    } catch (error) {
      if (error instanceof GitWorkspaceError && error.code === "git_nothing_to_commit") {
        committed = false;
      } else if (error instanceof GitWorkspaceError) {
        const details =
          error.details && typeof error.details === "object"
            ? { ...error.details }
            : {};
        throw new GitWorkspaceError(error.code, error.message, error.status, {
          ...details,
          status: await this.safeStatus(dir),
        });
      } else {
        throw error;
      }
    }
    try {
      await this.requestExecutor(
        "POST",
        "/git/push",
        { dir, authHeader },
        PUSH_TIMEOUT_MS,
      );
    } catch (error) {
      if (error instanceof GitWorkspaceError) {
        const details =
          error.details && typeof error.details === "object"
            ? { ...error.details }
            : {};
        if (error.code === "git_push_rejected") {
          try {
            await this.requestExecutor(
              "POST",
              "/git/fetch",
              { dir, authHeader },
              PULL_TIMEOUT_MS,
            );
          } catch {
            /* fetch 失败不掩盖原始 push 拒绝原因 */
          }
        }
        const status = await this.safeStatus(dir);
        if (error.code === "git_push_rejected") {
          this.audit?.("workspace.cloud_push_rejected", {
            workspaceId,
            provider: source.provider,
            code: error.code,
          });
        }
        throw new GitWorkspaceError(error.code, error.message, error.status, {
          ...details,
          status,
        });
      }
      throw error;
    }
    const status = await this.safeStatus(dir);
    const latest = this.store.getWorkspace(workspaceId) ?? workspace;
    this.audit?.("workspace.cloud_pushed", {
      workspaceId,
      provider: source.provider,
      owner: source.owner,
      repo: source.repo,
      branch: source.branch,
      committed,
    });
    return { workspace: latest, status, committed };
  }

  async workspaceBranches(
    workspaceId: string,
  ): Promise<{
    workspace: Workspace;
    branches: { local: string[]; remote: string[] };
  }> {
    const { workspace, dir } = this.requireCloudWorkspace(workspaceId);
    const raw = await this.requestExecutor(
      "GET",
      "/git/branches?dir=" + encodeURIComponent(dir),
      undefined,
      STATUS_TIMEOUT_MS,
    );
    const local = Array.isArray(raw.local)
      ? raw.local.filter((item): item is string => typeof item === "string")
      : [];
    const remote = Array.isArray(raw.remote)
      ? raw.remote.filter((item): item is string => typeof item === "string")
      : [];
    return { workspace, branches: { local, remote } };
  }

  async checkoutWorkspace(
    workspaceId: string,
    input: { branch?: unknown } = {},
  ): Promise<{ workspace: Workspace; status: GitWorkspaceStatus | null }> {
    const { workspace, source, dir } = this.requireCloudWorkspace(workspaceId);
    if (!isValidCloudBranch(input.branch)) {
      throw new GitWorkspaceError("invalid_branch", "branch is invalid", 400);
    }
    const branch = input.branch;
    try {
      await this.requestExecutor(
        "POST",
        "/git/checkout",
        { dir, branch },
        CHECKOUT_TIMEOUT_MS,
      );
    } catch (error) {
      if (error instanceof GitWorkspaceError) {
        const details =
          error.details && typeof error.details === "object"
            ? { ...error.details }
            : {};
        throw new GitWorkspaceError(error.code, error.message, error.status, {
          ...details,
          status: await this.safeStatus(dir),
        });
      }
      throw error;
    }
    const updated =
      this.store.updateWorkspaceSource(workspaceId, { ...source, branch }) ?? workspace;
    const status = await this.safeStatus(dir);
    this.audit?.("workspace.cloud_branch_switched", {
      workspaceId,
      provider: source.provider,
      from: source.branch,
      to: branch,
    });
    return { workspace: updated, status };
  }

  private insidePath(root: string, candidate: string): boolean {
    const rel = path.relative(root, candidate);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  }

  async deleteWorkspace(
    workspaceId: string,
    input: { confirm?: unknown } = {},
  ): Promise<{ deleted: true; workspaceId: string }> {
    if (input.confirm !== true) {
      throw new GitWorkspaceError(
        "confirmation_required",
        "explicit confirmation is required before deleting cloud workspace",
        400,
      );
    }
    const { workspace, source } = this.requireCloudWorkspace(workspaceId);
    if (workspace.isDefault) {
      throw new GitWorkspaceError(
        "workspace_delete_default",
        "cannot delete the default workspace",
        409,
      );
    }
    const busy = this.store
      .listSessions()
      .some(
        (session) =>
          session.workspaceId === workspaceId &&
          (session.status === "running" ||
            session.status === "waiting_approval"),
      );
    if (busy) {
      throw new GitWorkspaceError(
        "workspace_busy",
        "workspace has a running or waiting session",
        409,
      );
    }
    const expectedRoot = path.resolve(
      this.workspaceRoot,
      ...cloudDirFor(source.provider, source.owner, source.repo).split("/"),
    );
    if (path.resolve(workspace.root) !== expectedRoot) {
      throw new GitWorkspaceError(
        "workspace_not_cloud",
        "cloud workspace root does not match its source",
        400,
      );
    }
    const rootReal = await fsp.realpath(this.workspaceRoot).catch(() => null);
    if (!rootReal) {
      throw new GitWorkspaceError("git_root_missing", "executor root does not exist", 500);
    }
    if (!this.insidePath(rootReal, expectedRoot)) {
      throw new GitWorkspaceError(
        "workspace_not_cloud",
        "cloud workspace is outside kernel workspace root",
        400,
      );
    }
    const parentReal = await fsp
      .realpath(path.dirname(expectedRoot))
      .catch(() => null);
    if (parentReal && !this.insidePath(rootReal, parentReal)) {
      throw new GitWorkspaceError(
        "workspace_not_cloud",
        "cloud workspace is outside kernel workspace root",
        400,
      );
    }
    const leaf = await fsp.lstat(expectedRoot).catch(() => null);
    if (leaf) {
      if (!parentReal) {
        throw new GitWorkspaceError(
          "workspace_not_cloud",
          "cloud workspace parent is invalid",
          400,
        );
      }
      if (leaf.isSymbolicLink()) await fsp.unlink(expectedRoot);
      else if (leaf.isDirectory()) {
        await fsp.rm(expectedRoot, { recursive: true, force: true });
      } else {
        await fsp.rm(expectedRoot, { force: true });
      }
    }
    this.store.deleteWorkspace(workspaceId);
    this.audit?.("workspace.cloud_deleted", {
      workspaceId,
      provider: source.provider,
      owner: source.owner,
      repo: source.repo,
      branch: source.branch,
    });
    return { deleted: true as const, workspaceId };
  }
}
