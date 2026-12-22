import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ExtensionsView } from "../src/components/ExtensionsView.js";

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
      screen.getByRole("heading", { level: 2, name: "已安装插件" }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /技能/ }));
    expect(screen.getByRole("tab", { name: /技能/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("未接入技能注册表")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "已安装技能" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("workspace_read")).toBeNull();

    await userEvent.click(screen.getByRole("tab", { name: /MCP/ }));
    expect(screen.getByText("未配置 MCP server（连接器）")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "MCP 服务器（连接器）" }),
    ).toBeInTheDocument();
  });
});
