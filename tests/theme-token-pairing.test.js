/**
 * theme-token-pairing.test.js —— 主题颜色令牌的**配对完整性**（v3.7.34）
 * ----------------------------------------------------------------------------
 * 起因：做「侧栏选中态 = 主题色」时用了 `background:var(--accent)` + `color:var(--on-accent)`，
 *   但审计发现 **aurora 覆盖了 `--accent` 却没给 `--on-accent`** ——
 *   它靠"继承 root 的值"（恰好是 #fff，在它的紫色 #7b3fec 上对比度 5.58 ✓ 合格）才可读。
 *   **这是侥幸**：root 的值一旦变化，aurora 会**静默变差**，而且看不出来。
 *
 * 本文件的规则（比"缺令牌"更准，避免把只放 :root 的几何令牌误判为缺失）：
 *   **一个主题只要覆盖了某个"颜色令牌"，就必须把它的配对项一起给全。**
 *   （几何令牌 --control-h/--label-h 等只在 :root，不需要逐主题覆盖。）
 *
 * 另：几何令牌只放 :root 也要断言一次 —— 防止有人误把它们逐个主题抄一遍（或反过来漏了 :root）。
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CSS = fs.readFileSync(path.join(ROOT, "agent-workbench.html"), "utf8");

/** 取每个主题块内的令牌集合（light 走 :root） */
function themeTokens() {
  const lines = CSS.split('\n');
  const out = {};
  let cur = null, depth = 0;
  for (const line of lines) {
    const m = line.match(/^:root\[data-theme="(\w+)"\]\{/) || line.match(/^:root\{/);
    if (m && !cur) { cur = m[1] || 'light'; out[cur] = out[cur] || new Set(); depth = 0; }
    if (cur) {
      for (const t of line.match(/--[\w-]+(?=\s*:)/g) || []) out[cur].add(t);
      depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
      if (depth <= 0) cur = null;
    }
  }
  return out;
}

/** 取每个 [data-accent] 变体块内的令牌集合（单行规则；配对纪律与主题块同源） */
function accentTokens() {
  const out = {};
  for (const line of CSS.split('\n')) {
    const m = line.match(/^:root\[data-accent="(\w+)"\]\{/);
    if (m) out[m[1]] = new Set(line.match(/--[\w-]+(?=\s*:)/g) || []);
  }
  return out;
}

const TOK = themeTokens();
const ACC = accentTokens();
const THEMES = Object.keys(TOK);
const PAIRS = [
  ['--accent', ['--on-accent', '--accent-soft']],
  ['--danger', ['--danger-soft', '--danger-border']],
  ['--warn', ['--warn-soft']],
  /* ok 这组以前不在表里，因为 --ok-soft 全仓压根没定义（e2e theme-matrix 的浅底对比度也因此只查三组）。
     令牌补齐后接上 ⇒ 任何主题覆盖了 --ok 却漏给浅底，静态这一层就红，不用等 e2e 渲染。 */
  ['--ok', ['--ok-soft']],
  ['--panel', ['--line', '--text', '--muted']]
];

describe("主题颜色令牌：覆盖了就要配对给全", () => {
  it("至少 10 个主题被识别到（light + 9 个 data-theme）", () => {
    expect(THEMES.length).toBeGreaterThanOrEqual(10);
  });

  it.each(THEMES)("主题 %s 的配对完整", (th) => {
    const s = TOK[th];
    const bad = [];
    for (const [a, needs] of PAIRS) {
      if (!s.has(a)) continue;                       // 没覆盖 a → 走继承，不算问题
      const miss = needs.filter(n => !s.has(n));
      if (miss.length) bad.push(a + ' 已覆盖但缺 ' + miss.join('/'));
    }
    expect(bad, th + ' 的配对缺口').toEqual([]);
  });

  it("aurora 必须显式声明 --on-accent（它覆盖了 --accent，靠继承是侥幸）", () => {
    expect(TOK['aurora'].has('--on-accent')).toBe(true);
  });

  it("accent 四变体齐备（amber/sky/celadon/rose），覆盖了 --accent 必同给 --on-accent/--accent-soft", () => {
    expect(Object.keys(ACC).sort(), '应有且仅有四条 :root[data-accent] 规则').toEqual(["amber", "celadon", "rose", "sky"]);
    for (const v of Object.keys(ACC)) {
      const s = ACC[v];
      const bad = [];
      for (const [a, needs] of PAIRS) {
        if (!s.has(a)) continue;                       // 没覆盖 a → 走继承，不算问题
        const miss = needs.filter(n => !s.has(n));
        if (miss.length) bad.push(a + ' 已覆盖但缺 ' + miss.join('/'));
      }
      expect(bad, '[data-accent="' + v + '"] 的配对缺口').toEqual([]);
    }
  });

  it("每个 accent 变体必须显式声明 --on-accent（aurora 规则同源：覆盖 --accent 靠继承是侥幸）", () => {
    for (const v of ["amber", "sky", "celadon", "rose"]) {
      expect(ACC[v] && ACC[v].has('--on-accent'), v + ' 变体缺 --on-accent').toBe(true);
    }
  });

  it("accent 四变体规则排在全部主题令牌块之后（同特异性 (0,2,0) 源序后者胜，插回 :root 区会在所有主题下失效）", () => {
    /* 行锚定（与 themeTokens/accentTokens 同源）：注入态下 src/*.js 内联进 HTML，
       纯字符串 indexOf/lastIndexOf 会命中 JS 里的选择器字面量而误判，故按行匹配真实规则头。 */
    let lastTheme = -1, firstAccent = -1;
    CSS.split('\n').forEach((ln, i) => {
      if (/^:root\[data-theme="\w+"\]\{/.test(ln)) lastTheme = i;
      if (firstAccent < 0 && /^:root\[data-accent="/.test(ln)) firstAccent = i;
    });
    expect(firstAccent, '应有 :root[data-accent] 规则').toBeGreaterThan(-1);
    expect(firstAccent, '[data-accent] 必须在最后一个 :root[data-theme] 块之后').toBeGreaterThan(lastTheme);
  });
});

describe("几何令牌：只在 :root 定义，主题无需覆盖", () => {
  it("--control-h / --label-h / --field-msg-h / --label-col-w 在 :root 里齐备", () => {
    const root = TOK['light'];
    ['--control-h', '--control-h-sm', '--label-h', '--field-msg-h', '--label-col-w'].forEach(tk => {
      expect(root.has(tk), ':root 应有 ' + tk).toBe(true);
    });
  });

  it("主题不必逐个抄几何令牌（避免「抄漏一处就错位」）—— 断言它们不从主题块里冒出来", () => {
    const themed = THEMES.filter(t => t !== 'light');
    const offenders = themed.filter(t => TOK[t].has('--label-col-w'));
    expect(offenders, '这些主题重复声明了几何令牌（没必要，且容易抄漏）').toEqual([]);
  });
});
