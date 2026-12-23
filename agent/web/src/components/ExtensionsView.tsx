import { useCallback, useEffect, useState } from "react";
import {
  approveSkillDraft,
  deleteSkillDraft,
  listSkillDrafts,
  proposeClusterSkillDrafts,
  proposeSkillDrafts,
  rejectSkillDraft,
} from "../lib/api.js";
import { errorMessage } from "../lib/errorMessage.js";
import type { SkillDraft } from "../lib/types.js";
import { Icon } from "./Icon.js";

interface ExtensionsViewProps {
  tools: Array<{ name: string; description: string; requiresApproval: boolean }>;
}

type ExtensionTab = "plugins" | "skills" | "mcp";

const tabs: Array<{
  id: ExtensionTab;
  label: string;
  icon: "grid" | "sparkles" | "layers";
}> = [
  { id: "plugins", label: "插件", icon: "grid" },
  { id: "skills", label: "技能", icon: "sparkles" },
  { id: "mcp", label: "MCP 服务器", icon: "layers" },
];

function draftSourceLabel(draft: SkillDraft): string {
  if (draft.sourceFailures.length === 0) return "来源：手工提议";
  const parts = draft.sourceFailures
    .slice(0, 4)
    .map((item) => item.toolName + " × " + item.errorCode);
  const more =
    draft.sourceFailures.length > 4
      ? " 等 " + String(draft.sourceFailures.length) + " 项"
      : "";
  return "失败模式：" + parts.join(" · ") + more;
}

