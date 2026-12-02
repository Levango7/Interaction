import { Icon } from "./Icon.js";

interface ExtensionsViewProps {
  tools: Array<{ name: string; description: string; requiresApproval: boolean }>;
}

export function ExtensionsView({ tools }: ExtensionsViewProps) {
  return (
    <section className="content-view">
      <header className="view-head">
        <div>
          <span className="eyebrow">Extensions</span>
          <h1>插件 · 技能 · 连接器</h1>
          <p>
            内核目前只注册了内置工具；插件、技能包、MCP 与外部连接器尚未接入，
            不在这里伪造开关。
          </p>
        </div>
        <div className="view-stat">
          <strong>{tools.length}</strong>
          <span>内置工具</span>
        </div>
      </header>

      <div className="extension-grid">
        <section className="extension-card">
          <header>
            <span className="extension-icon">
              <Icon name="terminal" size={17} />
            </span>
            <div>
              <h3>内置工具</h3>
              <p>当前内核真实注册、可被模型调用的工具。</p>
            </div>
          </header>
          <div className="extension-list">
            {tools.map((tool) => (
              <div key={tool.name} className="extension-row">
                <code>{tool.name}</code>
                <span>{tool.description}</span>
                {tool.requiresApproval && <em>需审批</em>}
              </div>
            ))}
            {tools.length === 0 && <p className="muted">尚未加载工具列表。</p>}
          </div>
        </section>

        <section className="extension-card">
          <header>
            <span className="extension-icon">
              <Icon name="sparkles" size={17} />
            </span>
            <div>
              <h3>技能包</h3>
              <p>可复用的提示词与工具组合。</p>
            </div>
          </header>
          <div className="extension-placeholder">
            <Icon name="sparkles" size={20} />
            <span>未接入技能包注册表</span>
          </div>
        </section>

        <section className="extension-card">
          <header>
            <span className="extension-icon">
              <Icon name="layers" size={17} />
            </span>
            <div>
              <h3>MCP</h3>
              <p>Model Context Protocol 服务连接。</p>
            </div>
          </header>
          <div className="extension-placeholder">
            <Icon name="terminal" size={20} />
            <span>未配置 MCP server</span>
          </div>
        </section>

        <section className="extension-card">
          <header>
            <span className="extension-icon">
              <Icon name="globe" size={17} />
            </span>
            <div>
              <h3>连接器</h3>
              <p>外部系统、账号与数据源。</p>
            </div>
          </header>
          <div className="extension-placeholder">
            <Icon name="globe" size={20} />
            <span>未接入第三方连接器</span>
          </div>
        </section>
      </div>
    </section>
  );
}
