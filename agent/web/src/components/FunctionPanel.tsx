import type { AppView } from "../lib/ui-types.js";
import { Icon, type IconName } from "./Icon.js";

interface FunctionPanelProps {
  open: boolean;
  onClose: () => void;
  onOpenView: (view: AppView) => void;
}

interface FunctionEntry {
  name: string;
  desc: string;
  icon: IconName;
  status: string;
  view?: AppView;
}

const features: FunctionEntry[] = [
  {
    name: "浏览器",
    desc: "内置网页浏览与页面操作",
    icon: "globe",
    status: "未接入",
  },
  {
    name: "轻应用",
    desc: "在工作区里运行的小型应用",
    icon: "sparkles",
    status: "未接入",
  },
  {
    name: "文件",
    desc: "当前工作区的只读文件索引",
    icon: "folder",
    status: "可用",
    view: "library",
  },
  {
    name: "画布",
    desc: "可视化编排与自由布局",
    icon: "edit",
    status: "未接入",
  },
  {
    name: "终端",
    desc: "本地命令与进程控制",
    icon: "terminal",
    status: "未接入",
  },
  {
    name: "Subagents",
    desc: "多代理编排与并行执行",
    icon: "layers",
    status: "未接入",
  },
];

export function FunctionPanel({ open, onClose, onOpenView }: FunctionPanelProps) {
  if (!open) return null;

  return (
    <div className="utility-overlay" role="presentation" onClick={onClose}>
      <section
        className="utility-panel function-panel"
        role="dialog"
        aria-modal="true"
        aria-label="功能面板"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="utility-head">
          <span className="eyebrow">Workspace</span>
          <h2>功能面板</h2>
          <button className="icon-button" onClick={onClose} aria-label="关闭">
            <Icon name="x" />
          </button>
        </header>
        <div className="utility-body">
          <div className="function-grid">
            {features.map((feature) => (
              <button
                key={feature.name}
                className={
                  "function-tile" + (feature.view ? "" : " is-disabled")
                }
                onClick={() => {
                  if (!feature.view) return;
                  onOpenView(feature.view);
                  onClose();
                }}
                aria-disabled={!feature.view}
                title={feature.view ? feature.desc : "该能力尚未实现"}
              >
                <span className="function-icon">
                  <Icon name={feature.icon} size={17} />
                </span>
                <span className="function-copy">
                  <strong>{feature.name}</strong>
                  <span>{feature.desc}</span>
                </span>
                <em className={feature.view ? "is-ready" : ""}>{feature.status}</em>
              </button>
            ))}
          </div>
          <p className="utility-note">
            目前只有「文件」接入资料库；其余入口是诚实占位，未接入的能力不会伪造执行。
          </p>
        </div>
      </section>
    </div>
  );
}
