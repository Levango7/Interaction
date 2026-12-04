import { Icon } from "./Icon.js";

interface ExtensionsViewProps {
  tools: Array<{ name: string; description: string; requiresApproval: boolean }>;
}

/**
 * 扩展面：把四个容易混淆的概念讲清楚，而不是并排四个空盒子。
 *
 *   内置工具 = 内核随包发布、模型可直接调用的能力，不可卸载；
 *   插件     = 用户安装的扩展包，可往内核注册额外工具/技能/命令；
 *   技能     = 可复用的提示词、步骤与工具组合（Skill）；
 *   MCP      = Model Context Protocol；一个 MCP 服务器就是一个「连接器」。
 */
export function ExtensionsView({ tools }: ExtensionsViewProps) {
  return (
    <section className="content-view">
      <header className="view-head">
        <div>
          <h1>插件 · 技能 · MCP</h1>
          <p>
            内置工具是内核自带能力；插件是可安装扩展；技能是可复用的提示词与流程；
            MCP 服务器就是连接器（连接外部系统与数据源）。未接入的项如实标注。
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
              <p>内核随包发布、模型可直接调用；不可卸载。</p>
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
              <Icon name="grid" size={17} />
            </span>
            <div>
              <h3>插件</h3>
              <p>
                用户安装的扩展包，可注册额外工具 / 技能 / 命令。与内置工具的区别：
                内置随内核发布且不可卸载，插件可安装、可停用。
              </p>
            </div>
          </header>
          <div className="extension-placeholder">
            <Icon name="grid" size={20} />
            <span>未接入插件注册表</span>
          </div>
        </section>

        <section className="extension-card">
          <header>
            <span className="extension-icon">
              <Icon name="sparkles" size={17} />
            </span>
            <div>
              <h3>技能（Skill）</h3>
              <p>可复用的提示词、步骤与工具组合，可由插件或用户导入。</p>
            </div>
          </header>
          <div className="extension-placeholder">
            <Icon name="sparkles" size={20} />
            <span>未接入技能注册表</span>
          </div>
        </section>

        <section className="extension-card">
          <header>
            <span className="extension-icon">
              <Icon name="layers" size={17} />
            </span>
            <div>
              <h3>MCP 服务器（连接器）</h3>
              <p>
                MCP（Model Context Protocol）服务器就是连接器：一个服务器对应一个
                外部系统 / 账号 / 数据源，通过标准协议把能力暴露给 Agent。
              </p>
            </div>
          </header>
          <div className="extension-placeholder">
            <Icon name="terminal" size={20} />
            <span>未配置 MCP server（连接器）</span>
          </div>
        </section>
      </div>
    </section>
  );
}
