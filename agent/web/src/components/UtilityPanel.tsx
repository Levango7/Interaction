import { useEffect, useRef, useState } from "react";
import type {
  Approval,
  Health,
  Session,
} from "../lib/types.js";
import { desktopApi } from "../lib/desktop.js";
import { compactPath, statusLabel } from "../lib/format.js";
import { useFocusTrap } from "../lib/useFocusTrap.js";
import { BrandMark } from "./BrandMark.js";
import { toolLabel } from "./ApprovalCard.js";
import { Icon } from "./Icon.js";

export type UtilityPanelKind = "user" | "notifications" | "settings";

interface UtilityPanelProps {
  kind: UtilityPanelKind | null;
  health: Health | null;
  session: Session | null;
  approvals: Approval[];
  connection: "connecting" | "live" | "offline";
  onClose: () => void;
  onOpenSettings: () => void;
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
  onOpenSettings,
  onOpenInspector,
  onRefreshSession,
}: UtilityPanelProps) {
  const [copied, setCopied] = useState(false);
  const [desktopModel, setDesktopModel] = useState<{
    base: string;
    model: string;
    hasKey: boolean;
  } | null>(null);
  const desktop = desktopApi();
  const panelRef = useRef<HTMLElement | null>(null);
  useFocusTrap(panelRef, kind !== null);

  // 桌面端才有「模型接入」入口；浏览器态用环境变量配置，界面上不假装能改。
  useEffect(() => {
    if (!kind || kind !== "settings" || !desktop) {
      setDesktopModel(null);
      return;
    }
    let cancelled = false;
    void desktop.getModelConfig().then((config) => {
      if (!cancelled) setDesktopModel(config);
    });
    return () => {
      cancelled = true;
    };
  }, [kind, desktop]);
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
        ref={panelRef}
        tabIndex={-1}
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
            <button className="button utility-wide" onClick={onOpenSettings}>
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
                      <strong>待审批：{toolLabel(approval.toolName)}</strong>
                      <span>{approval.toolName} · 点击打开审批卡</span>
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
              内核与工作区来自启动配置；远程部署需 TLS 反代与访问令牌。
            </p>
            {desktop && (
              <div className="utility-actions-stack">
                <dl className="utility-list">
                  <div>
                    <dt>模型</dt>
                    <dd>{desktopModel?.model || "（未填模型名）"}</dd>
                  </div>
                  <div>
                    <dt>API Key</dt>
                    <dd>
                      {desktopModel?.hasKey
                        ? "已配置（加密保存于系统密钥库）"
                        : "未配置"}
                    </dd>
                  </div>
                </dl>
                <button
                  className="button utility-wide"
                  onClick={() => void desktop.openModelSetup()}
                >
                  <Icon name="sparkles" size={15} />
                  模型接入…
                </button>
                <p className="utility-note">
                  模型配置由桌面端保管并写入系统密钥库；保存后内核自动重启。
                </p>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
