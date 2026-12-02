import { useState } from "react";
import type {
  Approval,
  Health,
  Session,
} from "../lib/types.js";
import { compactPath, statusLabel } from "../lib/format.js";
import { BrandMark } from "./BrandMark.js";
import { Icon } from "./Icon.js";

export type UtilityPanelKind = "user" | "notifications" | "settings";

interface UtilityPanelProps {
  kind: UtilityPanelKind | null;
  health: Health | null;
  session: Session | null;
  approvals: Approval[];
  connection: "connecting" | "live" | "offline";
  onClose: () => void;
  onOpen: (kind: UtilityPanelKind) => void;
  onOpenInspector: () => void;
  onRefreshSession: () => void;
}

export function UtilityPanel({
  kind,
  health,
  session,
  approvals,
  connection,
  onClose,
  onOpen,
  onOpenInspector,
  onRefreshSession,
}: UtilityPanelProps) {
  const [copied, setCopied] = useState(false);
  if (!kind) return null;

  const pending = approvals.filter((approval) => approval.status === "pending");
  const notices = [
    ...(health?.model.demo
      ? [
          {
            title: "当前使用演示内核",
            body: "配置 AGENT_MODEL_API_KEY 后重启即可接入真实模型。",
            tone: "muted" as const,
          },
        ]
      : []),
    ...(connection === "offline"
      ? [
          {
            title: "事件流已断开",
            body: "正在后台自动重连；期间消息可能延迟。",
            tone: "error" as const,
          },
        ]
      : []),
  ];

  const copyDiagnostics = async () => {
    const payload = {
      kernel: health,
      session: session
        ? { id: session.id, status: session.status, model: session.model }
        : null,
      connection,
      pendingApprovals: pending.length,
      at: new Date().toISOString(),
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="utility-overlay" role="presentation" onClick={onClose}>
      <section
        className="utility-panel"
        role="dialog"
        aria-modal="true"
        aria-label={
          kind === "user" ? "用户窗口" : kind === "notifications" ? "通知中心" : "设置"
        }
        onClick={(event) => event.stopPropagation()}
      >
        <header className="utility-head">
          <span className="eyebrow">Prism</span>
          <h2>
            {kind === "user" ? "用户窗口" : kind === "notifications" ? "通知中心" : "设置"}
          </h2>
          <button className="icon-button" onClick={onClose} aria-label="关闭">
            <Icon name="x" />
          </button>
        </header>

        {kind === "user" && (
          <div className="utility-body">
            <div className="profile-card">
              <BrandMark size={52} />
              <div>
                <strong>本地用户</strong>
                <span>未启用账号系统 · local-first</span>
              </div>
            </div>
            <dl className="utility-list">
              <div>
                <dt>模型</dt>
                <dd>{health?.model.name ?? "—"}</dd>
              </div>
              <div>
                <dt>工作区</dt>
                <dd title={health?.workspace}>
                  {compactPath(health?.workspace ?? "—", 26)}
                </dd>
              </div>
              <div>
                <dt>连接</dt>
                <dd>
                  {connection === "live"
                    ? "实时"
                    : connection === "connecting"
                      ? "连接中"
                      : "离线"}
                </dd>
              </div>
            </dl>
            <button className="button utility-wide" onClick={() => onOpen("settings")}>
              <Icon name="settings" size={15} />
              打开设置
            </button>
          </div>
        )}

        {kind === "notifications" && (
          <div className="utility-body">
            {pending.length === 0 && notices.length === 0 ? (
              <div className="utility-empty">
                <Icon name="bell" size={20} />
                <p>没有新通知。待审批的写操作会出现在这里。</p>
              </div>
            ) : (
              <div className="notice-list">
                {pending.map((approval) => (
                  <button
                    key={approval.id}
                    className="notice-item is-action"
                    onClick={() => {
                      onOpenInspector();
                      onClose();
                    }}
                  >
                    <span className="notice-icon">
                      <Icon name="shield" size={15} />
                    </span>
                    <span className="notice-copy">
                      <strong>待审批：{approval.toolName}</strong>
                      <span>点击打开任务控制台处理</span>
                    </span>
                    <Icon name="chevron" size={14} />
                  </button>
                ))}
                {notices.map((notice) => (
                  <div
                    key={notice.title}
                    className={"notice-item" + (notice.tone === "error" ? " is-error" : "")}
                  >
                    <span className="notice-icon">
                      <Icon name={notice.tone === "error" ? "alert" : "sparkles"} size={15} />
                    </span>
                    <span className="notice-copy">
                      <strong>{notice.title}</strong>
                      <span>{notice.body}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {kind === "settings" && (
          <div className="utility-body">
            <dl className="utility-list">
              <div>
                <dt>内核</dt>
                <dd>{health ? health.version : "未连接"}</dd>
              </div>
              <div>
                <dt>模型</dt>
                <dd>{health?.model.name ?? "—"}</dd>
              </div>
              <div>
                <dt>工作区</dt>
                <dd title={health?.workspace}>
                  {compactPath(health?.workspace ?? "—", 26)}
                </dd>
              </div>
              <div>
                <dt>会话状态</dt>
                <dd>{session ? statusLabel(session.status) : "—"}</dd>
              </div>
            </dl>
            <div className="utility-actions-stack">
              <button className="button utility-wide" onClick={onRefreshSession}>
                <Icon name="refresh" size={15} />
                刷新当前会话
              </button>
              <button className="button utility-wide" onClick={() => void copyDiagnostics()}>
                <Icon name="copy" size={15} />
                {copied ? "已复制诊断信息" : "复制诊断信息"}
              </button>
            </div>
            <p className="utility-note">
              设置里的模型/工作区来自环境变量；远程部署需 TLS 反代与访问令牌。
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
