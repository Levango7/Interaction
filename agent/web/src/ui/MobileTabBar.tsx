import { Icon, type IconName } from "../components/Icon.js";
import type { AppView } from "../lib/ui-types.js";

interface MobileTab {
  view: AppView;
  label: string;
  icon: IconName;
  activeFor?: AppView[];
}

const LEFT_TABS: MobileTab[] = [
  { view: "chat", label: "对话", icon: "chat", activeFor: ["chat", "history"] },
  { view: "tasks", label: "任务", icon: "check" },
];

const RIGHT_TABS: MobileTab[] = [
  { view: "library", label: "资料", icon: "file", activeFor: ["library", "memory"] },
  { view: "scheduled", label: "自动化", icon: "clock" },
];

export interface MobileTabBarProps {
  view: AppView;
  onView: (view: AppView) => void;
  onNewConversation: () => void;
}

/**
 * 只在 ≤760px 的可视视口出现（CSS 负责隐藏）。四个主入口之间放一个中心
 * 「新对话」FAB：Apple HIG 的底部标签栏 + Material 3 的 tonal 选中态与悬浮
 * 主操作；设置仍留在顶栏，避免底部拥挤。
 */
export function MobileTabBar({ view, onView, onNewConversation }: MobileTabBarProps) {
  const renderTab = (tab: MobileTab) => {
    const active = (tab.activeFor ?? [tab.view]).includes(view);
    return (
      <button
        key={tab.view}
        type="button"
        className={"pr-mobile-tab" + (active ? " is-active" : "")}
        aria-current={active ? "page" : undefined}
        onClick={() => onView(tab.view)}
      >
        <span className="pr-mobile-tab-icon">
          <Icon name={tab.icon} size={19} />
        </span>
        <span className="pr-mobile-tab-label">{tab.label}</span>
      </button>
    );
  };

  return (
    <nav className="pr-mobile-tabbar" aria-label="移动端主导航">
      {LEFT_TABS.map(renderTab)}
      <button
        type="button"
        className="pr-mobile-fab"
        aria-label="新对话"
        title="新对话"
        onClick={onNewConversation}
      >
        <span className="pr-mobile-fab-icon">
          <Icon name="plus" size={21} />
        </span>
        <span className="pr-mobile-fab-label">新对话</span>
      </button>
      {RIGHT_TABS.map(renderTab)}
    </nav>
  );
}
