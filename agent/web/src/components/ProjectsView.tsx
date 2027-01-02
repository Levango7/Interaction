import { useEffect, useState } from "react";
import type {
  CloudCheckoutOutcome,
  CloudCloneInput,
  CloudDeleteOutcome,
  CloudPullOutcome,
  CloudPushOutcome,
  CloudWorkspaceBranches,
  CloudWorkspaceStatus,
  GitProviderId,
  GitProviderStatus,
  GitRepo,
  ProjectWithWorkspaces,
  Session,
  Task,
  Workspace,
} from "../lib/types.js";
import { compactPath } from "../lib/format.js";
import { errorMessage } from "../lib/errorMessage.js";
import { Icon } from "./Icon.js";

export interface CloudWorkspaceActions {
  listGitProviders: () => Promise<GitProviderStatus[]>;
  listGitRepos: (provider: GitProviderId) => Promise<GitRepo[]>;
  cloneCloudWorkspace: (input: CloudCloneInput) => Promise<Workspace | null>;
  loadCloudStatus: (workspaceId: string) => Promise<CloudWorkspaceStatus | null>;
  pullCloudWorkspace: (workspaceId: string) => Promise<CloudPullOutcome>;
  loadCloudDiff: (workspaceId: string) => Promise<string | null>;
  pushCloudWorkspace: (
    workspaceId: string,
    message: string,
  ) => Promise<CloudPushOutcome>;
  loadCloudBranches: (
    workspaceId: string,
  ) => Promise<CloudWorkspaceBranches | null>;
  checkoutCloudWorkspace: (
    workspaceId: string,
    branch: string,
  ) => Promise<CloudCheckoutOutcome>;
  deleteCloudWorkspace: (workspaceId: string) => Promise<CloudDeleteOutcome>;
}

interface ProjectsViewProps {
  projects: ProjectWithWorkspaces[];
  currentProject: ProjectWithWorkspaces | null;
  currentWorkspace: Workspace | null;
  sessions: Session[];
  tasks: Task[];
  onSelectProject: (id: string) => void;
  onSelectWorkspace: (id: string) => void;
  onCreateProject: (name: string, root?: string) => Promise<unknown>;
  onCreateWorkspace: (
    name: string,
    root: string,
    isDefault?: boolean,
  ) => Promise<Workspace | null>;
  cloud?: CloudWorkspaceActions;
}

const PROVIDER_LABELS: Record<GitProviderId, string> = {
  github: "GitHub",
  gitlab: "GitLab",
  gitee: "Gitee",
};

function cloudErrorText(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") {
      if (code === "git_provider_not_connected") {
        return "请先在对话输入区「云端仓库」连接代码托管账号";
      }
      if (code === "git_executor_unavailable") {
        return "本机执行器未配置，无法克隆或拉取";
      }
      if (code === "cloud_workspace_exists") return "该仓库的工作区已存在";
      if (code === "git_pull_not_fast_forward") {
        return "本地与远端已分叉，无法快进拉取；请先手动处理分叉";
      }
      if (code === "git_pull_dirty_worktree") {
        return "工作区有未提交修改，拉取会覆盖本地改动";
      }
      if (code === "invalid_repo" || code === "invalid_branch") {
        return "仓库或分支名不合法";
      }
      if (code === "git_executor_unreachable") return "无法连接本机执行器";
      if (code === "request_timeout") return "请求超时";
    }
  }
  return errorMessage(error);
}

function pullErrorText(code: string, fallback: string): string {
  if (code === "git_pull_not_fast_forward") {
    return "本地与远端已分叉，拉取被拒绝（未执行 merge）；请先手动处理分叉";
  }
  if (code === "git_pull_dirty_worktree") {
    return "工作区有未提交修改，拉取被拒绝（未覆盖本地改动）";
  }
  return cloudErrorText({ code, message: fallback });
}

