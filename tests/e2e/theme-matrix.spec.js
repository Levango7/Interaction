/**
 * theme-matrix.spec.js —— 11 套主题的**渲染层**守护
 * ----------------------------------------------------------------------------
 * 为什么单独做这一层（与既有的 5 个 vitest 主题测试的关系）：
 *   `theme-registration.test.js` / `theme-token-pairing.test.js` 等都是**静态文本分析** ——
 *   它们检查「令牌定义了没 / 配对全不全」。这必要但不充分：
 *   **令牌全都齐、配对全对，渲染出来照样可能看不见**（文字与背景同色、对比度过低、
 *   某个主题下控件消失）。那类缺陷只有真渲染出来量才知道。
 *
 * 本文件因此断言的是**渲染层的不变量**（不依赖像素基线，故本机与 CI 结果一致）：
 *   ① 11 套主题都能生效（data-theme 注入后 --panel 确实变化，不是"静默无效"）
 *   ② 每套主题下 关键前景/背景配对对比度 ≥ 阈值（WCAG 1.4.3 正文 4.5:1 的知识性下限）
 *   ③ 每套主题下核心 UI 真的渲染出来且可见（侧栏项 / 主内容 / 顶栏 / 按钮）
 *   ④ 每套主题下无横向溢出、关键控件尺寸未塌陷
 *
 * 阈值取法：本机用 Playwright 实测 10 套主题 × 6 组配对的真实值，取"实测最小值 - 余量"。
 *   （不照抄 WCAG 的 4.5 —— 若现状某项本就低于它，直接断言会造成基线红、
 *    掩盖真正的新回归。先用实测定基线，把"退步"抓住，比追求理想值更有用。）
 *
 * 守护策略同其它 e2e：默认跳过，E2E=1 才跑。
 */
const { test, expect } = require("./_fixture");

/* v3.7.122：核心逻辑抽到 visual-kit（跨项目复用），本文件只保留项目特定配置与断言 */
const { CONTRAST_INJECT, ABS_FLOOR, TOLERANCE, applyTheme, readTokens, readPairs, checkOverflow, dumpReport } = require("./visual-kit/index.js");
/* v3.7.123：场景清单不再本文件写死 —— 原先 theme-matrix / viewport(:314) / viewport(:373)
   三处各写一份且互不一致（viewport 两处各漏一个场景）。统一消费 helpers/scene-list.cjs，
   清单漂移由 scene-contract.spec.js 与运行时 ORDER 对账兜住。 */
const { ALL_SCENES } = require("./helpers/scene-list.cjs");

const APP_URL = "./agent-workbench.html";

/* 10 套主题：light 是默认态（无 data-theme 属性），其余 9 套走属性。
   口径来源（2026-09-27 复核）：CSS 里 `[data-theme="…"]` 去重 9 个 + light 默认态 = 10；
   PRESET_THEMES（src/ui-ge-theme.js，v3.7.63 拆块前在 ui-global-events.js）同为 10 条。
   此前注释与 describe 标题写「11 套」，与数组和实际 CSS 都不符 —— 已按实况更正。 */
const THEMES = ["light", "dark", "sepia", "elegant", "aurora", "matrix", "forest", "ocean", "mist", "ink"];

/* 关键前景/背景令牌配对（项目特定） */
const CONTRAST_PAIRS = {
  "text/panel": ["--text", "--panel"],
  "text/bg": ["--text", "--bg"],
  "muted/panel": ["--muted", "--panel"],
  "on-accent/accent": ["--on-accent", "--accent"],
  "danger/panel": ["--danger", "--panel"],
  "accent/panel": ["--accent", "--panel"]
};

/** 取当前主题下的配对对比度 + 单令牌值（panel/bg/text 单独取，供主题生效断言） */
async function readTheme(page) {
  const pairs = await readPairs(page, CONTRAST_PAIRS);
  const single = await readTokens(page, ["--panel", "--bg", "--text"]);
  return { panel: single["--panel"], bg: single["--bg"], text: single["--text"], pairs };
}

