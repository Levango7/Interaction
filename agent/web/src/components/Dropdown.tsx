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
  const current = options.find((option) => option.id === value);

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

  return (
    <div
      className={
        "dropdown" +
        (placement === "top" ? " drop-up" : "") +
        (className ? " " + className : "")
      }
      ref={rootRef}
    >
      <button
        type="button"
        className="dropdown-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title ?? ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        {icon}
        <span className="dropdown-value">
          {current?.label ?? placeholder}
        </span>
        <Icon name="chevron" size={12} className="dropdown-chevron" />
      </button>
      {open && (
        <div className="dropdown-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              role="option"
              aria-selected={option.id === value}
              className={
                "dropdown-option" +
                (option.id === value ? " is-selected" : "")
              }
              disabled={option.disabled}
              onClick={() => {
                setOpen(false);
                onChange(option.id);
              }}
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
