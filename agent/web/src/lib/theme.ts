/**
 * Prism 主题模型（纯函数，便于单测）。
 *
 * 约束：主题状态只写 <html> 上的四个属性（data-theme / data-accent /
 * data-wallpaper / data-density），样式全部由 theme.css 消费；组件不持有
 * 任何颜色值。这样「亮/暗 + 主题色 + 壁纸 + 布局」互不打架，也不会把
 * 调色板散进 JSX。
 */

export type ThemeMode = "light" | "dark" | "system";
export type AccentId = "amber" | "sky" | "celadon" | "rose" | "violet";
export type WallpaperId = "none" | "aurora" | "grid" | "dots" | "paper";
export type DensityId = "cozy" | "compact";

export interface ThemePrefs {
  mode: ThemeMode;
  accent: AccentId;
  wallpaper: WallpaperId;
  density: DensityId;
}

export const THEME_STORAGE_KEY = "prism.theme.v1";

export const THEME_MODES: { id: ThemeMode; label: string }[] = [
  { id: "light", label: "亮色" },
  { id: "dark", label: "暗色" },
  { id: "system", label: "跟随系统" },
];

export const ACCENTS: { id: AccentId; label: string }[] = [
  { id: "amber", label: "琥珀" },
  { id: "sky", label: "天青" },
  { id: "celadon", label: "青瓷" },
  { id: "rose", label: "玫瑰" },
  { id: "violet", label: "紫藤" },
];

export const WALLPAPERS: { id: WallpaperId; label: string }[] = [
  { id: "none", label: "纯色" },
  { id: "aurora", label: "极光" },
  { id: "grid", label: "网格" },
  { id: "dots", label: "圆点" },
  { id: "paper", label: "纸纹" },
];

export const DENSITIES: { id: DensityId; label: string }[] = [
  { id: "cozy", label: "宽松" },
  { id: "compact", label: "紧凑" },
];

export const DEFAULT_THEME: ThemePrefs = {
  mode: "dark",
  accent: "amber",
  wallpaper: "aurora",
  density: "cozy",
};

function pick<T extends string>(raw: unknown, ids: readonly string[], fallback: T): T {
  return typeof raw === "string" && ids.includes(raw) ? (raw as T) : fallback;
}

/** 宽容解析：缺字段/类型错/坏 JSON 一律回落到默认值，绝不抛错。 */
export function parseTheme(raw: string | null): ThemePrefs {
  if (!raw) return { ...DEFAULT_THEME };
  try {
    const parsed = JSON.parse(raw) as Partial<ThemePrefs> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_THEME };
    return {
      mode: pick(parsed.mode, THEME_MODES.map((item) => item.id), DEFAULT_THEME.mode),
      accent: pick(parsed.accent, ACCENTS.map((item) => item.id), DEFAULT_THEME.accent),
      wallpaper: pick(
        parsed.wallpaper,
        WALLPAPERS.map((item) => item.id),
        DEFAULT_THEME.wallpaper,
      ),
      density: pick(parsed.density, DENSITIES.map((item) => item.id), DEFAULT_THEME.density),
    };
  } catch {
    return { ...DEFAULT_THEME };
  }
}

export function serializeTheme(prefs: ThemePrefs): string {
  return JSON.stringify(prefs);
}

export function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return true;
  }
}

/** 「跟随系统」只在应用时解析成具体亮/暗，存储里永远是三态之一。 */
export function resolveMode(
  mode: ThemeMode,
  prefersDark: boolean = systemPrefersDark(),
): "light" | "dark" {
  return mode === "system" ? (prefersDark ? "dark" : "light") : mode;
}

export function applyTheme(
  prefs: ThemePrefs,
  root: HTMLElement = document.documentElement,
  prefersDark: boolean = systemPrefersDark(),
): void {
  root.dataset.theme = resolveMode(prefs.mode, prefersDark);
  root.dataset.accent = prefs.accent;
  root.dataset.wallpaper = prefs.wallpaper;
  root.dataset.density = prefs.density;
}

export function loadTheme(): ThemePrefs {
  try {
    if (typeof localStorage === "undefined") return { ...DEFAULT_THEME };
    return parseTheme(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_THEME };
  }
}

export function saveTheme(prefs: ThemePrefs): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, serializeTheme(prefs));
  } catch {
    /* 隐私模式 / 配额满：主题只对本次会话生效，不阻断使用 */
  }
}

/** 启动时调用一次：读偏好 → 写属性 → 订阅系统亮暗变化（仅 system 模式生效）。 */
export function initTheme(): ThemePrefs {
  const prefs = loadTheme();
  applyTheme(prefs);
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    try {
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      media.addEventListener?.("change", () => {
        const current = loadTheme();
        if (current.mode === "system") applyTheme(current);
      });
    } catch {
      /* 老环境没有 MediaQueryList.addEventListener：跟随系统退化为启动时求值 */
    }
  }
  return prefs;
}
