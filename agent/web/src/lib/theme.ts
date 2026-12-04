/**
 * Prism 主题模型（纯函数，便于单测）。
 *
 * 状态全部写在 <html> 的 data-* 属性上，样式由 theme.css 消费；组件不持有
 * 颜色与字体值。新增轴（字体/字号/代码/动效/发送键）同样只加属性，不改组件。
 */

export type ThemeMode = "light" | "dark" | "system";
export type AccentId = "amber" | "sky" | "celadon" | "rose" | "violet";
export type WallpaperId = "none" | "aurora" | "grid" | "dots" | "paper";
export type DensityId = "cozy" | "compact";
export type FontCjkId = "system" | "hei" | "song" | "kai";
export type FontLatinId = "system" | "arial" | "georgia" | "mono";
export type FontSizeId = "small" | "regular" | "large" | "xlarge";
export type CodeFontId = "system" | "consolas" | "courier";
export type CodeSizeId = "small" | "regular" | "large";
export type MotionId = "full" | "reduced";
export type SendKeyId = "enter" | "ctrl-enter";

export interface ThemePrefs {
  mode: ThemeMode;
  accent: AccentId;
  wallpaper: WallpaperId;
  density: DensityId;
  fontCjk: FontCjkId;
  fontLatin: FontLatinId;
  fontSize: FontSizeId;
  codeFont: CodeFontId;
  codeSize: CodeSizeId;
  motion: MotionId;
  sendKey: SendKeyId;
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

export const FONT_CJK: { id: FontCjkId; label: string }[] = [
  { id: "system", label: "系统默认" },
  { id: "hei", label: "黑体" },
  { id: "song", label: "宋体" },
  { id: "kai", label: "楷体" },
];

export const FONT_LATIN: { id: FontLatinId; label: string }[] = [
  { id: "system", label: "系统默认" },
  { id: "arial", label: "无衬线" },
  { id: "georgia", label: "人文衬线" },
  { id: "mono", label: "等宽" },
];

export const FONT_SIZES: { id: FontSizeId; label: string }[] = [
  { id: "small", label: "小" },
  { id: "regular", label: "标准" },
  { id: "large", label: "大" },
  { id: "xlarge", label: "特大" },
];

export const CODE_FONTS: { id: CodeFontId; label: string }[] = [
  { id: "system", label: "系统等宽" },
  { id: "consolas", label: "Consolas" },
  { id: "courier", label: "Courier" },
];

export const CODE_SIZES: { id: CodeSizeId; label: string }[] = [
  { id: "small", label: "小" },
  { id: "regular", label: "标准" },
  { id: "large", label: "大" },
];

export const MOTIONS: { id: MotionId; label: string }[] = [
  { id: "full", label: "标准" },
  { id: "reduced", label: "精简" },
];

export const SEND_KEYS: { id: SendKeyId; label: string }[] = [
  { id: "enter", label: "Enter 发送" },
  { id: "ctrl-enter", label: "Ctrl+Enter 发送" },
];

export const DEFAULT_THEME: ThemePrefs = {
  mode: "dark",
  accent: "amber",
  wallpaper: "aurora",
  density: "cozy",
  fontCjk: "system",
  fontLatin: "system",
  fontSize: "regular",
  codeFont: "system",
  codeSize: "regular",
  motion: "full",
  sendKey: "enter",
};

function pick<T extends string>(raw: unknown, ids: readonly string[], fallback: T): T {
  return typeof raw === "string" && ids.includes(raw) ? (raw as T) : fallback;
}

const modeIds = THEME_MODES.map((item) => item.id);
const accentIds = ACCENTS.map((item) => item.id);
const wallpaperIds = WALLPAPERS.map((item) => item.id);
const densityIds = DENSITIES.map((item) => item.id);
const cjkIds = FONT_CJK.map((item) => item.id);
const latinIds = FONT_LATIN.map((item) => item.id);
const sizeIds = FONT_SIZES.map((item) => item.id);
const codeFontIds = CODE_FONTS.map((item) => item.id);
const codeSizeIds = CODE_SIZES.map((item) => item.id);
const motionIds = MOTIONS.map((item) => item.id);
const sendKeyIds = SEND_KEYS.map((item) => item.id);

/** 宽容解析：缺字段/类型错/坏 JSON 一律回落到默认值，绝不抛错。 */
export function parseTheme(raw: string | null): ThemePrefs {
  if (!raw) return { ...DEFAULT_THEME };
  try {
    const parsed = JSON.parse(raw) as Partial<ThemePrefs> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_THEME };
    return {
      mode: pick(parsed.mode, modeIds, DEFAULT_THEME.mode),
      accent: pick(parsed.accent, accentIds, DEFAULT_THEME.accent),
      wallpaper: pick(parsed.wallpaper, wallpaperIds, DEFAULT_THEME.wallpaper),
      density: pick(parsed.density, densityIds, DEFAULT_THEME.density),
      fontCjk: pick(parsed.fontCjk, cjkIds, DEFAULT_THEME.fontCjk),
      fontLatin: pick(parsed.fontLatin, latinIds, DEFAULT_THEME.fontLatin),
      fontSize: pick(parsed.fontSize, sizeIds, DEFAULT_THEME.fontSize),
      codeFont: pick(parsed.codeFont, codeFontIds, DEFAULT_THEME.codeFont),
      codeSize: pick(parsed.codeSize, codeSizeIds, DEFAULT_THEME.codeSize),
      motion: pick(parsed.motion, motionIds, DEFAULT_THEME.motion),
      sendKey: pick(parsed.sendKey, sendKeyIds, DEFAULT_THEME.sendKey),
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
  root.dataset.fontCjk = prefs.fontCjk;
  root.dataset.fontLatin = prefs.fontLatin;
  root.dataset.fontSize = prefs.fontSize;
  root.dataset.codeFont = prefs.codeFont;
  root.dataset.codeSize = prefs.codeSize;
  root.dataset.motion = prefs.motion;
  root.dataset.sendKey = prefs.sendKey;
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
