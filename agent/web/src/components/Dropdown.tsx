import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Icon } from "./Icon.js";

export interface DropdownOption {
  id: string;
  label: string;
  meta?: string;
  disabled?: boolean;
}

interface DropdownProps {
  options: DropdownOption[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  title?: string;
  disabled?: boolean;
  className?: string;
  icon?: ReactNode;
  placeholder?: string;
  /** 菜单弹出方向：底部输入区用 top，页首区域用 bottom。 */
  placement?: "top" | "bottom";
}

/**
 * 自绘下拉：原生 <select> 的弹出层由系统绘制，无法做圆角；
 * 这里用按钮 + 浮层列表，外观与设置页/模型上拉框一致。
 * 键盘：触发器上 ArrowDown/ArrowUp 打开并聚焦选项，选项间方向键/Home/End
 * 移动，Enter/Space 选中，Esc 关闭并把焦点还给触发器。
 */
export function Dropdown({
  options,
  value,
  onChange,
  ariaLabel,
  title,
  disabled = false,
  className,
  icon,
  placeholder = "未配置",
  placement = "bottom",
}: DropdownProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openIntentRef = useRef<"selected" | "first" | "last">("selected");
  /* DOM 已经渲染完再读最新 options/value；不把每次父组件渲染的新数组变成重复聚焦。 */
  const latestRef = useRef({ options, value });
  latestRef.current = { options, value };
  const current = options.find((option) => option.id === value);
  const displayValue = current?.label ?? placeholder;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  /* 打开后把真实焦点放到当前选项（跳过 disabled）；方向键/Home/End 移动焦点。 */
  useEffect(() => {
    if (!open) return;
    const latest = latestRef.current;
    const enabledIndexes = latest.options
      .map((option, index) => (option.disabled ? -1 : index))
      .filter((index) => index >= 0);
    if (enabledIndexes.length === 0) return;
    const selectedIndex = latest.options.findIndex(
      (option) => option.id === latest.value && !option.disabled,
    );
    const targetIndex =
      openIntentRef.current === "last"
        ? enabledIndexes[enabledIndexes.length - 1]
        : openIntentRef.current === "first"
          ? enabledIndexes[0]
          : selectedIndex >= 0
            ? selectedIndex
            : enabledIndexes[0];
    if (targetIndex !== undefined) optionRefs.current[targetIndex]?.focus();
  }, [open]);

  const focusOption = (position: "next" | "prev" | "first" | "last") => {
    const menu = menuRef.current;
    if (!menu) return;
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)'),
    );
    if (items.length === 0) return;
    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const target =
      position === "first"
        ? 0
        : position === "last"
          ? items.length - 1
          : position === "next"
            ? (activeIndex + 1 + items.length) % items.length
            : (activeIndex - 1 + items.length) % items.length;
    items[target]?.focus();
  };

  const choose = (id: string) => {
    setOpen(false);
    onChange(id);
    triggerRef.current?.focus();
  };

  return (
    <div
      className={
        "dropdown" +
        (placement === "top" ? " drop-up" : "") +
        (className ? " " + className : "")
      }
      ref={rootRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="dropdown-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${ariaLabel}：${displayValue}`}
        title={title ?? ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }
          openIntentRef.current = "selected";
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (open) return;
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          openIntentRef.current = event.key === "ArrowUp" ? "last" : "selected";
          setOpen(true);
        }}
      >
        {icon}
        <span className="dropdown-value">
          {displayValue}
        </span>
        <Icon name="chevron" size={12} className="dropdown-chevron" />
      </button>
      {open && (
        <div
          className="dropdown-menu"
          role="listbox"
          aria-label={ariaLabel}
          ref={menuRef}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              triggerRef.current?.focus();
              return;
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              focusOption("next");
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              focusOption("prev");
            } else if (event.key === "Home") {
              event.preventDefault();
              focusOption("first");
            } else if (event.key === "End") {
              event.preventDefault();
              focusOption("last");
            }
          }}
        >
          {options.map((option, index) => (
            <button
              key={option.id}
              ref={(node) => {
                optionRefs.current[index] = node;
              }}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={option.id === value}
              className={
                "dropdown-option" +
                (option.id === value ? " is-selected" : "")
              }
              disabled={option.disabled}
              onClick={() => choose(option.id)}
            >
              <span className="dropdown-option-label">{option.label}</span>
              {option.meta && <em>{option.meta}</em>}
              {option.id === value && <Icon name="check" size={12} />}
            </button>
          ))}
          {options.length === 0 && (
            <span className="dropdown-empty">{placeholder}</span>
          )}
        </div>
      )}
    </div>
  );
}