export function ExtensionsView({ tools }: ExtensionsViewProps) {
  const [tab, setTab] = useState<ExtensionTab>("plugins");
  const [pendingDrafts, setPendingDrafts] = useState<SkillDraft[]>([]);
  const [approvedDrafts, setApprovedDrafts] = useState<SkillDraft[]>([]);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [draftBusy, setDraftBusy] = useState<string | null>(null);

  const mcpTools = tools.filter((tool) => tool.name.startsWith("mcp_"));

  const loadDrafts = useCallback(async () => {
    setDraftsLoading(true);
    setDraftError(null);
    try {
      const [pending, approved] = await Promise.all([
        listSkillDrafts("pending"),
        listSkillDrafts("approved"),
      ]);
      setPendingDrafts(pending.drafts);
      setApprovedDrafts(approved.drafts);
    } catch (cause) {
      setDraftError(errorMessage(cause));
    } finally {
      setDraftsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "skills") void loadDrafts();
  }, [tab, loadDrafts]);

  const propose = async (kind: "tool" | "cluster") => {
    setDraftBusy(kind);
    setDraftError(null);
    setDraftNotice(null);
    try {
      const result =
        kind === "tool"
          ? await proposeSkillDrafts()
          : await proposeClusterSkillDrafts();
      setDraftNotice(
        result.drafts.length > 0
          ? "新增 " + String(result.drafts.length) + " 条待审草稿"
          : "没有新的失败模式可生成草稿",
      );
      await loadDrafts();
    } catch (cause) {
      setDraftError(errorMessage(cause));
    } finally {
      setDraftBusy(null);
    }
  };

  const decideDraft = async (
    name: string,
    action: "approve" | "reject" | "delete",
  ) => {
    setDraftBusy(name);
    setDraftError(null);
    setDraftNotice(null);
    try {
      if (action === "approve") {
        await approveSkillDraft(name);
        setDraftNotice("已批准「" + name + "」，技能已生效");
      } else if (action === "reject") {
        await rejectSkillDraft(name);
        setDraftNotice("已拒绝「" + name + "」");
      } else {
        await deleteSkillDraft(name);
        setDraftNotice("已删除「" + name + "」");
      }
      await loadDrafts();
    } catch (cause) {
      setDraftError(errorMessage(cause));
    } finally {
      setDraftBusy(null);
    }
  };

  return (
    <section className="content-view">
      <header className="view-head">
        <div>
          <h1>插件 · 技能 · MCP</h1>
          <p>
            三种不同层级的扩展方式：插件是可安装的扩展包，技能是可复用的提示词与流程，
            MCP 服务器就是连接器。点击下面的按钮切换页面。
          </p>
        </div>
      </header>

      <div className="extension-tabs" role="tablist" aria-label="扩展类型">
        {tabs.map((item) => (
          <button
            key={item.id}
            role="tab"
            type="button"
            aria-selected={tab === item.id}
            className={tab === item.id ? "is-active" : ""}
            onClick={() => setTab(item.id)}
          >
            <Icon name={item.icon} size={14} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      <div className="extension-panel">
        {tab === "plugins" && (
          <>
            <p className="extension-intro">
              插件由用户安装，可向内核注册额外的工具、技能或命令；装错了可以停用或卸载，
              与随包发布的内置工具不同。
            </p>

            <section className="extension-section">
              <header>
                <h2>内置工具</h2>
                <span>{tools.length}</span>
              </header>
              <p className="extension-note">
                内核随包发布、模型可直接调用，不可卸载。
              </p>
              <div className="extension-list">
                {tools.map((tool) => (
                  <div key={tool.name} className="extension-row">
                    <code>{tool.name}</code>
                    <span>{tool.description}</span>
                    {tool.requiresApproval && <em>需审批</em>}
                  </div>
                ))}
                {tools.length === 0 && (
                  <p className="muted">尚未加载工具列表。</p>
                )}
              </div>
            </section>

            <section className="extension-section">
              <header>
                <h2>已安装插件</h2>
              </header>
              <div className="extension-empty">
                <Icon name="grid" size={18} />
                <span>插件注册表尚未接入（当前只展示内置工具与 MCP 工具）</span>
              </div>
            </section>
          </>
        )}

        {tab === "skills" && (
          <>
            <p className="extension-intro">
              技能（Skill）是可复用的提示词、步骤与工具组合。草稿由失败模式提议，
              <strong>必须人工批准后才会生效</strong>（写入技能表并进入系统提示）。
            </p>

            <div className="extension-actions">
              <button
                type="button"
                className="button"
                disabled={draftBusy !== null}
                onClick={() => void propose("tool")}
              >
                {draftBusy === "tool" ? "生成中…" : "从失败模式提议"}
              </button>
              <button
                type="button"
                className="button subtle"
                disabled={draftBusy !== null}
                onClick={() => void propose("cluster")}
              >
                {draftBusy === "cluster" ? "生成中…" : "从语义聚类提议"}
              </button>
              <button
                type="button"
                className="button subtle"
                disabled={draftsLoading}
                onClick={() => void loadDrafts()}
              >
                刷新
              </button>
            </div>
            {draftNotice && (
              <p className="extension-note" role="status">
                {draftNotice}
              </p>
            )}
            {draftError && (
              <p className="composer-error" role="alert">
                {draftError}
              </p>
            )}

            <section className="extension-section">
              <header>
                <h2>待审技能草稿</h2>
                <span>{pendingDrafts.length}</span>
              </header>
              {draftsLoading && pendingDrafts.length === 0 ? (
                <p className="muted">正在读取技能草稿…</p>
              ) : pendingDrafts.length === 0 ? (
                <div className="extension-empty">
                  <Icon name="sparkles" size={18} />
                  <span>当前没有待审技能草稿（可从失败模式或语义聚类提议）</span>
                </div>
              ) : (
                <div className="extension-list">
                  {pendingDrafts.map((draft) => (
                    <div
                      className="extension-row skill-draft-row"
                      key={draft.name}
                    >
                      <div className="skill-draft-copy">
                        <strong>{draft.name}</strong>
                        <span>{draft.description}</span>
                        <em>{draftSourceLabel(draft)}</em>
                        {draft.tools.length > 0 && (
                          <span>建议工具：{draft.tools.join(", ")}</span>
                        )}
                      </div>
                      <div className="skill-draft-actions">
                        <button
                          type="button"
                          className="button"
                          disabled={draftBusy !== null}
                          onClick={() => void decideDraft(draft.name, "approve")}
                        >
                          批准
                        </button>
                        <button
                          type="button"
                          className="button subtle"
                          disabled={draftBusy !== null}
                          onClick={() => void decideDraft(draft.name, "reject")}
                        >
                          拒绝
                        </button>
                        <button
                          type="button"
                          className="button subtle"
                          disabled={draftBusy !== null}
                          aria-label={"删除草稿 " + draft.name}
                          onClick={() => void decideDraft(draft.name, "delete")}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="extension-section">
              <header>
                <h2>已启用技能</h2>
                <span>{approvedDrafts.length}</span>
              </header>
              {approvedDrafts.length === 0 ? (
                <div className="extension-empty">
                  <Icon name="sparkles" size={18} />
                  <span>还没有已批准生效的技能</span>
                </div>
              ) : (
                <div className="extension-list">
                  {approvedDrafts.map((draft) => (
                    <div key={draft.name} className="extension-row">
                      <code>{draft.name}</code>
                      <span>{draft.description}</span>
                      <em>已生效</em>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {tab === "mcp" && (
          <>
            <p className="extension-intro">
              MCP（Model Context Protocol）服务器就是连接器：一个服务器对应一个外部系统、
              账号或数据源，通过标准协议把能力暴露给 Agent。当前通过内核环境变量
              <code> AGENT_MCP_SERVERS </code>配置，配置后的工具会以 <code>mcp_*</code> 出现在这里。
            </p>
            <section className="extension-section">
              <header>
                <h2>已连接 MCP 工具</h2>
                <span>{mcpTools.length}</span>
              </header>
              {mcpTools.length === 0 ? (
                <div className="extension-empty">
                  <Icon name="layers" size={18} />
                  <span>没有已连接的 MCP 工具（检查 AGENT_MCP_SERVERS 配置与服务器可达性）</span>
                </div>
              ) : (
                <div className="extension-list">
                  {mcpTools.map((tool) => (
                    <div key={tool.name} className="extension-row">
                      <code>{tool.name}</code>
                      <span>{tool.description}</span>
                      {tool.requiresApproval && <em>需审批</em>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </section>
  );
}
