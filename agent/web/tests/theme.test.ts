import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  applyTheme,
  loadTheme,
  parseTheme,
  resolveMode,
  saveTheme,
} from "../src/lib/theme.js";

function resetThemeAttributes(): void {
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.accent;
  delete root.dataset.wallpaper;
  delete root.dataset.density;
}

afterEach(() => {
  localStorage.clear();
  resetThemeAttributes();
});

describe("主题模型", () => {
  it("宽容解析：坏 JSON / 非对象 / 未知值 / 缺字段都回落到默认", () => {
    expect(parseTheme(null)).toEqual(DEFAULT_THEME);
    expect(parseTheme("{ not json")).toEqual(DEFAULT_THEME);
    expect(parseTheme("null")).toEqual(DEFAULT_THEME);
    expect(parseTheme(JSON.stringify({ mode: "neon", accent: "gold" }))).toEqual(DEFAULT_THEME);
    expect(
      parseTheme(JSON.stringify({ mode: "light", accent: "sky", wallpaper: "grid" })),
    ).toEqual({
      mode: "light",
      accent: "sky",
      wallpaper: "grid",
      density: DEFAULT_THEME.density,
    });
  });

  it("resolveMode：显式亮/暗原样，system 按系统偏好解析", () => {
    expect(resolveMode("light", true)).toBe("light");
    expect(resolveMode("dark", false)).toBe("dark");
    expect(resolveMode("system", true)).toBe("dark");
    expect(resolveMode("system", false)).toBe("light");
  });

  it("applyTheme 只写四个 data 属性", () => {
    applyTheme(
      { mode: "system", accent: "violet", wallpaper: "dots", density: "compact" },
      document.documentElement,
      false,
    );
    const root = document.documentElement;
    expect(root.dataset.theme).toBe("light");
    expect(root.dataset.accent).toBe("violet");
    expect(root.dataset.wallpaper).toBe("dots");
    expect(root.dataset.density).toBe("compact");
  });

  it("save / load 往返一致，坏存储回落默认且不抛错", () => {
    saveTheme({ mode: "light", accent: "rose", wallpaper: "paper", density: "compact" });
    expect(loadTheme()).toEqual({
      mode: "light",
      accent: "rose",
      wallpaper: "paper",
      density: "compact",
    });

    localStorage.setItem(THEME_STORAGE_KEY, "{broken");
    expect(loadTheme()).toEqual(DEFAULT_THEME);
  });
});
