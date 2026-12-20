import { useEffect, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "textarea:not([disabled])",
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !element.hasAttribute("hidden") &&
      element.getAttribute("aria-hidden") !== "true" &&
      element.tabIndex >= 0,
  );
}

/**
 * 自绘 modal/dialog 的焦点陷阱与焦点归还。
 *
 * - 打开期间 Tab/Shift+Tab 在容器内循环，焦点不会跑到遮罩后的页面；
 * - 关闭（或组件卸载）时把焦点还给打开前的元素；
 * - 初始焦点仍由弹窗自己负责（搜索/终端已有聚焦输入框的 rAF；其余聚焦容器）。
 *   Esc 的关闭语义保持由现有事件处理，这里不重复触发 onClose。
 */
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
): void {
  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;

    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const frame = window.requestAnimationFrame(() => {
      if (!container.contains(document.activeElement)) container.focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = focusableElements(container);
      if (items.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const currentElement =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const inside = currentElement ? container.contains(currentElement) : false;
      const atContainer = currentElement === container;

      if (event.shiftKey) {
        if (!inside || atContainer || currentElement === first) {
          event.preventDefault();
          last?.focus();
        }
      } else if (!inside || currentElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown, true);
      if (previous && previous.isConnected) previous.focus();
    };
  }, [active, containerRef]);
}