function pushErrorText(code: string, fallback: string): string {
  if (code === "git_push_rejected") {
    return "远端存在本地没有的新提交，推送被拒绝；请先拉取或手动处理分叉";
  }
  if (code === "git_nothing_to_commit") return "没有可提交的改动";
  if (code === "confirmation_required") return "需要显式确认后才能提交并推送";
  if (code === "invalid_commit_message") return "请填写有效的提交说明";
  return cloudErrorText({ code, message: fallback });
}

function checkoutErrorText(code: string, fallback: string): string {
  if (code === "git_checkout_dirty") {
    return "工作树有未提交改动，无法切换分支；请先提交或撤销改动";
  }
  if (code === "git_branch_not_found") return "目标分支不存在";
  if (code === "invalid_branch") return "分支名不合法";
  return cloudErrorText({ code, message: fallback });
}

function deleteErrorText(code: string, fallback: string): string {
  if (code === "workspace_busy") {
    return "该工作区有运行中或等待审批的会话，暂不能删除";
  }
  if (code === "workspace_delete_default") return "默认工作区不能删除";
  if (code === "confirmation_required") return "需要显式确认后才能删除云端工作区";
  return cloudErrorText({ code, message: fallback });
}

function formatCloudTime(timestamp: number | null): string {
  if (!timestamp) return "从未";
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return "从未";
  }
}