test.describe("10 套主题渲染层不变量", () => {
  test.beforeAll(() => {
    test.skip(!process.env.E2E, "set E2E=1 to run");
  });

  test.beforeEach(async ({ page }) => {
    page.on("dialog", async (d) => { try { await d.accept(); } catch (e) { /* ignore */ } });
    await page.goto(APP_URL);
    await page.waitForSelector("#main", { state: "attached", timeout: 15_000 });
    await page.evaluate(CONTRAST_INJECT);
  });

  test("每套主题都真正生效（令牌随主题变化，不是静默无效）", async ({ page }) => {
    const seen = {};
    for (const th of THEMES) {
      await applyTheme(page, th);
      const r = await readTheme(page);
      seen[th] = r.panel;
      /* --panel 必须有值（令牌缺失会让整个主题静默退化） */
      expect(r.panel, "主题 " + th + " 的 --panel 为空").not.toBe("");
      expect(r.text, "主题 " + th + " 的 --text 为空").not.toBe("");
    }
    /* 至少要有若干套主题的 --panel 互不相同 —— 全相同说明 data-theme 选择器没起效 */
    const uniq = new Set(Object.values(seen));
    expect(uniq.size, THEMES.length + " 套主题只渲染出 " + uniq.size + " 种 --panel，主题选择器疑似失效").toBeGreaterThanOrEqual(5);
  });

  test("每套主题的关键配对对比度不低于实测基线", async ({ page }) => {
    /* 基线 = 2026-09-24 本机实测值（Playwright + chromium，见文末表）。
       判定口径：**实测值 ≥ 基线 × 0.9** —— 即允许 10% 抖动，但退步超过一成就红。
       这样既不会因"理想值 4.5"造成既有基线红，又能精确抓住"某次改主题把字改淡了"。
       ⚠️ 调基线必须在提交信息里说明原因，不要为了变绿而下调。 */
    const BASELINE = {
      /* v3.7.52 更新：场景色令牌化 + 弱色阶提档 + -text 系列落地后的实测值。
         其中 muted/panel 与 on-accent/accent 两类整体上台阶（例：forest muted 2.61→4.64、
         mist muted 2.82→4.63、dark on-accent 2.82→4.68、sepia on-accent 2.54→4.61），
         基线随之上调，避免"已经修好了又慢慢退回去"却不报警。 */
      light:  { "text/panel": 18.88, "text/bg": 14.34, "muted/panel": 6.19, "on-accent/accent": 5.23, "danger/panel": 4.56, "accent/panel": 5.23 },
      dark:   { "text/panel": 12.47, "text/bg": 15.22, "muted/panel": 5.28, "on-accent/accent": 4.68, "danger/panel": 5.02, "accent/panel": 4.95 },
      sepia:  { "text/panel": 7.94,  "text/bg": 7.52,  "muted/panel": 5.39, "on-accent/accent": 4.61, "danger/panel": 4.88, "accent/panel": 2.28 },
      elegant:{ "text/panel": 13.00, "text/bg": 10.90, "muted/panel": 5.49, "on-accent/accent": 4.66, "danger/panel": 6.29, "accent/panel": 4.02 },
      aurora: { "text/panel": 17.70, "text/bg": 15.42, "muted/panel": 6.76, "on-accent/accent": 5.58, "danger/panel": 4.56, "accent/panel": 5.58 },
      matrix: { "text/panel": 13.34, "text/bg": 14.30, "muted/panel": 6.71, "on-accent/accent": 11.04, "danger/panel": 4.77, "accent/panel": 10.30 },
      forest: { "text/panel": 5.61,  "text/bg": 8.58,  "muted/panel": 4.64, "on-accent/accent": 10.12, "danger/panel": 4.75, "accent/panel": 3.89 },
      ocean:  { "text/panel": 14.17, "text/bg": 11.42, "muted/panel": 6.33, "on-accent/accent": 8.75, "danger/panel": 5.66, "accent/panel": 8.25 },
      mist:   { "text/panel": 4.80,  "text/bg": 7.36,  "muted/panel": 4.63, "on-accent/accent": 7.88, "danger/panel": 4.68, "accent/panel": 3.08 },
      ink:    { "text/panel": 14.80, "text/bg": 15.79, "muted/panel": 6.08, "on-accent/accent": 8.73, "danger/panel": 5.42, "accent/panel": 8.81 }
    };
    /* 绝对硬底线：任何主题、任何配对都不得低于此值（低于就完全读不清了） */
    const ABS_FLOOR = 1.5;
    const TOLERANCE = 0.9;

    const report = [];
    for (const th of THEMES) {
      await applyTheme(page, th);
      const r = await readTheme(page);
      const base = BASELINE[th];
      expect(base, "基线表缺少主题 " + th + "（新增主题时需同步补基线）").toBeTruthy();
      for (const k in base) {
        const v = r.pairs[k];
        expect(v, "主题 " + th + " 缺少配对 " + k).toBeTruthy();
        if (v.c === null) continue;   /* 非 hex/rgb 表示法（如 color-mix 未解析）跳过，不误报 */

        const floor = Math.max(ABS_FLOOR, base[k] * TOLERANCE);
        const line = th + " · " + k + " = " + v.c.toFixed(2) +
          "（基线 " + base[k] + "，下限 " + floor.toFixed(2) + "）";
        report.push(line);
        expect(v.c, "对比度退步：" + line + "  [" + v.fg + " / " + v.bg + "]").toBeGreaterThanOrEqual(floor);
      }
    }
    /* 把实测值落盘 —— 便于人工复核与将来调基线 */
    dumpReport(report);
  });

  /* v3.7.52 硬断言：场景色与 -text 系列令牌
     ------------------------------------------------------------------
     背景：模板原先直接内联 SCENARIOS[].color 的裸 hex，11 套主题下场景标签/页头图标不随主题变化 ——
     mist 下标签文字与自身底色亮度相同（对比度 1.0，完全不可见）、forest 1.2:1；
     而 accent/danger/warn/ok 直接当小字色时在浅底上也只有 4.0 左右。
     修复后：--sc-<场景> 每套主题各有一份达标值，-text 系列专供「色当字」的场景。
     这条断言把它们钉死在 4.5（新增主题 / 改配色漏配一处即红）。 */
  test("场景色与 -text 系列令牌每套主题都达标（≥4.5）", async ({ page }) => {
    /* ALL_SCENES = 7 内置 + finance（预置插件场景，令牌无条件存在，故一并钉住） */
    const SCENES = ALL_SCENES;
    const SEM = ["accent", "danger", "warn", "ok"];
    const fails = [];
    for (const th of THEMES) {
      await applyTheme(page, th);
      const rows = await page.evaluate(({ SCENES, SEM }) => {
        const cs = getComputedStyle(document.documentElement);
        const g = (k) => cs.getPropertyValue(k).trim();
        const panel = g("--panel");
        const out = [];
        for (const s of SCENES) out.push({ name: "--sc-" + s, fg: g("--sc-" + s), bg: panel });
        for (const k of SEM) out.push({ name: "--" + k + "-text/panel", fg: g("--" + k + "-text"), bg: panel });
        /* -text 的实际落点多半是各自的 -soft 浅底（徽章），一并钉住。
           四组统一走 SEM 同一份清单：此前 --ok-soft 全仓未定义，这里被写成只有三组的硬编码，
           ok 语义色因此长期没有「浅底配对」的守护（--ok-soft 补齐后接上，漏配一处即红）。 */
        for (const k of SEM) out.push({ name: "--" + k + "-text/" + k + "-soft", fg: g("--" + k + "-text"), bg: g("--" + k + "-soft") });
        out.push({ name: "--danger/panel", fg: g("--danger"), bg: g("--panel") });
        return out.map((x) => Object.assign(x, { c: window.__vk.contrast(x.fg, x.bg) }));
      }, { SCENES, SEM });
      for (const r of rows) {
        if (r.c === null) { fails.push(th + " " + r.name + " 无法解析（" + r.fg + "）"); continue; }
        if (r.c < 4.5) fails.push(th + " " + r.name + " = " + r.c.toFixed(2) + "（" + r.fg + " on " + r.bg + "）");
      }
    }
    expect(fails, "以下令牌对比度低于 4.5:1：\n" + fails.join("\n")).toEqual([]);
  });

  test("danger 背景组件使用 panel 前景，按下态不压暗对比度", async ({ page }) => {
    const specs = [
      { name: "toolbar badge", selector: '[data-probe="toolbar-badge"]', html: '<span class="tbtn"><span class="badge" data-probe="toolbar-badge">!</span></span>' },
      { name: "overview badge", selector: '[data-probe="overview-badge"]', html: '<span class="ov4-badge" data-probe="overview-badge">!</span>' },
      { name: "chat stop", selector: '[data-probe="chat-stop"]', html: '<button class="chat-send-btn" data-mode="stop" data-probe="chat-stop"> stop </button>', active: true },
      { name: "danger button", selector: '[data-probe="danger-button"]', html: '<button class="btn-danger" data-probe="danger-button">Danger</button>', active: true },
      { name: "error toast", selector: '[data-probe="error-toast"]', html: '<div class="toast error" data-probe="error-toast">Error</div>' },
      { name: "P0 badge", selector: '[data-probe="p0-badge"]', html: '<div class="share-meta-val"><span class="pri P0" data-probe="p0-badge">P0</span></div>' },
      { name: "alarm stop", selector: '[data-probe="alarm-stop"]', html: '<div class="alarm-item"><div class="ai-act"><button class="stop" data-probe="alarm-stop">Stop</button></div></div>' },
      { name: "pet close", selector: '[data-probe="pet-close"]', html: '<div class="pet"><button class="pet-close" data-probe="pet-close">×</button></div>' },
      { name: "add danger", selector: '[data-probe="add-danger"]', html: '<button class="addbtn danger" data-probe="add-danger">Add</button>', active: true },
      { name: "add danger token", selector: '[data-probe="add-danger-token"]', html: '<button class="addbtn" data-sc="danger" data-probe="add-danger-token">Add</button>', active: true },
      { name: "add danger muted token", selector: '[data-probe="add-danger-muted-token"]', html: '<button class="addbtn" data-sc="danger-muted" data-probe="add-danger-muted-token">Add</button>', active: true },
      { name: "fallback clear", selector: '[data-probe="fallback-clear"]', html: '<button class="mini" id="fallbackBtnClear" data-probe="fallback-clear" style="background:var(--danger);color:var(--panel)">Clear</button>', active: true }
    ];
    await page.evaluate((items) => {
      const host = document.createElement("div");
      host.id = "dangerContrastProbe";
      host.style.cssText = "position:fixed;left:8px;top:8px;z-index:2147483647;display:flex;gap:8px;align-items:center;padding:8px;background:var(--panel);--transition-fast:0s";
      host.innerHTML = items.map((x) => x.html).join("") + '<span data-probe-tokens style="color:var(--panel);background:var(--danger)">tokens</span>';
      document.body.appendChild(host);
    }, specs);

    for (const th of THEMES) {
      await applyTheme(page, th);
      const tokens = await page.locator('[data-probe-tokens]').evaluate((el) => {
        const cs = getComputedStyle(el);
        return { color: cs.color, background: cs.backgroundColor };
      });
      for (const spec of specs) {
        const loc = page.locator("#dangerContrastProbe " + spec.selector);
        const style = await loc.evaluate((el) => {
          const cs = getComputedStyle(el);
          return { color: cs.color, background: cs.backgroundColor };
        });
        expect(style.color, th + " " + spec.name + " 前景不是 --panel").toBe(tokens.color);
        expect(style.background, th + " " + spec.name + " 背景不是 --danger").toBe(tokens.background);
        const contrast = await page.evaluate((pair) => window.__vk.contrast(pair.color, pair.background), style);
        expect(contrast, th + " " + spec.name + " 对比度 " + contrast).toBeGreaterThanOrEqual(4.5);
      }

      for (const spec of specs.filter((x) => x.active)) {
        const loc = page.locator("#dangerContrastProbe " + spec.selector);
        await loc.hover();
        await page.mouse.down();
        try {
          await expect.poll(() => loc.evaluate((el) => getComputedStyle(el).filter), th + " " + spec.name + " 按下态仍在压暗").toBe("none");
          const style = await loc.evaluate((el) => {
            const cs = getComputedStyle(el);
            return { color: cs.color, background: cs.backgroundColor };
          });
          const contrast = await page.evaluate((pair) => window.__vk.contrast(pair.color, pair.background), style);
          expect(contrast, th + " " + spec.name + " 按下态对比度 " + contrast).toBeGreaterThanOrEqual(4.5);
        } finally {
          await page.mouse.up();
        }
      }

      const attach = page.locator('[data-probe="attach-close"]');
      await page.evaluate(() => {
        const host = document.getElementById("dangerContrastProbe");
        host.insertAdjacentHTML("beforeend", '<span class="attach-chip"><button class="attach-chip-x" data-probe="attach-close">×</button></span>');
      });
      await attach.hover();
      const attachStyle = await attach.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { color: cs.color, background: cs.backgroundColor };
      });
      expect(attachStyle.color, th + " attachment close 前景不是 --panel").toBe(tokens.color);
      expect(attachStyle.background, th + " attachment close 悬停背景不是 --danger").toBe(tokens.background);
      const attachContrast = await page.evaluate((pair) => window.__vk.contrast(pair.color, pair.background), attachStyle);
      expect(attachContrast, th + " attachment close 悬停对比度 " + attachContrast).toBeGreaterThanOrEqual(4.5);
      await attach.evaluate((el) => el.remove());
      await page.mouse.move(0, 0);
    }
  });

  /* 单独一条：低对比度**清单**（不失败，只记录）
     实测发现若干主题的 accent/panel 低于 WCAG 正文 4.5:1，
     属既有设计取舍（暖色主色 + 白底天然偏低）。这里把它们**列出来**供设计侧决策，
     不用断言卡死 —— 否则要么基线红、要么被迫把阈值降到无意义。 */
  test("低对比度清单（仅记录，不阻断）", async ({ page }) => {
    const WCAG_BODY = 4.5;
    const low = [];
    for (const th of THEMES) {
      await applyTheme(page, th);
      const r = await readTheme(page);
      for (const k in r.pairs) {
        const v = r.pairs[k];
        if (v.c !== null && v.c < WCAG_BODY) {
          low.push(th + " · " + k + " = " + v.c.toFixed(2) + "  [" + v.fg + " / " + v.bg + "]");
        }
      }
    }
    console.log("[theme-matrix] 低于 WCAG 正文 4.5:1 的配对（设计侧参考）：\n" + low.join("\n"));
    /* 只记录，不断言 —— 见上注释 */
    expect(Array.isArray(low)).toBe(true);
  });

  test("每套主题下核心 UI 都真实可见且未溢出", async ({ page }) => {
    for (const th of THEMES) {
      await applyTheme(page, th);

      /* ① 无横向溢出 */
      const overflow = await checkOverflow(page);
      expect(overflow, "主题 " + th + " 出现横向溢出 " + overflow + "px").toBeLessThanOrEqual(0);

      /* ② 顶栏 / 侧栏 / 主内容都存在且可见 */
      await expect(page.locator(".topbar"), "主题 " + th + "：顶栏不可见").toBeVisible();
      await expect(page.locator("#side"), "主题 " + th + "：侧栏不可见").toBeVisible();
      await expect(page.locator("#main"), "主题 " + th + "：主内容不可见").toBeVisible();

      /* ③ 侧栏首项可见且高度未塌陷（防"某主题下控件消失/变条"） */
      const nav = page.locator("#side .nav-item").first();
      if (await nav.count()) {
        await expect(nav, "主题 " + th + "：侧栏首项不可见").toBeVisible();
        const box = await nav.boundingBox();
        expect(box, "主题 " + th + "：侧栏首项无尺寸").toBeTruthy();
        expect(box.height, "主题 " + th + "：侧栏项高度塌陷 " + box.height + "px").toBeGreaterThanOrEqual(28);
      }

      /* ④ 顶栏高度未漂移（2026-11-16 topbar 退役：整行 .topbar 已内联进 .menubar，
         高度判据改钉顶栏载体 .menubar——宽屏 32px、矮于原独立行 65px，但仍是「有高度、不塌陷」） */
      const menubar = await page.locator(".menubar").boundingBox();
      expect(menubar.height, "主题 " + th + "：顶栏 menubar 高度异常 " + menubar.height + "px").toBeGreaterThan(28);
      expect(menubar.height, "主题 " + th + "：顶栏 menubar 高度异常 " + menubar.height + "px").toBeLessThan(96);
    }
  });

  /* accent 变体必须压过**真实自定义主题入口**写到 <html> 的 inline 令牌。
     不手工模拟 inline：先播种 custom_themes，再调 setTheme(id) 走 _applyTokenOverride；
     静态用例只能看到 !important 文本，这条在真实 Chromium 里量三件套的最终颜色与
     inline 优先级（必须 normal，不能自身带 !important，否则同一 importance 带里 inline 反压）。 */
  test("accent 变体压过真实自定义主题 inline 令牌（三件套）", async ({ page }) => {
    const r = await page.evaluate(() => {
      const el = document.documentElement;
      const THEMES_KEY = "wb_agent_custom_themes";
      const THEME_KEY = "wb_agent_theme";
      const oldThemes = localStorage.getItem(THEMES_KEY);
      const oldTheme = localStorage.getItem(THEME_KEY);
      const themes = JSON.parse(oldThemes || "{}");
      themes.__prism_review = { tokens: {
        "--accent": "#123456", "--on-accent": "#111111", "--accent-soft": "rgba(1,2,3,.5)"
      } };
      localStorage.setItem(THEMES_KEY, JSON.stringify(themes));
      setTheme("__prism_review");
      el.style.transition = "none";
      el.style.color = "var(--accent)";
      el.style.backgroundColor = "var(--on-accent)";
      el.style.border = "1px solid var(--accent-soft)";
      const read = () => ({
        accent: getComputedStyle(el).color,
        on: getComputedStyle(el).backgroundColor,
        soft: getComputedStyle(el).borderTopColor,
      });
      const inlinePriority = el.style.getPropertyPriority("--accent");
      const custom = read();
      el.setAttribute("data-accent", "amber");
      const variant = read();
      el.removeAttribute("data-accent");
      const restored = read();
      const customAttr = el.getAttribute("data-theme-custom");
      /* 还原本用例改动的存储与 html 内联值；页面本用例独占，仍按卫生纪律清理 */
      if (oldThemes === null) localStorage.removeItem(THEMES_KEY); else localStorage.setItem(THEMES_KEY, oldThemes);
      if (oldTheme === null) localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, oldTheme);
      el.removeAttribute("data-theme-custom");
      ["--accent", "--on-accent", "--accent-soft"].forEach((p) => el.style.removeProperty(p));
      ["color", "background-color", "border", "transition"].forEach((p) => el.style.removeProperty(p));
      return { inlinePriority, customAttr, custom, variant, restored };
    });
    expect(r.customAttr, "必须真的走 setTheme 的自定义主题分支").toBe("__prism_review");
    expect(r.inlinePriority, "真实自定义主题写入应为 inline normal，不能带 !important").toBe("");
    expect(r.custom, "自定义主题三件套基线").toEqual({
      accent: "rgb(18, 52, 86)", on: "rgb(17, 17, 17)", soft: "rgba(1, 2, 3, 0.5)"
    });
    expect(r.variant, "amber 变体应同时压过 inline 三件套").toEqual({
      accent: "rgb(234, 166, 62)", on: "rgb(58, 46, 10)", soft: "rgba(234, 166, 62, 0.14)"
    });
    expect(r.restored, "移除变体后应恢复自定义主题三件套").toEqual(r.custom);
  });
});
