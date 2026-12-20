import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectsView } from "../src/components/ProjectsView.js";
import type { ProjectWithWorkspaces } from "../src/lib/types.js";

const projects: ProjectWithWorkspaces[] = [
  {
    id: "p-a",
    name: "项目 A",
    createdAt: 0,
    updatedAt: 0,
    workspaces: [
      {
        id: "w-a",
        projectId: "p-a",
        name: "A 工作区",
        root: "F:/a",
        isDefault: true,
        createdAt: 0,
        updatedAt: 0,
      },
    ],
  },
  {
    id: "p-b",
    name: "项目 B",
    createdAt: 0,
    updatedAt: 0,
    workspaces: [
      {
        id: "w-b",
        projectId: "p-b",
        name: "B 工作区",
        root: "F:/b",
        isDefault: true,
        createdAt: 0,
        updatedAt: 0,
      },
    ],
  },
];

describe("ProjectsView 工作区选择", () => {
  it("点非当前项目的工作区只发 onSelectWorkspace，不再先调会异步覆盖它的 onSelectProject", async () => {
    const onSelectProject = vi.fn();
    const onSelectWorkspace = vi.fn();
    const user = userEvent.setup();
    render(
      <ProjectsView
        projects={projects}
        currentProject={projects[0]!}
        currentWorkspace={projects[0]!.workspaces[0]!}
        sessions={[]}
        tasks={[]}
        onSelectProject={onSelectProject}
        onSelectWorkspace={onSelectWorkspace}
        onCreateProject={async () => null}
        onCreateWorkspace={async () => null}
      />,
    );

    await user.click(screen.getByRole("button", { name: /B 工作区/ }));
    expect(onSelectWorkspace).toHaveBeenCalledTimes(1);
    expect(onSelectWorkspace).toHaveBeenCalledWith("w-b");
    expect(onSelectProject).not.toHaveBeenCalled();
  });
});
