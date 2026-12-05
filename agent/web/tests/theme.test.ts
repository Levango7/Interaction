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
  delete root.dataset.fontCjk;
  delete root.dataset.fontLatin;
  delete root.dataset.fontSize;
  delete root.dataset.codeFont;
  delete root.dataset.codeSize;
  delete root.dataset.motion;
  delete root.dataset.sendKey;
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
      ...DEFAULT_THEME,
      mode: "light",
      accent: "sky",
      wallpaper: "grid",
    });
  });

  it("字体 / 代码 / 动效 / 发送键非法值回落默认，合法值保留", () => {
    const parsed = parseTheme(
      JSON.stringify({
        fontCjk: "song",
        fontLatin: "georgia",
        fontSize: "large",
        codeFont: "consolas",
        codeSize: "large",
        motion: "reduced",
        sendKey: "ctrl-enter",
      }),
    );
    expect(parsed).toMatchObject({
      fontCjk: "song",
      fontLatin: "georgia",
      fontSize: "large",
      codeFont: "consolas",
      codeSize: "large",
      motion: "reduced",
      sendKey: "ctrl-enter",
    });
    expect(
      parseTheme(
        JSON.stringify({
          fontCjk: "comic",
          fontLatin: "nope",
          fontSize: "huge",
          codeFont: "lucida",
          codeSize: "tiny",
          motion: "spin",
          sendKey: "space",
        }),
      ),
    ).toEqual(DEFAULT_THEME);
  });

  it("resolveMode：显式亮/暗原样，system 按系统偏好解析", () => {
    expect(resolveMode("light", true)).toBe("light");
    expect(resolveMode("dark", false)).toBe("dark");
    expect(resolveMode("system", true)).toBe("dark");
    expect(resolveMode("system", false)).toBe("light");
  });

  it("applyTheme 写全部 data 属性", () => {
    applyTheme(
      {
        ...DEFAULT_THEME,
        mode: "system",
        accent: "violet",
        wallpaper: "dots",
        density: "compact",
        fontCjk: "kai",
        fontLatin: "mono",
        fontSize: "xlarge",
        codeFont: "courier",
        codeSize: "small",
        motion: "reduced",
        sendKey: "ctrl-enter",
      },
      document.documentElement,
      false,
    );
    const root = document.documentElement;
    expect(root.dataset.theme).toBe("light");
    expect(root.dataset.accent).toBe("violet");
    expect(root.dataset.wallpaper).toBe("dots");
    expect(root.dataset.density).toBe("compact");
    expect(root.dataset.fontCjk).toBe("kai");
    expect(root.dataset.fontLatin).toBe("mono");
    expect(root.dataset.fontSize).toBe("xlarge");
    expect(root.dataset.codeFont).toBe("courier");
    expect(root.dataset.codeSize).toBe("small");
    expect(root.dataset.motion).toBe("reduced");
    expect(root.dataset.sendKey).toBe("ctrl-enter");
  });

  it("save / load 往返一致，坏存储回落默认且不抛错", () => {
    const prefs = {
      ...DEFAULT_THEME,
      mode: "light" as const,
      accent: "rose" as const,
      wallpaper: "paper" as const,
      density: "compact" as const,
      fontCjk: "hei" as const,
      sendKey: "ctrl-enter" as const,
    };
    saveTheme(prefs);
    expect(loadTheme()).toEqual(prefs);

    localStorage.setItem(THEME_STORAGE_KEY, "{broken");
    expect(loadTheme()).toEqual(DEFAULT_THEME);
  });
});
