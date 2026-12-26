import type { ReactNode } from "react";
import { BrandMark } from "../components/BrandMark.js";
import { Icon, type IconName } from "../components/Icon.js";
import { relativeTime } from "../lib/format.js";
import type { Session } from "../lib/types.js";

interface Suggestion {
  icon: IconName;
  title: string;
  body: string;
  prompt: string;
}

const suggestions: Suggestion[] = [
  {
    icon: "folder",
    title: "读懂这个文件夹",
    body: "先看看里面有什么，再告诉我它是什么、该怎么用。",
    prompt: "请先浏览当前工作区并列出目录，然后用我能听懂的话说明这里有什么、我可以怎么用它。",
  },
  {
    icon: "layers",
    title: "把目标拆成步骤",
    body: "从一句想法开始，得到一份今天就能执行的计划。",
    prompt: "我想完成一件事，但还没想清楚怎么开始。请先给我一个清晰的计划，再告诉我需要补充什么。",
  },
  {
    icon: "file",
    title: "起草或整理文档",
    body: "把零散内容变成可以直接使用的文稿。",
    prompt: "请帮我在工作区里起草一份简短的说明文档。先告诉我你准备写什么，得到我的同意后再写入。",
  },
  {
    icon: "sparkles",
    title: "先给我三个方案",
    body: "不知道从哪开始？让 Prism 比较几种处理方式。",
    prompt: "请看看当前工作区里最需要整理的内容，给我三个可选的处理方案，并说明每个方案的取舍。",
  },
];

interface HomeProps {
  composer: ReactNode;
  onSuggestion: (prompt: string) => void;
  suggestionsDisabled?: boolean;
  recentSessions: Session[];
  onOpenSession: (id: string) => void;
}

export function Home({
  composer,
  onSuggestion,
  suggestionsDisabled = false,
  recentSessions,
  onOpenSession,
}: HomeProps) {
  return (
    <div className="pr-home">
      <div className="pr-home-inner">
        <div className="pr-home-intro">
          <span className="pr-home-mark">
            <BrandMark size={44} />
          </span>
          <h1>今天，想完成什么？</h1>
          <p>
            把目标告诉 Prism。它会先想清楚怎么做，再在你的许可下动手。
          </p>
        </div>

        <div className="pr-home-composer">{composer}</div>

        <section className="pr-suggestions" aria-label="从这里开始">
          {suggestions.map((item) => (
            <button
              key={item.title}
              type="button"
              className="pr-suggestion"
              disabled={suggestionsDisabled}
              onClick={() => onSuggestion(item.prompt)}
            >
              <span className="pr-suggestion-icon">
                <Icon name={item.icon} size={17} />
              </span>
              <span className="pr-suggestion-copy">
                <strong>{item.title}</strong>
                <span>{item.body}</span>
              </span>
            </button>
          ))}
        </section>

        {recentSessions.length > 0 && (
          <section className="pr-home-recent" aria-label="继续最近的对话">
            <span className="pr-home-recent-label">继续上次</span>
            {recentSessions.slice(0, 3).map((session) => (
              <button
                key={session.id}
                type="button"
                className="pr-home-recent-item"
                onClick={() => onOpenSession(session.id)}
              >
                <span>{session.title || "新对话"}</span>
                <small>{relativeTime(session.updatedAt)}</small>
              </button>
            ))}
          </section>
        )}

        <div className="pr-trust-line">
          <span>
            <Icon name="shield" size={13} />
            对话与文件留在这台电脑上
          </span>
          <span className="pr-trust-sep" aria-hidden="true" />
          <span>写入文件或运行命令前，会先征求你的同意</span>
        </div>
      </div>
    </div>
  );
}
