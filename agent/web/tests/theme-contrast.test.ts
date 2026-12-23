import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** 读取主题 token 的十六进制值（只用于对比度回归，不是运行时样式解析器）。 */
function token(css: string, name: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(css);
  if (!match?.[1]) throw new Error(`missing token --${name}`);
  return match[1];
}

function luminance(hex: string): number {
  const channels = hex
    .replace("#", "")
    .match(/../g)
    ?.map((part) => parseInt(part, 16) / 255)
    .map((value) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
    );
  if (!channels || channels.length !== 3) throw new Error(`bad color: ${hex}`);
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** 取某个选择器块内的 token；强调色在多个 `:root[...]` 块里各写一次，不能全局取第一个。 */
function tokenIn(css: string, selector: string, name: string): string {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`missing selector ${selector}`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  if (open < 0 || close < 0) throw new Error(`unterminated block ${selector}`);
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(
    css.slice(open, close),
  );
  if (!match?.[1]) throw new Error(`missing --${name} in ${selector}`);
  return match[1];
}

/** 把半透明强调色按 alpha 叠到实色面板上，得到激活态的真实底色。 */
function blend(base: string, over: string, alpha: number): string {
  const baseParts = base.replace("#", "").match(/../g);
  const overParts = over.replace("#", "").match(/../g);
  if (!baseParts || !overParts) throw new Error(`bad color: ${base} / ${over}`);
  return (
    "#" +
    baseParts
      .map((part, index) => {
        const from = parseInt(part, 16);
        const to = parseInt(overParts[index]!, 16);
        return Math.round(from * (1 - alpha) + to * alpha)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}

/** amber 没有单独的亮色覆盖，沿用 `:root[data-theme="light"]` 里的默认值。 */
function lightAccentText(accent: string): string {
  const specific = `:root[data-theme="light"][data-accent="${accent}"]`;
  if (themeCss.includes(specific)) {
    return tokenIn(themeCss, specific, "accent-text");
  }
  return tokenIn(themeCss, ':root[data-theme="light"]', "accent-text");
}

const ACCENTS = ["amber", "sky", "celadon", "rose", "violet"] as const;

// vitest 在这里的 import.meta.url 不是 file:（Windows 路径会被转成 /@fs/），
// 因此从 web 包的 cwd（npm run test -w web）读取源 CSS。
const darkCss = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
const themeCss = readFileSync(resolve(process.cwd(), "src/theme.css"), "utf8");

describe("次要文字 --muted-2 对比度", () => {
  it("深色主题在 --panel-2 混色底上 ≥ 4.5:1", () => {
    // #2b2118 ≈ rgba(51,39,29,.72) 叠在深色底上；取实际面板里偏浅的底色做保守断言。
    expect(contrast(token(darkCss, "muted-2"), "#2b2118")).toBeGreaterThanOrEqual(4.5);
  });

  it("浅色主题在 --bg-2 上 ≥ 4.5:1", () => {
    expect(contrast(token(themeCss, "muted-2"), token(themeCss, "bg-2"))).toBeGreaterThanOrEqual(4.5);
  });

  it("--muted 主次层级仍高于 --muted-2 的对比度", () => {
    expect(contrast(token(darkCss, "muted"), "#271e17")).toBeGreaterThan(
      contrast(token(darkCss, "muted-2"), "#271e17"),
    );
    expect(contrast(token(themeCss, "muted"), token(themeCss, "panel-solid"))).toBeGreaterThan(
      contrast(token(themeCss, "muted-2"), token(themeCss, "panel-solid")),
    );
  });
});

/**
 * PR #113 / #115 的真实浏览器 axe 巡检先后在「激活态次要文字」上抓到 4.2:1
 * （--muted-2 叠在 --accent-soft 上）。这里把 5 个强调色 × 深/浅的同类组合
 * 全部钉成静态断言，避免只测默认 amber 而漏掉其它配色。
 */
describe("强调色文字对比度（5 色 × 深/浅）", () => {
  for (const accent of ACCENTS) {
    it(`${accent}：强调色文字与激活态次要文字都 ≥ 4.5:1`, () => {
      const darkAccent = tokenIn(themeCss, `:root[data-accent="${accent}"]`, "accent");
      const lightText = lightAccentText(accent);
      const darkPanel = token(darkCss, "panel-solid");
      const lightPanel = token(themeCss, "panel-solid");
      // theme.css 的亮色注释把契约钉在页面底色 --bg 上（#f2ece2）。
      const lightBg = token(themeCss, "bg");

      // 深色：--accent-text 直接等于 --accent。
      expect(contrast(darkAccent, darkPanel)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(darkAccent, token(darkCss, "bg"))).toBeGreaterThanOrEqual(4.5);

      // 亮色：每个强调色都有单独的深色 --accent-text，须在面板和页面底上都可读。
      expect(contrast(lightText, lightPanel)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(lightText, lightBg)).toBeGreaterThanOrEqual(4.5);

      // 激活态：14% 强调色叠在面板上，次要文字用 --muted（不是 --muted-2）。
      const darkSoft = blend(darkPanel, darkAccent, 0.14);
      const lightSoft = blend(lightPanel, darkAccent, 0.14);
      expect(contrast(token(darkCss, "muted"), darkSoft)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(token(themeCss, "muted"), lightSoft)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
