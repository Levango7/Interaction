import type { Capabilities } from "../lib/capabilities.js";
import type { AppView } from "../lib/ui-types.js";
import { Icon, type IconName } from "./Icon.js";

interface FunctionPanelContentProps {
  onOpenView: (view: AppView) => void;
  /** 由 Inspector 从 health/tools 派生的能力真值；缺省按未接入展示。 */
  capabilities?: Capabilities;
}

interface FunctionEntry {
  name: string;
  desc: string;
  icon: IconName;
  status: string;
  available?: boolean;
  view?: AppView;
}

function buildFeatures(capabilities?: Capabilities): FunctionEntry[] {
  const shell = capabilities?.shell === true;
  const subagent = capabilities?.subagent === true;
  const webSearch = capabilities?.webSearch === true;
  return [
    {
      name: "联网检索",
      desc: webSearch
        ? "web_search / web_fetch（在对话中调用，非页面操作）"
        : "内置网页浏览与页面操作",
      icon: "globe",
      status: webSearch ? "对话内可用" : "未接入",
      available: webSearch,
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
      available: true,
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
      desc: shell
        ? "本机 shell 已启用；对话中由 shell_run 逐次审批执行"
        : "本地命令与进程控制",
      icon: "terminal",
      status: shell ? "对话内可用" : "未接入",
      available: shell,
    },
    {
      name: "Subagents",
      desc: subagent
        ? "通过 spawn_agent 在对话中派生只读子代理"
        : "多代理编排与并行执行",
      icon: "layers",
      status: subagent ? "对话内可用" : "未接入",
      available: subagent,
    },
  ];
}

export function FunctionPanelContent({
  onOpenView,
  capabilities,
}: FunctionPanelContentProps) {
  const features = buildFeatures(capabilities);
  return (
    <div className="function-sidebar">
      <header className="function-sidebar-head">
        <h2>功能面板</h2>
        <p>联网检索、轻应用、文件、画布、终端与子代理。</p>
      </header>
      <div className="function-grid">
        {features.map((feature) => (
          <button
            key={feature.name}
            className={"function-tile" + (feature.view ? "" : " is-disabled")}
            onClick={() => {
              if (!feature.view) return;
              onOpenView(feature.view);
            }}
            aria-disabled={!feature.view}
            title={
              feature.view
                ? feature.desc
                : feature.available
                  ? feature.desc + "（在对话中通过工具调用）"
                  : "该能力尚未实现"
            }
          >
            <span className="function-icon">
              <Icon name={feature.icon} size={17} />
            </span>
            <span className="function-copy">
              <strong>{feature.name}</strong>
              <span>{feature.desc}</span>
            </span>
            <em className={feature.available ? "is-ready" : ""}>{feature.status}</em>
          </button>
        ))}
      </div>
      <p className="utility-note">
        「文件」打开资料库视图；联网检索、终端与子代理在对话中由模型调用工具执行；
        未接入的能力不会伪造执行。
      </p>
    </div>
  );
}
