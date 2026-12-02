import { Icon } from "./Icon.js";

export function RemoteView() {
  return (
    <section className="content-view">
      <header className="view-head">
        <div>
          <span className="eyebrow">Remote</span>
          <h1>远程连接</h1>
          <p>云端会话、远程内核与团队工作区还没有接入。</p>
        </div>
        <div className="view-stat">
          <strong>0</strong>
          <span>已连接</span>
        </div>
      </header>

      <div className="remote-card">
        <span className="remote-icon">
          <Icon name="globe" size={24} />
        </span>
        <div>
          <h2>尚未配置远程连接</h2>
          <p>
            当前内核是本机 loopback 模式。远程部署需要 TLS 反向代理、访问令牌与
            Host allowlist；云端会话和远程工作区不会在这里伪装成“已连接”。
          </p>
          <div className="remote-facts">
            <span><Icon name="shield" size={14} /> 本地优先</span>
            <span><Icon name="terminal" size={14} /> API-only 远程模式</span>
            <span><Icon name="clock" size={14} /> 云运行时未实现</span>
          </div>
        </div>
      </div>
    </section>
  );
}
