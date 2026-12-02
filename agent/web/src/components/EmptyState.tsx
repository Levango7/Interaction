import { BrandMark } from "./BrandMark.js";
import { Icon } from "./Icon.js";

const suggestions = [
  {
    icon: "search" as const,
    title: "读懂这个工作区",
    body: "先列出目录，再总结入口文件和运行方式。",
    prompt: "请先浏览当前工作区，告诉我它是什么项目、入口在哪、怎么运行。",
  },
  {
    icon: "layers" as const,
    title: "拆一个可执行计划",
    body: "把目标拆成步骤，先给计划再动手。",
    prompt: "请为「给当前项目补一条端到端冒烟测试」制定执行计划，并先不要改文件。",
  },
  {
    icon: "file" as const,
    title: "写一个小文件",
    body: "体验审批闸门：写入前会停下来等你确认。",
    prompt: "请在工作区写一个 demo/hello.md，内容是一段简短的 Prism Agent 介绍。",
  },
];

export function EmptyState({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <div className="empty-state">
      <div className="empty-mark">
        <BrandMark size={88} />
      </div>
      <div className="eyebrow">Local-first agent kernel</div>
      <h2>今天想让 Prism 推进什么？</h2>
      <p>
        它会先读工作区、给出计划，再调用工具。写文件和危险动作会停下来等你审批。
      </p>
      <div className="suggestion-grid">
        {suggestions.map((item) => (
          <button
            key={item.title}
            className="suggestion"
            onClick={() => onPick(item.prompt)}
          >
            <span className="suggestion-icon">
              <Icon name={item.icon} size={17} />
            </span>
            <span className="suggestion-copy">
              <strong>{item.title}</strong>
              <span>{item.body}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
