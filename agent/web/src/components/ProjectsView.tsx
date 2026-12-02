import { useState } from "react";
import type {
  ProjectWithWorkspaces,
  Session,
  Task,
  Workspace,
} from "../lib/types.js";
import { compactPath } from "../lib/format.js";
import { Icon } from "./Icon.js";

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
}: ProjectsViewProps) {
  const [projectName, setProjectName] = useState("");
  const [projectRoot, setProjectRoot] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceRoot, setWorkspaceRoot] = useState("");
  const [workspaceDefault, setWorkspaceDefault] = useState(false);
  const [busy, setBusy] = useState(false);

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

  return (
    <section className="content-view">
      <header className="view-head">
        <div>
          <span className="eyebrow">Projects</span>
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
                  onClick={() => {
                    onSelectProject(project.id);
                    onSelectWorkspace(workspace.id);
                  }}
                >
                  <Icon name="folder" size={14} />
                  <span className="workspace-copy">
                    <strong>
                      {workspace.name}
                      {workspace.isDefault && <em>默认</em>}
                    </strong>
                    <span title={workspace.root}>{compactPath(workspace.root, 42)}</span>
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
      </div>
    </section>
  );
}
