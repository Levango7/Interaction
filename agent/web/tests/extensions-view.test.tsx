import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/lib/api.js";
import { ExtensionsView } from "../src/components/ExtensionsView.js";
import type { SkillDraft } from "../src/lib/types.js";

vi.mock("../src/lib/api.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/api.js")>();
  return {
    ...actual,
    listSkillDrafts: vi.fn(),
    proposeSkillDrafts: vi.fn(),
    proposeClusterSkillDrafts: vi.fn(),
    approveSkillDraft: vi.fn(),
    rejectSkillDraft: vi.fn(),
    deleteSkillDraft: vi.fn(),
  };
});

const tools = [
  {
    name: "workspace_read",
    description: "Read a UTF-8 text file inside the workspace.",
    requiresApproval: false,
  },
  {
    name: "workspace_write",
    description: "Create or overwrite a UTF-8 text file.",
    requiresApproval: true,
  },
];

const mcpTool = {
  name: "mcp_database_query",
  description: "Query the read-only database MCP server.",
  requiresApproval: true,
};

const pendingDraft: SkillDraft = {
  name: "retry-read",
  description: "读取失败时先重试一次再报错",
  prompt: "遇到读取超时先检查文件是否存在",
  tools: ["workspace_read"],
  triggers: ["timeout"],
  status: "pending",
  sourceFailures: [{ toolName: "workspace_read", errorCode: "ETIMEDOUT" }],
  createdAt: 1,
  updatedAt: 1,
};

const approvedDraft: SkillDraft = {
  ...pendingDraft,
  name: "safe-write",
  description: "写入前先读回目标",
  status: "approved",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listSkillDrafts).mockImplementation(async (status) => ({
    drafts: status === "pending" ? [pendingDraft] : [approvedDraft],
  }));
  vi.mocked(api.proposeSkillDrafts).mockResolvedValue({ drafts: [pendingDraft] });
  vi.mocked(api.proposeClusterSkillDrafts).mockResolvedValue({ drafts: [] });
  vi.mocked(api.approveSkillDraft).mockResolvedValue({
    skill: {
      name: pendingDraft.name,
      description: pendingDraft.description,
      prompt: pendingDraft.prompt,
      tools: pendingDraft.tools,
      triggers: pendingDraft.triggers,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: { ...pendingDraft, status: "approved" },
  });
  vi.mocked(api.rejectSkillDraft).mockResolvedValue({
    draft: { ...pendingDraft, status: "rejected" },
  });
  vi.mocked(api.deleteSkillDraft).mockResolvedValue({ deleted: true });
});

describe("扩展页", () => {
  it("三个选择按钮切换页面：插件 / 技能 / MCP", async () => {
    render(<ExtensionsView tools={tools} />);

    expect(screen.getByRole("tab", { name: /插件/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "内置工具" }),
    ).toBeInTheDocument();
    expect(screen.getByText("workspace_read")).toBeInTheDocument();
    expect(
      screen.getByText("插件注册表尚未接入（当前只展示内置工具与 MCP 工具）"),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /技能/ }));
    expect(screen.getByRole("tab", { name: /技能/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByText("retry-read")).toBeInTheDocument();
    expect(screen.getByText("safe-write")).toBeInTheDocument();
    expect(screen.queryByText("workspace_read")).toBeNull();

    await userEvent.click(screen.getByRole("tab", { name: /MCP/ }));
    expect(
      screen.getByText(
        "没有已连接的 MCP 工具（检查 AGENT_MCP_SERVERS 配置与服务器可达性）",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "已连接 MCP 工具" }),
    ).toBeInTheDocument();
  });

  it("技能页读取草稿、提议并批准/拒绝/删除", async () => {
    render(<ExtensionsView tools={tools} />);
    await userEvent.click(screen.getByRole("tab", { name: /技能/ }));

    expect(await screen.findByText("retry-read")).toBeInTheDocument();
    expect(
      screen.getByText(/失败模式：workspace_read × ETIMEDOUT/),
    ).toBeInTheDocument();
    expect(api.listSkillDrafts).toHaveBeenCalledWith("pending");
    expect(api.listSkillDrafts).toHaveBeenCalledWith("approved");

    await userEvent.click(
      screen.getByRole("button", { name: "从失败模式提议" }),
    );
    await waitFor(() =>
      expect(api.proposeSkillDrafts).toHaveBeenCalledTimes(1),
    );
    expect(await screen.findByText("新增 1 条待审草稿")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "批准" }));
    await waitFor(() =>
      expect(api.approveSkillDraft).toHaveBeenCalledWith("retry-read"),
    );
    expect(
      await screen.findByText("已批准「retry-read」，技能已生效"),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "拒绝" }));
    await waitFor(() =>
      expect(api.rejectSkillDraft).toHaveBeenCalledWith("retry-read"),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "删除草稿 retry-read" }),
    );
    await waitFor(() =>
      expect(api.deleteSkillDraft).toHaveBeenCalledWith("retry-read"),
    );
  });

  it("MCP 页从真实 mcp_* 工具派生已连接工具", async () => {
    render(<ExtensionsView tools={[...tools, mcpTool]} />);
    await userEvent.click(screen.getByRole("tab", { name: /MCP/ }));
    expect(screen.getByText("mcp_database_query")).toBeInTheDocument();
    expect(
      screen.getByText("Query the read-only database MCP server."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "没有已连接的 MCP 工具（检查 AGENT_MCP_SERVERS 配置与服务器可达性）",
      ),
    ).toBeNull();
  });
});
