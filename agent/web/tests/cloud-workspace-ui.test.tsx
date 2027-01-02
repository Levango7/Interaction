import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  ProjectsView,
  type CloudWorkspaceActions,
} from "../src/components/ProjectsView.js";
import type {
  CloudWorkspaceStatus,
  ProjectWithWorkspaces,
  Workspace,
} from "../src/lib/types.js";

const localWorkspace: Workspace = {
  id: "w-local",
  projectId: "p-a",
  name: "本地工作区",
  root: "F:/local",
  isDefault: true,
  createdAt: 0,
  updatedAt: 0,
};

const cloudWorkspace: Workspace = {
  id: "w-cloud",
  projectId: "p-a",
  name: "acme/demo",
  root: "F:/ws/cloud/github/acme/demo",
  isDefault: false,
  source: {
    kind: "cloud",
    provider: "github",
    owner: "acme",
    repo: "demo",
    branch: "main",
    url: "https://github.com/acme/demo.git",
    clonedAt: 1000,
    lastPulledAt: null,
  },
  createdAt: 1,
  updatedAt: 1,
};

function projectsWith(workspaces: Workspace[]): ProjectWithWorkspaces[] {
  return [
    {
      id: "p-a",
      name: "项目 A",
      createdAt: 0,
      updatedAt: 0,
      workspaces,
    },
  ];
}

const cleanStatus: CloudWorkspaceStatus = {
  branch: "main",
  upstream: "origin/main",
  ahead: 0,
  behind: 0,
  clean: true,
  entries: [],
  raw: "## main...origin/main\n",
};

function makeActions(
  overrides: Partial<CloudWorkspaceActions> = {},
): CloudWorkspaceActions {
  return {
    listGitProviders: vi.fn(async () => [
      { provider: "github" as const, label: "GitHub", connected: true, login: "octo" },
    ]),
    listGitRepos: vi.fn(async () => [
      {
        id: "r1",
        name: "demo",
        fullName: "acme/demo",
        private: false,
        url: "https://github.com/acme/demo",
        defaultBranch: "main",
        updatedAt: "",
      },
    ]),
    cloneCloudWorkspace: vi.fn(async () => ({ ...cloudWorkspace, id: "w-new" })),
    loadCloudStatus: vi.fn(async () => cleanStatus),
    pullCloudWorkspace: vi.fn(async () => ({
      ok: true as const,
      workspace: {
        ...cloudWorkspace,
        source: {
          ...(cloudWorkspace.source as Extract<NonNullable<Workspace["source"]>, { kind: "cloud" }>),
          lastPulledAt: 2000,
        },
      },
      status: cleanStatus,
    })),
    loadCloudDiff: vi.fn(async () => " a.txt | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)\n"),
    pushCloudWorkspace: vi.fn(async () => ({
      ok: true as const,
      workspace: cloudWorkspace,
      status: cleanStatus,
      committed: true,
    })),
    loadCloudBranches: vi.fn(async () => ({
      local: ["main", "feature"],
      remote: ["origin/main"],
    })),
    checkoutCloudWorkspace: vi.fn(async () => ({
      ok: true as const,
      workspace: cloudWorkspace,
      status: { ...cleanStatus, branch: "feature", upstream: "origin/feature" },
    })),
    deleteCloudWorkspace: vi.fn(async () => ({ ok: true as const })),
    ...overrides,
  };
}

function renderProjects(
  cloud: CloudWorkspaceActions,
  workspaces: Workspace[] = [localWorkspace],
  currentWorkspace: Workspace = workspaces[0] ?? localWorkspace,
) {
  const projects = projectsWith(workspaces);
  return render(
    <ProjectsView
      projects={projects}
      currentProject={projects[0] ?? null}
      currentWorkspace={currentWorkspace}
      sessions={[]}
      tasks={[]}
      onSelectProject={vi.fn()}
      onSelectWorkspace={vi.fn()}
      onCreateProject={async () => null}
      onCreateWorkspace={async () => null}
      cloud={cloud}
    />,
  );
}

