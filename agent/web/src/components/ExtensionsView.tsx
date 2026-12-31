import { useCallback, useEffect, useState } from "react";
import {
  approveSkillDraft,
  createMcpServer,
  deleteMcpServer,
  deleteSkillDraft,
  getMcpServers,
  listSkillDrafts,
  proposeClusterSkillDrafts,
  proposeSkillDrafts,
  reconnectMcpServer,
  rejectSkillDraft,
  updateMcpServer,
} from "../lib/api.js";
import { errorMessage } from "../lib/errorMessage.js";
import type {
  McpServerInput,
  McpServerView,
  McpTransport,
  SkillDraft,
} from "../lib/types.js";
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

  const [mcpServers, setMcpServers] = useState<McpServerView[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpNotice, setMcpNotice] = useState<string | null>(null);
  const [mcpBusy, setMcpBusy] = useState<string | null>(null);
  const [mcpFormOpen, setMcpFormOpen] = useState(false);
  const [editingMcp, setEditingMcp] = useState<string | null>(null);
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<McpTransport>("stdio");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgsText, setMcpArgsText] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpToken, setMcpToken] = useState("");
  const [mcpTimeout, setMcpTimeout] = useState("");

  const mcpTools = tools.filter((tool) => tool.name.startsWith("mcp_"));
  const liveMcpTools = [
    ...mcpTools,
    ...mcpServers.flatMap((server) =>
      server.tools
        .filter((name) => !mcpTools.some((tool) => tool.name === name))
        .map((name) => ({
          name,
          description: "来自 MCP 服务器 " + server.name,
          requiresApproval: true,
        })),
    ),
  ];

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

  const loadMcpServers = useCallback(async () => {
    setMcpLoading(true);
    setMcpError(null);
    try {
      const result = await getMcpServers();
      setMcpServers(result.servers);
    } catch (cause) {
      setMcpError(errorMessage(cause));
    } finally {
      setMcpLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "mcp") void loadMcpServers();
  }, [tab, loadMcpServers]);

  const resetMcpForm = () => {
    setEditingMcp(null);
    setMcpName("");
    setMcpTransport("stdio");
    setMcpCommand("");
    setMcpArgsText("");
    setMcpUrl("");
    setMcpToken("");
    setMcpTimeout("");
    setMcpFormOpen(false);
  };

  const openMcpCreate = () => {
    resetMcpForm();
    setMcpError(null);
    setMcpNotice(null);
    setMcpFormOpen(true);
  };

  const openMcpEdit = (server: McpServerView) => {
    setEditingMcp(server.name);
    setMcpName(server.name);
    setMcpTransport(server.transport);
    setMcpCommand(server.command ?? "");
    setMcpArgsText((server.args ?? []).join("\n"));
    setMcpUrl(server.url ?? "");
    setMcpToken("");
    setMcpTimeout(server.timeoutMs ? String(server.timeoutMs) : "");
    setMcpError(null);
    setMcpNotice(null);
    setMcpFormOpen(true);
  };

  const submitMcpForm = async () => {
    setMcpBusy("__form__");
    setMcpError(null);
    setMcpNotice(null);
    try {
      let timeoutMs: number | null = null;
      if (mcpTimeout.trim()) {
        const parsed = Number(mcpTimeout);
        if (!Number.isFinite(parsed) || parsed < 100 || parsed > 120000) {
          setMcpError("超时必须是 100–120000 之间的毫秒数");
          return;
        }
        timeoutMs = Math.floor(parsed);
      }
      const args = mcpArgsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (editingMcp) {
        const patch: Partial<McpServerInput> =
          mcpTransport === "stdio"
            ? {
                transport: "stdio",
                command: mcpCommand.trim(),
                args,
                timeoutMs,
              }
            : {
                transport: "http",
                url: mcpUrl.trim(),
                timeoutMs,
                ...(mcpToken.trim() ? { token: mcpToken.trim() } : {}),
              };
        const result = await updateMcpServer(editingMcp, patch);
        setMcpNotice("已保存「" + result.server.name + "」");
      } else {
        const input: McpServerInput = {
          name: mcpName.trim(),
          transport: mcpTransport,
          timeoutMs,
          ...(mcpTransport === "stdio"
            ? { command: mcpCommand.trim(), args }
            : {
                url: mcpUrl.trim(),
                ...(mcpToken.trim() ? { token: mcpToken.trim() } : {}),
              }),
        };
        const result = await createMcpServer(input);
        setMcpNotice("已添加「" + result.server.name + "」");
      }
      resetMcpForm();
      await loadMcpServers();
    } catch (cause) {
      setMcpError(errorMessage(cause));
    } finally {
      setMcpBusy(null);
    }
  };

  const runMcpAction = async (
    name: string,
    action: () => Promise<string>,
  ) => {
    setMcpBusy(name);
    setMcpError(null);
    setMcpNotice(null);
    try {
      const notice = await action();
      setMcpNotice(notice);
      await loadMcpServers();
    } catch (cause) {
      setMcpError(errorMessage(cause));
    } finally {
      setMcpBusy(null);
    }
  };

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
              账号或数据源，通过标准协议把能力暴露给 Agent。这里添加/编辑的服务器会持久化
              保存并立即生效；通过内核环境变量 <code> AGENT_MCP_SERVERS </code> 配置的服务器
              只读展示。配置后的工具会以 <code>mcp_*</code> 出现在下方。
            </p>
            {mcpNotice && (
              <p className="extension-note" role="status">
                {mcpNotice}
              </p>
            )}
            {mcpError && (
              <p className="composer-error" role="alert">
                {mcpError}
              </p>
            )}
            <section className="extension-section">
              <header>
                <h2>MCP 服务器</h2>
                <span>{mcpServers.length}</span>
              </header>
              <div className="extension-actions">
                <button
                  type="button"
                  className="button"
                  onClick={openMcpCreate}
                >
                  添加服务器
                </button>
                <button
                  type="button"
                  className="button subtle"
                  disabled={mcpLoading}
                  onClick={() => void loadMcpServers()}
                >
                  {mcpLoading ? "正在刷新…" : "刷新"}
                </button>
              </div>
              {mcpFormOpen && (
                <form
                  className="mcp-form"
                  aria-label={editingMcp ? "编辑 MCP 服务器" : "添加 MCP 服务器"}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitMcpForm();
                  }}
                >
                  <div className="mcp-form-grid">
                    <label className="mcp-field">
                      <span>名称</span>
                      <input
                        value={mcpName}
                        onChange={(event) => setMcpName(event.target.value)}
                        placeholder="例如 filesystem"
                        disabled={editingMcp !== null}
                        required
                      />
                    </label>
                    <label className="mcp-field">
                      <span>传输</span>
                      <select
                        value={mcpTransport}
                        onChange={(event) =>
                          setMcpTransport(event.target.value as McpTransport)
                        }
                      >
                        <option value="stdio">stdio（本地命令）</option>
                        <option value="http">http（Streamable HTTP）</option>
                      </select>
                    </label>
                    {mcpTransport === "stdio" ? (
                      <>
                        <label className="mcp-field">
                          <span>命令</span>
                          <input
                            value={mcpCommand}
                            onChange={(event) => setMcpCommand(event.target.value)}
                            placeholder="npx 或 uvx"
                            required
                          />
                        </label>
                        <label className="mcp-field">
                          <span>参数（每行一个）</span>
                          <textarea
                            value={mcpArgsText}
                            onChange={(event) => setMcpArgsText(event.target.value)}
                            rows={3}
                            placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/workspace"}
                          />
                        </label>
                      </>
                    ) : (
                      <>
                        <label className="mcp-field">
                          <span>URL</span>
                          <input
                            value={mcpUrl}
                            onChange={(event) => setMcpUrl(event.target.value)}
                            placeholder="http://127.0.0.1:18788/mcp"
                            required
                          />
                        </label>
                        <label className="mcp-field">
                          <span>令牌（可选）</span>
                          <input
                            type="password"
                            value={mcpToken}
                            onChange={(event) => setMcpToken(event.target.value)}
                            placeholder={
                              editingMcp ? "留空保持原令牌" : "Bearer token"
                            }
                          />
                        </label>
                      </>
                    )}
                    <label className="mcp-field">
                      <span>超时（毫秒，可选）</span>
                      <input
                        value={mcpTimeout}
                        onChange={(event) => setMcpTimeout(event.target.value)}
                        placeholder="30000"
                        inputMode="numeric"
                      />
                    </label>
                  </div>
                  <div className="extension-actions">
                    <button
                      type="submit"
                      className="button"
                      disabled={mcpBusy !== null}
                    >
                      {mcpBusy === "__form__"
                        ? "正在保存…"
                        : editingMcp
                          ? "保存修改"
                          : "添加服务器"}
                    </button>
                    <button
                      type="button"
                      className="button subtle"
                      onClick={resetMcpForm}
                    >
                      取消
                    </button>
                  </div>
                </form>
              )}
              {mcpServers.length === 0 ? (
                <div className="extension-empty">
                  <Icon name="layers" size={18} />
                  <span>
                    还没有配置 MCP 服务器（点击「添加服务器」，或用 AGENT_MCP_SERVERS 环境变量配置）
                  </span>
                </div>
              ) : (
                <div className="extension-list">
                  {mcpServers.map((server) => (
                    <div
                      key={server.name}
                      className="extension-row mcp-server-row"
                    >
                      <div className="mcp-server-head">
                        <code>{server.name}</code>
                        <em>
                          {server.source === "env" ? "环境变量" : "已保存"}
                        </em>
                        <span className="mcp-server-status">
                          {!server.enabled
                            ? "已停用"
                            : server.connected
                              ? "已连接"
                              : "连接失败"}
                        </span>
                      </div>
                      <span className="mcp-server-detail">
                        {server.transport === "stdio"
                          ? [server.command, ...(server.args ?? [])]
                              .filter(Boolean)
                              .join(" ")
                          : server.url}
                      </span>
                      <span className="mcp-server-tools">
                        {!server.enabled
                          ? "启用后连接并发现工具"
                          : server.connected
                            ? server.tools.length > 0
                              ? server.tools.length +
                                " 个工具：" +
                                server.tools.join(" · ")
                              : "已连接（该服务器没有声明工具）"
                            : server.error ?? "未连接"}
                      </span>
                      <div className="extension-actions">
                        {server.source === "store" && (
                          <>
                            <button
                              type="button"
                              className="button subtle"
                              aria-label={"编辑服务器 " + server.name}
                              disabled={mcpBusy !== null}
                              onClick={() => openMcpEdit(server)}
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="button subtle"
                              aria-label={
                                (server.enabled ? "停用服务器 " : "启用服务器 ") +
                                server.name
                              }
                              disabled={mcpBusy !== null}
                              onClick={() =>
                                void runMcpAction(server.name, async () => {
                                  const result = await updateMcpServer(
                                    server.name,
                                    { enabled: !server.enabled },
                                  );
                                  return (
                                    (server.enabled ? "已停用「" : "已启用「") +
                                    result.server.name +
                                    "」"
                                  );
                                })
                              }
                            >
                              {server.enabled ? "停用" : "启用"}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="button subtle"
                          aria-label={"重新连接服务器 " + server.name}
                          disabled={
                            mcpBusy !== null ||
                            (server.source === "store" && !server.enabled)
                          }
                          onClick={() =>
                            void runMcpAction(server.name, async () => {
                              await reconnectMcpServer(server.name);
                              return "已重新连接「" + server.name + "」";
                            })
                          }
                        >
                          重新连接
                        </button>
                        {server.source === "store" && (
                          <button
                            type="button"
                            className="button subtle"
                            aria-label={"删除服务器 " + server.name}
                            disabled={mcpBusy !== null}
                            onClick={() =>
                              void runMcpAction(server.name, async () => {
                                await deleteMcpServer(server.name);
                                return "已删除「" + server.name + "」";
                              })
                            }
                          >
                            删除
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className="extension-section">
              <header>
                <h2>已连接 MCP 工具</h2>
                <span>{liveMcpTools.length}</span>
              </header>
              {liveMcpTools.length === 0 ? (
                <div className="extension-empty">
                  <Icon name="layers" size={18} />
                  <span>没有已连接的 MCP 工具（检查 AGENT_MCP_SERVERS 配置与服务器可达性）</span>
                </div>
              ) : (
                <div className="extension-list">
                  {liveMcpTools.map((tool) => (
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
