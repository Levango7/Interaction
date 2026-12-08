import { useEffect, useRef, useState } from "react";
import type { Session } from "../lib/types.js";
import { Icon } from "./Icon.js";

interface SessionTitleProps {
  session: Session | null;
  onRename: (title: string) => Promise<boolean>;
}

export function SessionTitle({ session, onRename }: SessionTitleProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(session?.title ?? "");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setValue(session?.title ?? "");
    setEditing(false);
  }, [session?.id, session?.title]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commit = async () => {
    const next = value.trim();
    if (!next || next === session?.title) {
      setValue(session?.title ?? "");
      setEditing(false);
      return;
    }
    const ok = await onRename(next);
    if (!ok) setValue(session?.title ?? "");
    setEditing(false);
  };

  if (!session) return <span className="topbar-session">新会话</span>;

  if (editing) {
    return (
      <input
        ref={inputRef}
        className="session-title-input"
        value={value}
        maxLength={120}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            setValue(session.title);
            setEditing(false);
          }
        }}
        aria-label="会话名称"
      />
    );
  }

  return (
    <button
      className="session-title-button"
      onClick={() => setEditing(true)}
      title="点击重命名会话"
    >
      <span>{session.title}</span>
      <Icon name="edit" size={13} />
    </button>
  );
}
