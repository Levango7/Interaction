import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * 渲染崩溃安全网：子树 render 抛错时给出可读中文界面，而不是整页白屏。
 *
 * React 只能在 class 组件里接住渲染期错误（getDerivedStateFromError），
 * 事件回调 / 异步里的错误不在此射程内——那类由请求错误映射与 useAgent 兜底。
 * fallback 用内联样式 + 现有 CSS 变量，避免再引入需要维护的样式类。
 */
const shellStyle: CSSProperties = {
  minHeight: "100%",
  display: "grid",
  placeItems: "center",
  padding: "48px 24px",
};

const cardStyle: CSSProperties = {
  maxWidth: 520,
  width: "100%",
  padding: "28px 28px 24px",
  background: "var(--panel-solid)",
  border: "1px solid var(--line-strong)",
  borderRadius: "var(--radius)",
  boxShadow: "var(--shadow)",
  color: "var(--text)",
};

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    /* 不静默吞错：把组件栈留给控制台，便于排查是哪个子树炸了。 */
    console.error("界面渲染出错：", error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div style={shellStyle} role="alert">
        <div style={cardStyle}>
          <div
            style={{
              fontSize: 12,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "var(--muted-2)",
            }}
          >
            界面错误
          </div>
          <h1 style={{ margin: "8px 0 10px", fontSize: 20, fontWeight: 600 }}>
            页面渲染出错了
          </h1>
          <p style={{ margin: "0 0 14px", color: "var(--muted)" }}>
            界面遇到意外错误，已拦截以避免整页白屏。可以重新加载页面再试。
          </p>
          <pre
            style={{
              margin: "0 0 18px",
              padding: "10px 12px",
              maxHeight: 140,
              overflow: "auto",
              background: "rgba(0, 0, 0, 0.22)",
              border: "1px solid var(--line)",
              borderRadius: "var(--radius-sm)",
              fontFamily: "var(--mono)",
              fontSize: 12,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {error.message || String(error)}
          </pre>
          <button
            type="button"
            className="button primary"
            onClick={() => window.location.reload()}
          >
            重新加载
          </button>
        </div>
      </div>
    );
  }
}