export function ProjectsView({
  projects,
  currentProject,
  currentWorkspace,
  sessions,
  tasks,
  onSelectProject,
  onSelectWorkspace,
  onCreateProject,
  onCreateWorkspace,
  cloud,
}: ProjectsViewProps) {
  const [projectName, setProjectName] = useState("");
  const [projectRoot, setProjectRoot] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceRoot, setWorkspaceRoot] = useState("");
  const [workspaceDefault, setWorkspaceDefault] = useState(false);
  const [busy, setBusy] = useState(false);

  const [cloudProvider, setCloudProvider] = useState<GitProviderId>("github");
  const [cloudProviders, setCloudProviders] = useState<GitProviderStatus[]>([]);
  const [cloudRepos, setCloudRepos] = useState<GitRepo[]>([]);
  const [cloudRepoId, setCloudRepoId] = useState("");
  const [cloudBranch, setCloudBranch] = useState("");
  const [cloudLoadingRepos, setCloudLoadingRepos] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudWorkspaceStatus | null>(null);
  const [cloudStatusError, setCloudStatusError] = useState<string | null>(null);
  const [cloudPullBusy, setCloudPullBusy] = useState(false);
  const [cloudPullMessage, setCloudPullMessage] = useState<string | null>(null);
  const [cloudDiff, setCloudDiff] = useState<string | null>(null);
  const [cloudDiffError, setCloudDiffError] = useState<string | null>(null);
  const [cloudCommitMessage, setCloudCommitMessage] = useState("");
  const [cloudConfirmOpen, setCloudConfirmOpen] = useState(false);
  const [cloudPushBusy, setCloudPushBusy] = useState(false);
  const [cloudPushError, setCloudPushError] = useState<string | null>(null);
  const [cloudPushNotice, setCloudPushNotice] = useState<string | null>(null);
  const [cloudBranches, setCloudBranches] = useState<CloudWorkspaceBranches | null>(null);
  const [cloudBranchPick, setCloudBranchPick] = useState("");
  const [cloudBranchBusy, setCloudBranchBusy] = useState(false);
  const [cloudBranchError, setCloudBranchError] = useState<string | null>(null);
  const [cloudDeleteOpen, setCloudDeleteOpen] = useState(false);
  const [cloudDeleteBusy, setCloudDeleteBusy] = useState(false);
  const [cloudDeleteError, setCloudDeleteError] = useState<string | null>(null);

  const listProviders = cloud?.listGitProviders;
  const listRepos = cloud?.listGitRepos;
  const cloneAction = cloud?.cloneCloudWorkspace;
  const loadStatus = cloud?.loadCloudStatus;
  const pullAction = cloud?.pullCloudWorkspace;
  const loadDiff = cloud?.loadCloudDiff;
  const pushAction = cloud?.pushCloudWorkspace;
  const loadBranches = cloud?.loadCloudBranches;
  const checkoutAction = cloud?.checkoutCloudWorkspace;
  const deleteAction = cloud?.deleteCloudWorkspace;

  useEffect(() => {
    if (!listProviders) return;
    let cancelled = false;
    void listProviders()
      .then((items) => {
        if (!cancelled) setCloudProviders(items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [listProviders]);

  const activeCloudProvider = cloudProviders.find(
    (item) => item.provider === cloudProvider,
  );
  const cloudProviderConnected = activeCloudProvider?.connected === true;

  useEffect(() => {
    if (!listRepos || !cloudProviderConnected) {
      setCloudRepos([]);
      return;
    }
    let cancelled = false;
    setCloudLoadingRepos(true);
    setCloudError(null);
    setCloudRepoId("");
    setCloudBranch("");
    void listRepos(cloudProvider)
      .then((items) => {
        if (!cancelled) setCloudRepos(items);
      })
      .catch((error: unknown) => {
        if (!cancelled) setCloudError(cloudErrorText(error));
      })
      .finally(() => {
        if (!cancelled) setCloudLoadingRepos(false);
      });
    return () => {
      cancelled = true;
    };
  }, [listRepos, cloudProvider, cloudProviderConnected]);

  const currentCloud =
    currentWorkspace?.source?.kind === "cloud" ? currentWorkspace : null;
  const currentCloudId = currentCloud?.id ?? null;

  useEffect(() => {
    setCloudStatus(null);
    setCloudStatusError(null);
    setCloudPullMessage(null);
    setCloudDiff(null);
    setCloudDiffError(null);
    setCloudCommitMessage("");
    setCloudConfirmOpen(false);
    setCloudPushError(null);
    setCloudPushNotice(null);
    setCloudBranches(null);
    setCloudBranchPick("");
    setCloudBranchBusy(false);
    setCloudBranchError(null);
    setCloudDeleteOpen(false);
    setCloudDeleteBusy(false);
    setCloudDeleteError(null);
    if (!currentCloudId || !loadStatus) return;
    let cancelled = false;
    void loadStatus(currentCloudId)
      .then((status) => {
        if (!cancelled) setCloudStatus(status);
      })
      .catch((error: unknown) => {
        if (!cancelled) setCloudStatusError(cloudErrorText(error));
      });
    if (loadDiff) {
      void loadDiff(currentCloudId)
        .then((stat) => {
          if (!cancelled) setCloudDiff(stat);
        })
        .catch((error: unknown) => {
          if (!cancelled) setCloudDiffError(cloudErrorText(error));
        });
    }
    if (loadBranches) {
      void loadBranches(currentCloudId)
        .then((branches) => {
          if (cancelled) return;
          setCloudBranches(branches);
          setCloudBranchPick((current) => current || branches?.local[0] || "");
        })
        .catch((error: unknown) => {
          if (!cancelled) setCloudBranchError(cloudErrorText(error));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [currentCloudId, loadStatus, loadDiff, loadBranches]);

  useEffect(() => {
    if (cloudStatus?.branch) setCloudBranchPick(cloudStatus.branch);
  }, [cloudStatus?.branch]);

  const createProject = async () => {
    if (!projectName.trim() || busy) return;
    setBusy(true);
    const created = await onCreateProject(
      projectName.trim(),
      projectRoot.trim() || undefined,
    );
    if (created) {
      setProjectName("");
      setProjectRoot("");
    }
    setBusy(false);
  };

  const createWorkspace = async () => {
    if (!workspaceName.trim() || !workspaceRoot.trim() || busy) return;
    setBusy(true);
    const created = await onCreateWorkspace(
      workspaceName.trim(),
      workspaceRoot.trim(),
      workspaceDefault,
    );
    if (created) {
      setWorkspaceName("");
      setWorkspaceRoot("");
      setWorkspaceDefault(false);
    }
    setBusy(false);
  };

  const selectCloudRepo = (repoId: string) => {
    setCloudRepoId(repoId);
    const repo = cloudRepos.find((item) => item.id === repoId);
    setCloudBranch(repo?.defaultBranch ?? "");
    setCloudError(null);
    setCloudNotice(null);
  };

  const cloneCloud = async () => {
    if (!cloneAction || cloudBusy) return;
    const repo = cloudRepos.find((item) => item.id === cloudRepoId);
    if (!repo) {
      setCloudError("请选择要克隆的仓库");
      return;
    }
    const branch = cloudBranch.trim();
    if (!branch) {
      setCloudError("请填写要克隆的分支");
      return;
    }
    const parts = repo.fullName.split("/").filter(Boolean);
    const repoName = parts.length > 0 ? parts[parts.length - 1] ?? "" : "";
    const owner = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
    if (!owner || !repoName) {
      setCloudError("仓库缺少命名空间（owner/repo）");
      return;
    }
    setCloudBusy(true);
    setCloudError(null);
    setCloudNotice(null);
    try {
      const workspace = await cloneAction({
        provider: cloudProvider,
        owner,
        repo: repoName,
        branch,
      });
      if (!workspace) {
        setCloudError("克隆失败，请查看顶部错误提示");
        return;
      }
      setCloudNotice("已克隆为云端工作区：" + workspace.name);
    } catch (error) {
      setCloudError(cloudErrorText(error));
    } finally {
      setCloudBusy(false);
    }
  };

  const refreshCloudStatus = async () => {
    if (!loadStatus || !currentCloudId) return;
    setCloudStatusError(null);
    setCloudDiffError(null);
    try {
      setCloudStatus(await loadStatus(currentCloudId));
    } catch (error) {
      setCloudStatusError(cloudErrorText(error));
    }
    if (loadDiff) {
      try {
        setCloudDiff(await loadDiff(currentCloudId));
      } catch (error) {
        setCloudDiffError(cloudErrorText(error));
      }
    }
    if (loadBranches) {
      try {
        setCloudBranches(await loadBranches(currentCloudId));
      } catch (error) {
        setCloudBranchError(cloudErrorText(error));
      }
    }
  };

  const pullCloud = async () => {
    if (!pullAction || !currentCloudId || cloudPullBusy) return;
    setCloudPullBusy(true);
    setCloudStatusError(null);
    setCloudPullMessage(null);
    try {
      const outcome: CloudPullOutcome = await pullAction(currentCloudId);
      if (outcome.ok) {
        setCloudStatus(outcome.status);
        const source = outcome.workspace.source;
        const stamp =
          source && source.kind === "cloud" && source.lastPulledAt
            ? new Date(source.lastPulledAt).toLocaleTimeString()
            : "";
        setCloudPullMessage(stamp ? "已拉取到最新（" + stamp + "）" : "已拉取到最新");
      } else {
        setCloudStatus(outcome.status ?? cloudStatus);
        setCloudStatusError(pullErrorText(outcome.code, outcome.message));
      }
    } catch (error) {
      setCloudStatusError(cloudErrorText(error));
    } finally {
      setCloudPullBusy(false);
    }
  };

  const refreshDiffAfterPush = async () => {
    if (!loadDiff || !currentCloudId) return;
    try {
      setCloudDiff(await loadDiff(currentCloudId));
    } catch {
      /* 差异刷新失败不掩盖推送结果 */
    }
  };

  const pushCloud = async () => {
    if (!pushAction || !currentCloudId || cloudPushBusy) return;
    const message = cloudCommitMessage.trim();
    if (!message) {
      setCloudPushError("请填写提交说明");
      return;
    }
    setCloudPushBusy(true);
    setCloudPushError(null);
    setCloudPushNotice(null);
    setCloudStatusError(null);
    setCloudPullMessage(null);
    try {
      const outcome: CloudPushOutcome = await pushAction(currentCloudId, message);
      if (outcome.ok) {
        setCloudStatus(outcome.status);
        setCloudConfirmOpen(false);
        setCloudCommitMessage("");
        setCloudPushNotice(
          outcome.committed ? "已提交并推送" : "已执行推送（没有新的本地改动）",
        );
        await refreshDiffAfterPush();
      } else {
        setCloudConfirmOpen(false);
        setCloudStatus(outcome.status ?? cloudStatus);
        setCloudPushError(pushErrorText(outcome.code, outcome.message));
        await refreshDiffAfterPush();
      }
    } catch (error) {
      setCloudConfirmOpen(false);
      setCloudPushError(cloudErrorText(error));
    } finally {
      setCloudPushBusy(false);
    }
  };

  const switchCloudBranch = async () => {
    if (!checkoutAction || !currentCloudId || cloudBranchBusy) return;
    const target = cloudBranchPick.trim();
    if (!target) return;
    setCloudBranchBusy(true);
    setCloudBranchError(null);
    setCloudStatusError(null);
    setCloudPullMessage(null);
    try {
      const outcome: CloudCheckoutOutcome = await checkoutAction(
        currentCloudId,
        target,
      );
      if (outcome.ok) {
        setCloudStatus(outcome.status);
        setCloudPullMessage("已切换到分支 " + target);
        if (loadDiff) {
          try {
            setCloudDiff(await loadDiff(currentCloudId));
          } catch {
            /* 忽略差异刷新失败 */
          }
        }
        if (loadBranches) {
          try {
            setCloudBranches(await loadBranches(currentCloudId));
          } catch {
            /* 忽略分支刷新失败 */
          }
        }
      } else {
        setCloudStatus(outcome.status ?? cloudStatus);
        setCloudBranchError(checkoutErrorText(outcome.code, outcome.message));
      }
    } catch (error) {
      setCloudBranchError(cloudErrorText(error));
    } finally {
      setCloudBranchBusy(false);
    }
  };

  const deleteCloudWorkspaceNow = async () => {
    if (!deleteAction || !currentCloudId || cloudDeleteBusy) return;
    setCloudDeleteBusy(true);
    setCloudDeleteError(null);
    try {
      const outcome = await deleteAction(currentCloudId);
      if (outcome.ok) {
        setCloudDeleteOpen(false);
        return;
      }
      setCloudDeleteError(deleteErrorText(outcome.code, outcome.message));
    } catch (error) {
      setCloudDeleteError(cloudErrorText(error));
    } finally {
      setCloudDeleteBusy(false);
    }
  };

  const providerLabel = PROVIDER_LABELS[cloudProvider];
  const branchOptions =
    cloudBranches?.local ??
    (cloudStatus?.branch ? [cloudStatus.branch] : []);
  const selectedCloudBranch = branchOptions.includes(cloudBranchPick)
    ? cloudBranchPick
    : branchOptions[0] ?? "";

  return (
    <section className="content-view">
      <header className="view-head">
        <div>
          <span className="eyebrow">项目</span>
          <h1>项目与工作区</h1>
          <p>项目是内容边界；一个项目可以有多个工作区，其中一个是默认工作区。</p>
        </div>
        <div className="view-stat">
          <strong>{projects.length}</strong>
          <span>项目</span>
        </div>
      </header>

      <div className="project-cards">
        {projects.map((project) => (
          <article
            key={project.id}
            className={
              "project-card" + (project.id === currentProject?.id ? " is-current" : "")
            }
          >
            <header>
              <button
                className="project-card-name"
                onClick={() => onSelectProject(project.id)}
              >
                <Icon name="layers" size={16} />
                <span>{project.name}</span>
              </button>
              <span className="workspace-count">
                {project.workspaces.length} 个工作区
              </span>
            </header>
            <div className="workspace-list">
              {project.workspaces.map((workspace) => (
                <button
                  key={workspace.id}
                  className={
                    "workspace-row" +
                    (workspace.id === currentWorkspace?.id ? " is-active" : "")
                  }
                  onClick={() => onSelectWorkspace(workspace.id)}
                >
                  <Icon name="folder" size={14} />
                  <span className="workspace-copy">
                    <strong>
                      {workspace.name}
                      {workspace.isDefault && <em>默认</em>}
                    </strong>
                    <span title={workspace.root}>{compactPath(workspace.root, 42)}</span>
                    {workspace.source?.kind === "cloud" && (
                      <span className="workspace-cloud-meta">
                        云端 · {PROVIDER_LABELS[workspace.source.provider]} · {workspace.source.branch}
                      </span>
                    )}
                  </span>
                  <span className="workspace-session-count">
                    {sessions.filter((s) => s.workspaceId === workspace.id).length}
                  </span>
                </button>
              ))}
            </div>
            <footer>
              <span>{tasks.filter((task) => task.projectId === project.id).length} 个任务</span>
              {project.id === currentProject?.id && (
                <span className="current-badge">当前项目</span>
              )}
            </footer>
          </article>
        ))}
      </div>

      {cloud && currentCloud && currentCloud.source?.kind === "cloud" && (
        <section className="cloud-workspace-panel" aria-label="云端工作区状态">
          <header>
            <div>
              <span className="eyebrow">云端工作区</span>
              <h2>{currentCloud.name}</h2>
              <p>
                {PROVIDER_LABELS[currentCloud.source.provider]} · {currentCloud.source.owner}/
                {currentCloud.source.repo} · 分支 {currentCloud.source.branch}
              </p>
            </div>
            <span className="cloud-state-badge">本机 clone 镜像</span>
          </header>
          <div className="cloud-workspace-meta">
            <span>仓库地址：{currentCloud.source.url}</span>
            <span>最近拉取：{formatCloudTime(currentCloud.source.lastPulledAt)}</span>
          </div>
          <div className="cloud-branch-block">
            <label>
              切换本地分支
              <select
                aria-label="切换分支"
                value={selectedCloudBranch}
                onChange={(event) => setCloudBranchPick(event.target.value)}
                disabled={
                  cloudBranchBusy ||
                  branchOptions.length === 0 ||
                  !loadBranches
                }
              >
                {branchOptions.map((branch) => (
                  <option key={branch} value={branch}>
                    {branch}
                  </option>
                ))}
                {branchOptions.length === 0 && <option value="">（无本地分支）</option>}
              </select>
            </label>
            <button
              className="button subtle"
              onClick={() => void switchCloudBranch()}
              disabled={
                cloudBranchBusy ||
                !checkoutAction ||
                !selectedCloudBranch ||
                selectedCloudBranch === cloudStatus?.branch
              }
            >
              {cloudBranchBusy ? "切换中…" : "切换分支"}
            </button>
            {cloudBranchError && (
              <div className="cloud-workspace-error" role="alert">
                {cloudBranchError}
              </div>
            )}
          </div>
          {cloudStatus && (
            <div className="cloud-workspace-status">
              <div className="cloud-status-row">
                <span>
                  当前分支：{cloudStatus.branch || "（未知）"}
                  {cloudStatus.upstream ? " → " + cloudStatus.upstream : ""}
                </span>
                <span>{cloudStatus.clean ? "工作树干净" : "有本地改动"}</span>
                {(cloudStatus.ahead > 0 || cloudStatus.behind > 0) && (
                  <span className="cloud-diverged">
                    领先 {cloudStatus.ahead} · 落后 {cloudStatus.behind}
                  </span>
                )}
              </div>
              {cloudStatus.entries.length > 0 && (
                <ul className="cloud-workspace-entries">
                  {cloudStatus.entries.slice(0, 20).map((entry, index) => (
                    <li key={entry.path + ":" + index}>
                      <code>{entry.status.trim() || "?"}</code>
                      <span>{entry.path}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {cloudStatusError && (
            <div className="cloud-workspace-error" role="alert">
              {cloudStatusError}
            </div>
          )}
          {cloudPullMessage && (
            <div className="cloud-workspace-notice" role="status">
              {cloudPullMessage}
            </div>
          )}
          <div className="cloud-workspace-actions">
            <button
              className="button primary"
              onClick={() => void pullCloud()}
              disabled={cloudPullBusy || !pullAction}
            >
              {cloudPullBusy ? "拉取中…" : "拉取（fast-forward）"}
            </button>
            <button
              className="button subtle"
              onClick={() => void refreshCloudStatus()}
              disabled={cloudPullBusy || !loadStatus}
            >
              刷新状态
            </button>
          </div>
          <div className="cloud-workspace-diff-block">
            <div className="cloud-status-row">
              <span>未提交差异</span>
            </div>
            {cloudDiffError ? (
              <div className="cloud-workspace-error" role="alert">
                {cloudDiffError}
              </div>
            ) : cloudDiff === null ? (
              <p className="cloud-workspace-hint">差异状态未加载</p>
            ) : cloudDiff.trim() ? (
              <pre className="cloud-workspace-diff">{cloudDiff}</pre>
            ) : (
              <p className="cloud-workspace-hint">工作树无未提交差异</p>
            )}
          </div>
          <div className="cloud-push-block">
            <label>
              提交说明
              <input
                aria-label="提交说明"
                value={cloudCommitMessage}
                onChange={(event) => setCloudCommitMessage(event.target.value)}
                placeholder="填写 commit message（不会自动生成）"
                disabled={cloudPushBusy}
              />
            </label>
            <button
              className="button subtle"
              onClick={() => {
                setCloudPushError(null);
                setCloudPushNotice(null);
                setCloudConfirmOpen(true);
              }}
              disabled={cloudPushBusy || !cloudCommitMessage.trim() || !pushAction}
            >
              提交并推送…
            </button>
            {cloudConfirmOpen && (
              <div className="cloud-push-confirm" role="dialog" aria-label="确认提交并推送">
                <p>
                  将执行 <code>git add -A</code>、<code>git commit</code>（提交说明：
                  {cloudCommitMessage.trim()}）并 <code>git push</code> 到 origin。这是不可自动撤销的外向操作，请确认。
                </p>
                <div className="cloud-workspace-actions">
                  <button
                    className="button primary"
                    onClick={() => void pushCloud()}
                    disabled={cloudPushBusy || !cloudCommitMessage.trim()}
                  >
                    {cloudPushBusy ? "提交并推送中…" : "确认提交并推送"}
                  </button>
                  <button
                    className="button subtle"
                    onClick={() => setCloudConfirmOpen(false)}
                    disabled={cloudPushBusy}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
            {cloudPushError && (
              <div className="cloud-workspace-error" role="alert">
                {cloudPushError}
              </div>
            )}
            {cloudPushNotice && (
              <div className="cloud-workspace-notice" role="status">
                {cloudPushNotice}
              </div>
            )}
          </div>
          <p className="cloud-workspace-hint">
            拉取只做快进（--ff-only）；分叉或本地有改动时不会自动 merge。推送需二次确认，且不会自动生成 commit message。
          </p>
          <div className="cloud-danger-zone">
            <button
              className="button subtle cloud-danger-button"
              onClick={() => {
                setCloudDeleteError(null);
                setCloudDeleteOpen(true);
              }}
              disabled={cloudDeleteBusy || !deleteAction}
            >
              删除云端工作区…
            </button>
            {cloudDeleteOpen && (
              <div className="cloud-delete-confirm" role="dialog" aria-label="确认删除云端工作区">
                <p>
                  将删除本机 clone 目录与工作区记录（历史会话/任务记录保留），不可撤销。运行中或等待审批的会话会阻止删除。
                </p>
                <div className="cloud-workspace-actions">
                  <button
                    className="button primary"
                    onClick={() => void deleteCloudWorkspaceNow()}
                    disabled={cloudDeleteBusy}
                  >
                    {cloudDeleteBusy ? "删除中…" : "确认删除"}
                  </button>
                  <button
                    className="button subtle"
                    onClick={() => setCloudDeleteOpen(false)}
                    disabled={cloudDeleteBusy}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
            {cloudDeleteError && (
              <div className="cloud-workspace-error" role="alert">
                {cloudDeleteError}
              </div>
            )}
          </div>
        </section>
      )}

      <div className="view-grid">
        <section className="form-card">
          <header>
            <Icon name="plus" size={15} />
            <h3>新建项目</h3>
          </header>
          <label>
            项目名
            <input
              value={projectName}
              onChange={(event) => setProjectName(event.target.value)}
              placeholder="例如：Prism Desktop"
            />
          </label>
          <label>
            默认工作区路径（可选）
            <input
              value={projectRoot}
              onChange={(event) => setProjectRoot(event.target.value)}
              placeholder="留空则在工作区根下创建同名目录"
            />
          </label>
          <button className="button primary" onClick={() => void createProject()} disabled={busy}>
            创建项目
          </button>
        </section>

        <section className="form-card">
          <header>
            <Icon name="folder" size={15} />
            <h3>在当前项目新建工作区</h3>
          </header>
          <label>
            工作区名
            <input
              value={workspaceName}
              onChange={(event) => setWorkspaceName(event.target.value)}
              placeholder="例如：frontend"
            />
          </label>
          <label>
            根目录
            <input
              value={workspaceRoot}
              onChange={(event) => setWorkspaceRoot(event.target.value)}
              placeholder="F:/path/to/workspace"
            />
          </label>
          <label className="check-line">
            <input
              type="checkbox"
              checked={workspaceDefault}
              onChange={(event) => setWorkspaceDefault(event.target.checked)}
            />
            设为默认工作区
          </label>
          <button
            className="button primary"
            onClick={() => void createWorkspace()}
            disabled={busy || !currentProject}
          >
            创建工作区
          </button>
        </section>

        {cloud && (
          <section className="form-card cloud-clone-card">
            <header>
              <Icon name="globe" size={15} />
              <h3>从云端仓库克隆工作区</h3>
            </header>
            <label>
              代码托管
              <select
                value={cloudProvider}
                onChange={(event) => {
                  setCloudProvider(event.target.value as GitProviderId);
                  setCloudError(null);
                  setCloudNotice(null);
                }}
              >
                <option value="github">GitHub</option>
                <option value="gitlab">GitLab</option>
                <option value="gitee">Gitee</option>
              </select>
            </label>
            {!cloudProviderConnected ? (
              <p className="cloud-clone-hint">
                未连接 {providerLabel}。请先在对话输入区切到「云端仓库」连接代码托管账号，再回来选择仓库。
              </p>
            ) : (
              <>
                <p className="cloud-clone-hint">
                  已连接：{activeCloudProvider?.login ?? activeCloudProvider?.name ?? providerLabel}
                </p>
                <label>
                  仓库
                  <select
                    aria-label="云端仓库"
                    value={cloudRepoId}
                    onChange={(event) => selectCloudRepo(event.target.value)}
                    disabled={cloudLoadingRepos || cloudRepos.length === 0}
                  >
                    <option value="">
                      {cloudLoadingRepos
                        ? "加载仓库…"
                        : cloudRepos.length === 0
                          ? "没有可用仓库"
                          : "选择仓库"}
                    </option>
                    {cloudRepos.map((repo) => (
                      <option key={repo.id} value={repo.id}>
                        {repo.fullName}
                        {repo.private ? "（私有）" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  分支
                  <input
                    aria-label="分支"
                    value={cloudBranch}
                    onChange={(event) => setCloudBranch(event.target.value)}
                    placeholder="例如 main"
                    disabled={cloudBusy}
                  />
                </label>
                <button
                  className="button primary"
                  onClick={() => void cloneCloud()}
                  disabled={
                    cloudBusy ||
                    !currentProject ||
                    !cloudRepoId ||
                    !cloudBranch.trim()
                  }
                >
                  {cloudBusy ? "正在克隆…（可能较久）" : "克隆为云端工作区"}
                </button>
              </>
            )}
            {cloudError && (
              <div className="cloud-workspace-error" role="alert">
                {cloudError}
              </div>
            )}
            {cloudNotice && (
              <div className="cloud-workspace-notice" role="status">
                {cloudNotice}
              </div>
            )}
          </section>
        )}
      </div>
    </section>
  );
}
