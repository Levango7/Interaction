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
