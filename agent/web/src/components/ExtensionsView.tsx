import { useState } from "react";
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

export function ExtensionsView({ tools }: ExtensionsViewProps) {
  const [tab, setTab] = useState<ExtensionTab>("plugins");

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
                <h3>内置工具</h3>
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
                <h3>已安装插件</h3>
                <span>0</span>
              </header>
              <div className="extension-empty">
                <Icon name="grid" size={18} />
                <span>未接入插件注册表</span>
              </div>
            </section>
          </>
        )}

        {tab === "skills" && (
          <>
            <p className="extension-intro">
              技能（Skill）是可复用的提示词、步骤与工具组合，可由插件或用户导入；
              它不新增内核能力，只把已有能力组织成可重复使用的流程。
            </p>
            <section className="extension-section">
              <header>
                <h3>已安装技能</h3>
                <span>0</span>
              </header>
              <div className="extension-empty">
                <Icon name="sparkles" size={18} />
                <span>未接入技能注册表</span>
              </div>
            </section>
          </>
        )}

        {tab === "mcp" && (
          <>
            <p className="extension-intro">
              MCP（Model Context Protocol）服务器就是连接器：一个服务器对应一个外部系统、
              账号或数据源，通过标准协议把能力暴露给 Agent。
            </p>
            <section className="extension-section">
              <header>
                <h3>MCP 服务器（连接器）</h3>
                <span>0</span>
              </header>
              <div className="extension-empty">
                <Icon name="layers" size={18} />
                <span>未配置 MCP server（连接器）</span>
              </div>
            </section>
          </>
        )}
      </div>
    </section>
  );
}