describe("ProjectsView 云端工作区", () => {
  it("已连接 provider 时加载仓库；选择仓库自动带默认分支；克隆调用并显示结果", async () => {
    const cloud = makeActions();
    const user = userEvent.setup();
    renderProjects(cloud);

    expect(await screen.findByText(/已连接：octo/)).toBeInTheDocument();
    const repoSelect = screen.getByLabelText("云端仓库");
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "acme/demo" })).toBeInTheDocument();
    });
    await user.selectOptions(repoSelect, "r1");
    const branchInput = screen.getByLabelText("分支");
    expect((branchInput as HTMLInputElement).value).toBe("main");
    await user.click(screen.getByRole("button", { name: "克隆为云端工作区" }));

    await waitFor(() => {
      expect(cloud.cloneCloudWorkspace).toHaveBeenCalledWith({
        provider: "github",
        owner: "acme",
        repo: "demo",
        branch: "main",
      });
    });
    expect(await screen.findByText(/已克隆为云端工作区：acme\/demo/)).toBeInTheDocument();
  });

  it("provider 未连接时给出提示且不显示克隆按钮；克隆失败显示错误", async () => {
    const disconnected = makeActions({
      listGitProviders: vi.fn(async () => [
        { provider: "github" as const, label: "GitHub", connected: false },
      ]),
    });
    const first = renderProjects(disconnected);
    expect(await screen.findByText(/未连接 GitHub/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "克隆为云端工作区" })).toBeNull();
    first.unmount();

    const failing = makeActions({
      cloneCloudWorkspace: vi.fn(async () => {
        throw new Error("克隆失败：执行器不可达");
      }),
    });
    const user = userEvent.setup();
    renderProjects(failing);
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "acme/demo" })).toBeInTheDocument();
    });
    await user.selectOptions(screen.getByLabelText("云端仓库"), "r1");
    await user.click(screen.getByRole("button", { name: "克隆为云端工作区" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("克隆失败：执行器不可达");
  });

  it("云端工作区显示来源/状态/徽标；拉取成功显示提示并更新状态", async () => {
    const cloud = makeActions();
    const user = userEvent.setup();
    renderProjects(cloud, [localWorkspace, cloudWorkspace], cloudWorkspace);

    expect(screen.getByText(/云端 · GitHub · main/)).toBeInTheDocument();
    expect(await screen.findByText(/当前分支：main → origin\/main/)).toBeInTheDocument();
    expect(screen.getByText("本机 clone 镜像")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "拉取（fast-forward）" }));
    await waitFor(() => {
      expect(cloud.pullCloudWorkspace).toHaveBeenCalledWith("w-cloud");
    });
    expect(await screen.findByText(/已拉取到最新/)).toBeInTheDocument();
  });

  it("拉取分叉 409 显示冲突提示与 ahead/behind、文件列表，不冒充成功", async () => {
    const diverged: CloudWorkspaceStatus = {
      branch: "main",
      upstream: "origin/main",
      ahead: 1,
      behind: 2,
      clean: false,
      entries: [{ status: " M", path: "src/a.txt" }],
      raw: "## main...origin/main [ahead 1, behind 2]\n M src/a.txt\n",
    };
    const cloud = makeActions({
      loadCloudStatus: vi.fn(async () => cleanStatus),
      pullCloudWorkspace: vi.fn(async () => ({
        ok: false as const,
        code: "git_pull_not_fast_forward",
        message: "pull cannot fast-forward; resolve divergence manually",
        status: diverged,
      })),
    });
    const user = userEvent.setup();
    renderProjects(cloud, [cloudWorkspace], cloudWorkspace);

    await screen.findByText(/当前分支：main → origin\/main/);
    await user.click(screen.getByRole("button", { name: "拉取（fast-forward）" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/已分叉/);
    expect(screen.getByText(/领先 1 · 落后 2/)).toBeInTheDocument();
    expect(screen.getByText("src/a.txt")).toBeInTheDocument();
    expect(screen.queryByText(/已拉取到最新/)).toBeNull();
  });

  it("云端工作区显示未提交差异；提交并推送必须二次确认，确认后才调用并显示结果", async () => {
    const cloud = makeActions();
    const user = userEvent.setup();
    renderProjects(cloud, [cloudWorkspace], cloudWorkspace);

    expect(await screen.findByText(/a\.txt \| 2/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("提交说明"), "update docs");
    await user.click(screen.getByRole("button", { name: "提交并推送…" }));
    expect(screen.getByRole("dialog", { name: "确认提交并推送" })).toBeInTheDocument();
    expect(cloud.pushCloudWorkspace).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "确认提交并推送" }));
    await waitFor(() => {
      expect(cloud.pushCloudWorkspace).toHaveBeenCalledWith("w-cloud", "update docs");
    });
    expect(await screen.findByText("已提交并推送")).toBeInTheDocument();
    expect((screen.getByLabelText("提交说明") as HTMLInputElement).value).toBe("");
  });

  it("推送被远端拒绝时显示冲突提示与领先/落后状态，不冒充成功", async () => {
    const diverged: CloudWorkspaceStatus = {
      branch: "main",
      upstream: "origin/main",
      ahead: 1,
      behind: 2,
      clean: true,
      entries: [],
      raw: "## main...origin/main [ahead 1, behind 2]\n",
    };
    const cloud = makeActions({
      pushCloudWorkspace: vi.fn(async () => ({
        ok: false as const,
        code: "git_push_rejected",
        message: "rejected",
        status: diverged,
      })),
    });
    const user = userEvent.setup();
    renderProjects(cloud, [cloudWorkspace], cloudWorkspace);

    await screen.findByText(/当前分支：main → origin\/main/);
    await user.type(screen.getByLabelText("提交说明"), "attempt");
    await user.click(screen.getByRole("button", { name: "提交并推送…" }));
    await user.click(screen.getByRole("button", { name: "确认提交并推送" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/推送被拒绝/);
    expect(screen.getByText(/领先 1 · 落后 2/)).toBeInTheDocument();
    expect(screen.queryByText("已提交并推送")).toBeNull();
  });

  it("云端工作区分支切换：展示本地分支，切换调用并更新提示；脏树显示错误", async () => {
    const cloud = makeActions();
    const user = userEvent.setup();
    renderProjects(cloud, [cloudWorkspace], cloudWorkspace);

    await screen.findByText(/当前分支：main → origin\/main/);
    const select = screen.getByLabelText("切换分支");
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "feature" })).toBeInTheDocument();
    });
    await user.selectOptions(select, "feature");
    await user.click(screen.getByRole("button", { name: "切换分支" }));
    await waitFor(() => {
      expect(cloud.checkoutCloudWorkspace).toHaveBeenCalledWith("w-cloud", "feature");
    });
    expect(await screen.findByText(/已切换到分支 feature/)).toBeInTheDocument();
  });

  it("分支切换遇到脏工作树时显示错误，不冒充成功", async () => {
    const cloud = makeActions({
      checkoutCloudWorkspace: vi.fn(async () => ({
        ok: false as const,
        code: "git_checkout_dirty",
        message: "working tree has uncommitted changes",
        status: cleanStatus,
      })),
    });
    const user = userEvent.setup();
    renderProjects(cloud, [cloudWorkspace], cloudWorkspace);
    await screen.findByText(/当前分支：main → origin\/main/);
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "feature" })).toBeInTheDocument();
    });
    await user.selectOptions(screen.getByLabelText("切换分支"), "feature");
    await user.click(screen.getByRole("button", { name: "切换分支" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/未提交改动/);
    expect(screen.queryByText(/已切换到分支/)).toBeNull();
  });

  it("删除云端工作区必须二次确认，确认后才调用；活跃会话错误如实显示", async () => {
    const cloud = makeActions();
    const user = userEvent.setup();
    const first = renderProjects(cloud, [cloudWorkspace], cloudWorkspace);
    await screen.findByText(/当前分支：main → origin\/main/);
    await user.click(screen.getByRole("button", { name: "删除云端工作区…" }));
    expect(
      screen.getByRole("dialog", { name: "确认删除云端工作区" }),
    ).toBeInTheDocument();
    expect(cloud.deleteCloudWorkspace).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => {
      expect(cloud.deleteCloudWorkspace).toHaveBeenCalledWith("w-cloud");
    });
    first.unmount();

    const busy = makeActions({
      deleteCloudWorkspace: vi.fn(async () => ({
        ok: false as const,
        code: "workspace_busy",
        message: "workspace has a running or waiting session",
      })),
    });
    renderProjects(busy, [cloudWorkspace], cloudWorkspace);
    await screen.findByText(/当前分支：main → origin\/main/);
    await user.click(screen.getByRole("button", { name: "删除云端工作区…" }));
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/运行中/);
  });
});
