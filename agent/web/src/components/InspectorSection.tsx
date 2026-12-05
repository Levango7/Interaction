import { useState, type ReactNode } from "react";
import { Icon } from "./Icon.js";

interface InspectorSectionProps {
  /** 折叠状态持久化键（同一面板重新挂载后保持）。 */
  id: string;
  title: string;
  count?: number | string;
  trailing?: ReactNode;
  className?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

const STORAGE_PREFIX = "prism.inspector.";

function storedOpen(id: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + id);
    if (raw === "open") return true;
    if (raw === "closed") return false;
  } catch {
    /* 隐私模式：只保留本次挂载的默认状态 */
  }
  return fallback;
}

/** 右栏分组卡：标题 + 计数 + 折叠开关（对齐参考产品的可折叠分区）。 */
export function InspectorSection({
  id,
  title,
  count,
  trailing,
  className,
  defaultOpen = true,
  children,
}: InspectorSectionProps) {
  const [open, setOpen] = useState(() => storedOpen(id, defaultOpen));

  const toggle = () => {
    setOpen((current) => {
      const next = !current;
      try {
        localStorage.setItem(STORAGE_PREFIX + id, next ? "open" : "closed");
      } catch {
        /* 存不了就只影响下次挂载 */
      }
      return next;
    });
  };

  return (
    <section
      className={
        "inspector-card" +
        (className ? " " + className : "") +
        (open ? "" : " is-collapsed")
      }
    >
      <header className="inspector-card-head">
        <div>
          <h3>{title}</h3>
        </div>
        <div className="inspector-card-actions">
          {count !== undefined && <span className="plan-count">{count}</span>}
          {trailing}
          <button
            type="button"
            className="inspector-section-toggle"
            aria-expanded={open}
            aria-label={(open ? "收起 " : "展开 ") + title}
            onClick={toggle}
          >
            <Icon
              name="chevron"
              size={12}
              className={"section-caret" + (open ? " is-open" : "")}
            />
          </button>
        </div>
      </header>
      {open && <div className="inspector-card-body">{children}</div>}
    </section>
  );
}
