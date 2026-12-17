import type { SVGProps } from "react";

export type IconName =
  | "plus"
  | "send"
  | "stop"
  | "check"
  | "x"
  | "file"
  | "folder"
  | "search"
  | "terminal"
  | "sparkles"
  | "menu"
  | "sidebar"
  | "panel"
  | "chevron"
  | "alert"
  | "clock"
  | "zap"
  | "copy"
  | "trash"
  | "refresh"
  | "shield"
  | "layers"
  | "bell"
  | "settings"
  | "user"
  | "paperclip"
  | "gauge"
  | "edit"
  | "globe"
  | "camera"
  | "chat"
  | "grid";

const paths: Record<IconName, string> = {
  plus: "M12 5v14M5 12h14",
  send: "M12 19V5M6 11l6-6 6 6",
  stop: "M7 7h10v10H7z",
  check: "M5 13l4 4L19 7",
  x: "M6 6l12 12M18 6L6 18",
  file: "M7 3h7l4 4v14H7zM14 3v5h5",
  folder: "M3 7h7l2 2h9v9H3z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.5-4.5",
  terminal: "M4 5h16v14H4zM8 10l2 2-2 2M13 14h4",
  sparkles: "M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  menu: "M4 7h16M4 12h16M4 17h16",
  sidebar:
    "M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM9 4v16",
  panel: "M4 6l1 1 1.5-1.5M4 12l1 1 1.5-1.5M4 18l1 1 1.5-1.5M9 6h11M9 12h11M9 18h11",
  chevron: "M9 6l6 6-6 6",
  alert: "M12 4l9 16H3zM12 10v4M12 17h.01",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  zap: "M13 3L5 14h6l-1 7 8-11h-6z",
  copy: "M8 8h11v11H8zM5 5h11v3",
  trash: "M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14",
  refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17l9 5 9-5",
  bell: "M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4",
  settings:
    "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06-1.7 1.7-.06-.06A1.7 1.7 0 0 0 16.17 18l-.5.2a1.7 1.7 0 0 0-1 1.55V20h-2.4v-.25a1.7 1.7 0 0 0-1-1.55l-.5-.2a1.7 1.7 0 0 0-1.87.34l-.06.06-1.7-1.7.06-.06A1.7 1.7 0 0 0 7.4 15l-.2-.5a1.7 1.7 0 0 0-1.55-1H5.4v-2.4h.25a1.7 1.7 0 0 0 1.55-1l.2-.5a1.7 1.7 0 0 0-.34-1.87l-.06-.06 1.7-1.7.06.06A1.7 1.7 0 0 0 10.63 6l.5-.2a1.7 1.7 0 0 0 1-1.55V4h2.4v.25a1.7 1.7 0 0 0 1 1.55l.5.2a1.7 1.7 0 0 0 1.87-.34l.06-.06 1.7 1.7-.06.06A1.7 1.7 0 0 0 20.26 9l.2.5a1.7 1.7 0 0 0 1.55 1h.25v2.4h-.25a1.7 1.7 0 0 0-1.55 1z",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  paperclip:
    "M9 12.5l5.7-5.7a3 3 0 0 1 4.3 4.3l-7.8 7.8a5 5 0 0 1-7.1-7.1l7.4-7.4",
  gauge: "M4 14a8 8 0 1 1 16 0M12 14l4-4M6 20h12",
  edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 4.5 6 4.5 9s-1.5 6-4.5 9c-3-3-4.5-6-4.5-9S9 6 12 3z",
  camera: "M4 7h4l2-2h4l2 2h4v12H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  chat: "M21 12a8 8 0 0 1-8 8H7l-4 4V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8zM8 11h.01M12 11h.01M16 11h.01",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
};

interface IconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 18, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      <path d={paths[name]} />
    </svg>
  );
}
