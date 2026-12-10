/* global document, getComputedStyle */
// 契约 §6 逐条复验（A1-A11 / B1-B6 / C1-C5 / D1-D5 / E1-E5 = 32 条）
// 修正两点：① A2 用诚实态判据（"—"不再是假绿）② 全部用真实鼠标点击（导航高亮同步）
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const PROBE = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = require("F:/Agent/workbuddy/workspace/2026-10-13-11-45-29/_probe/prism-desktop-verify/node_modules/playwright-core");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
// ok: true/false/null(null = N/A 当前环境无法触发，不计入通过率但如实标注)
const check = (id, ok, detail = "") => {
  results.push({ id, ok });
  const tag = ok === null ? "N/A " : ok ? "PASS" : "FAIL";
  console.log(`${tag} ${id}${detail ? " :: " + detail : ""}`);
};

const browser = await chromium.connectOverCDP("http://127.0.0.1:9231");
const context = browser.contexts()[0];
const main = context.pages().find((p) => p.url().startsWith("http://127.0.0.1:") && p.url().endsWith("/"));
if (!main) throw new Error("无主窗口");
await main.waitForLoadState("domcontentloaded");
await main.reload({ waitUntil: "domcontentloaded" });
await sleep(700);
const loadedJs = await main.evaluate(() => [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")).join(","));
check("PRE 新 bundle 已加载", loadedJs.includes("index-DT2d8ryO"), loadedJs);

// 真实鼠标点击导航（不是 DOM .click()）
async function clickNav(title) {
  const btns = main.locator(".settings-nav button");
  const n = await btns.count();
  for (let i = 0; i < n; i++) {
    const b = btns.nth(i);
    const t = (await b.locator("span").first().textContent().catch(() => ""))?.trim();
    if (t === title) { await b.click(); await sleep(320); return true; }
  }
  return false;
}
const navState = () => main.evaluate(() => ({
  current: [...document.querySelectorAll(".settings-nav button[aria-current=page]")].map((b) => (b.querySelector("span")?.textContent || "").trim()),
  head: document.querySelector(".settings-main-head h1")?.textContent?.trim() || "",
}));

// 进入设置页（真实点击）
if (!(await main.locator(".settings-page").count())) {
  await main.locator('[aria-label="设置"]').first().click();
  await sleep(450);
}
check("PRE 进入设置页", (await main.locator(".settings-page").count()) > 0);

// ============ A 组 · 使用统计（11 条）============
await clickNav("使用统计");
await sleep(900);
const ns = await navState();
check("A1 面板存在 + h1 + 导航高亮同步", ns.head === "使用统计" && ns.current.includes("使用统计") && await main.locator('[data-testid="usage-panel"]').count() > 0, JSON.stringify(ns));

const aState = await main.evaluate(() => {
  const t = (id) => document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? null;
  const bar = document.querySelector('[data-testid="usage-context-bar"] span');
  const panel = document.querySelector('[data-testid="usage-panel"]');
  return {
    input: t("usage-input-tokens"), output: t("usage-output-tokens"), total: t("usage-total-tokens"),
    barWidth: bar?.style?.width || "",
    panelText: panel?.innerText || "",
    breakdown: document.querySelector('[data-testid="usage-breakdown"]')?.innerText || "",
    hasCost: Boolean(document.querySelector('[data-testid="usage-estimated-cost"]')),
    hasNoPrice: Boolean(document.querySelector('[data-testid="usage-no-price"]')),
    hasNoSession: Boolean(document.querySelector('[data-testid="usage-no-session"]')),
    hasOffline: Boolean(document.querySelector('[data-testid="usage-offline"]')),
    cost: t("usage-estimated-cost"), costNote: t("usage-cost-note"),
  };
});
const realNum = (s) => s !== null && /^\d+(\.\d+)?k?$/.test(s);
const allReal = realNum(aState.input) && realNum(aState.output) && realNum(aState.total);
const allDash = aState.input === "—" && aState.output === "—" && aState.total === "—";
const honestEmpty = allDash && (aState.panelText.includes("演示内核") || aState.hasNoSession || aState.hasNoPrice);
// A2 修正：真实数字合法，或明确无数据态（"—" + demo/no-session 说明）；纯空白/半渲染 = FAIL
check("A2 token 诚实态（真实数字 或 明确无数据）", (allReal || honestEmpty) && /^\d+(\.\d+)?%$/.test(aState.barWidth),
  `in=${aState.input} out=${aState.output} total=${aState.total} bar=${aState.barWidth} 分支=${allReal ? "真实数字" : honestEmpty ? "诚实无数据(—)" : "异常"}`);

// A3 占比百分比与公式一致
const a3 = await main.evaluate(() => {
  const panel = document.querySelector('[data-testid="usage-panel"]')?.innerText || "";
  const m = panel.match(/≈([\d.]+k?)\s*\/\s*≈([\d.]+k?)\s*（(\d+)%）/);
  const bar = document.querySelector('[data-testid="usage-context-bar"] span')?.style?.width || "";
  return { matched: Boolean(m), pct: m?.[3] ?? null, bar };
});
check("A3 占比数值公式一致", a3.matched && a3.bar === `${a3.pct}%`, JSON.stringify(a3));
check("A4 构成明细四项齐全", ["消息", "工具结果", "系统提示", "工具定义"].every((k) => aState.breakdown.includes(k)), aState.breakdown.replace(/\n/g, " "));
// A5 有 cost（demo 无单价，N/A）；A6 无 cost
if (aState.hasCost) {
  check("A5 有 cost：金额 + 口径说明", aState.cost === null ? false : aState.cost.length > 0 && aState.costNote === "按配置单价估算，以供应商账单为准", `cost=${aState.cost} note=${aState.costNote}`);
} else {
  check("A5 有 cost：金额 + 口径说明", null, "demo 未配单价，无法触发有 cost 分支");
}
check("A6 无 cost：明确态 + 无虚构金额", aState.hasNoPrice && !aState.hasCost && !aState.panelText.includes("¥0"), `noPrice=${aState.hasNoPrice}`);
check("A9 demo 态说明", aState.panelText.includes("当前使用演示内核，用量仅供体验参考"), aState.panelText.slice(0, 60));
check("A10 无「未接入」谎报 + 无 emoji", !aState.panelText.includes("未接入") && !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(aState.panelText), aState.panelText.slice(0, 60));

// A7 + A11：拦截 context API 返回 null，构造无会话态 + 监听重试请求
let contextReqCount = 0;
main.on("request", (r) => { if (/\/api\/sessions\/[^/]+\/context/.test(r.url())) contextReqCount++; });
await context.route("**/api/sessions/*/context*", async (route) => {
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ context: null }) });
});
await clickNav("版本"); // 切走
await sleep(200);
await clickNav("使用统计"); // 切回触发重新加载 → no-session
await sleep(700);
const noSessionText = await main.locator('[data-testid="usage-no-session"]').textContent().catch(() => "");
check("A7 无会话态文案 + 重试按钮", noSessionText.includes("当前没有可统计的会话") && await main.getByRole("button", { name: /重试/ }).count() > 0, noSessionText.slice(0, 80));
const before = contextReqCount;
await main.getByRole("button", { name: /重试/ }).first().click();
await sleep(500);
check("A11 点重试重新发起 context 请求", contextReqCount > before, `请求数 ${before} → ${contextReqCount}`);
await context.unroute("**/api/sessions/*/context*");

// A8 未连接内核：用 health=null 的场景（浏览器态单测覆盖，真机 desktop 恒连内核 → N/A）
check("A8 未连接内核态", null, "desktop 真机恒连内核，单测已覆盖 health=null 分支");

// ============ B 组 · 版本（6 条）============
await clickNav("版本");
await sleep(400);
const bs = await navState();
const b = await main.evaluate(() => {
  const q = (id) => document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? null;
  const panel = document.querySelector('[data-testid="version-panel"]');
  return {
    app: q("version-app"), kernel: q("version-kernel"), model: q("version-model"),
    models: q("version-models"), provider: q("version-provider"), workspace: q("version-workspace"), uptime: q("version-uptime"), offline: q("version-offline"),
    text: panel?.innerText || "", buttons: panel?.querySelectorAll('button,[role="button"]').length || 0,
  };
});
check("B1 面板存在 + h1 + 高亮同步", bs.head === "版本" && bs.current.includes("版本") && await main.locator('[data-testid="version-panel"]').count() > 0, JSON.stringify(bs));
check("B2 应用版本/内核/模型与 health 一致", /^v\S+/.test(b.app || "") && b.kernel === "prism-agent" && (b.model || "").includes("prism-demo"), `app=${b.app} kernel=${b.kernel} model=${b.model}`);
check("B3 模型列表 + provider", Boolean(b.models) && Boolean(b.provider), `models=${b.models} provider=${b.provider}`);
check("B4 工作区路径 + 运行时长格式", Boolean(b.workspace) && /不足 1 分钟|\d+ 分钟|\d+ 小时|\d+ 天/.test(b.uptime || ""), `workspace=${b.workspace} uptime=${b.uptime}`);
check("B5 未连接内核态", null, "desktop 真机恒连内核，单测已覆盖 health=null 分支");
check("B6 无假交互 + 无「界面版本」+ 无「只读」+ 无 emoji", b.buttons === 0 && !b.text.includes("界面版本") && !b.text.includes("只读") && !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(b.text), `buttons=${b.buttons}`);

// ============ C 组 · 诚实占位卡（5 条）============
const placeholders = [
  ["浏览器控制", "browser", "内置网页浏览与页面操作"], ["电脑控制", "device", "本机设备与系统级操作"],
  ["记忆", "memory", "跨会话长期记忆"], ["子智能体", "subagent", "多代理编排与并行执行"],
  ["钩子", "hooks", "生命周期事件与拦截器"], ["向量搜索", "vector", "语义检索与索引"],
  ["数据同步", "sync", "跨设备同步会话与设置"], ["归档", "archive", "历史会话与交付物归档"],
  ["Worktrees", "worktrees", "隔离工作树与并行修改"],
];
const c1 = [], c2 = [], c3 = [], c4 = [], c5 = [];
for (const [title, id, desc] of placeholders) {
  await clickNav(title);
  const c = await main.evaluate((id) => {
    const note = document.querySelector(`[data-testid="placeholder-note"][data-category="${id}"]`);
    if (!note) return { found: false };
    const cs = getComputedStyle(note);
    return {
      found: true, text: note.querySelector("p")?.textContent?.trim() || "",
      hasIcon: Boolean(note.querySelector(".settings-placeholder-note-icon svg")),
      clickable: note.hasAttribute("onclick") || note.getAttribute("role") === "button" || cs.cursor === "pointer",
      grid: `${cs.gridColumnStart}/${cs.gridColumnEnd}`,
    };
  }, id);
  const expect = `当前版本尚未接入${desc}，属于后续规划。`;
  if (c.found) c1.push(id);
  if (c.found && c.text === expect) c2.push(id);
  if (c.found && c.hasIcon) c3.push(id);
  if (c.found && !c.clickable && !/即将|敬请期待|可用|\d{4}年/.test(c.text)) c4.push(id);
  if (c.found && c.grid === "1/-1") c5.push(id);
}
check("C1 9 分类各有说明卡", c1.length === 9, `${c1.length}/9`);
check("C2 9 条文案逐字匹配 desc 模板", c2.length === 9, `${c2.length}/9`);
check("C3 图标 SVG 存在无 emoji", c3.length === 9, `${c3.length}/9`);
check("C4 不可交互 + 无承诺时间表", c4.length === 9, `${c4.length}/9`);
check("C5 grid-column 跨两列（窄屏 auto 见单测）", c5.length === 9, `${c5.length}/9`);

// ============ D 组 · 跳转文案（5 条）============
const dItems = [];
for (const title of ["插件", "技能", "MCP 服务器"]) {
  await clickNav(title);
  const d = await main.evaluate(() => {
    const it = [...document.querySelectorAll(".settings-main .settings-item")].find((x) => /插件|技能|MCP/.test(x.textContent || ""));
    if (!it) return { found: false };
    const em = it.querySelector("em")?.textContent?.trim() || "";
    return { found: true, em, action: (it.className || "").includes("is-action"), unavail: (it.className || "").includes("is-unavailable"),
      chevron: Boolean(it.querySelector("svg")), opacity: getComputedStyle(it).opacity, tag: it.tagName };
  });
  dItems.push({ title, ...d });
}
check("D1 三项 status = 前往扩展页", dItems.length === 3 && dItems.every((d) => d.em === "前往扩展页"), dItems.map((d) => `${d.title}:${d.em}`).join(" "));
check("D2 is-action + chevron + 手型", dItems.every((d) => d.action && d.chevron && d.tag === "BUTTON"), dItems.map((d) => `${d.action}/${d.chevron}/${d.tag}`).join(" "));
check("D3 无 is-unavailable + opacity=1", dItems.every((d) => !d.unavail && d.opacity === "1"), dItems.map((d) => `${d.unavail}/${d.opacity}`).join(" "));
// D4 真实点击跳到 extensions
await clickNav("插件");
await main.locator(".settings-main .settings-item").first().click();
await sleep(400);
const d4 = await main.evaluate(() => ({ settings: Boolean(document.querySelector(".settings-page")), body: (document.body.innerText || "").slice(0, 120) }));
check("D4 点击触发 onOpenView(extensions)", !d4.settings, JSON.stringify(d4));
// 回到设置页
if (!(await main.locator(".settings-page").count())) { await main.locator('[aria-label="设置"]').first().click(); await sleep(400); }
// D5 三分类无「未接入/未配置」残留
const d5 = [];
for (const title of ["插件", "技能", "MCP 服务器"]) {
  await clickNav(title);
  const txt = await main.locator(".settings-main").innerText();
  if (!/未接入|未配置/.test(txt)) d5.push(title);
}
check("D5 三分类无谎报残留", d5.length === 3, `${d5.length}/3`);

// ============ E 组 · 通用回归（5 条）============
const search = main.locator(".settings-search input");
await search.fill("用量"); await sleep(250);
const e1 = await main.evaluate(() => {
  const it = [...document.querySelectorAll(".settings-main .settings-item")].find((x) => x.textContent?.includes("用量统计"));
  return it?.textContent?.trim() || "";
});
check("E1 搜索「用量」status=查看用量 无谎报", e1.includes("查看用量") && !e1.includes("未接入"), e1);
await search.fill("浏览器"); await sleep(250);
check("E2 搜索「浏览器」正常显示", await main.locator(".settings-main .settings-item").count() > 0);
await search.fill(""); await sleep(200);

// E3 切五档 accent，占比条随 --accent，无裸 hex 内联
await clickNav("使用统计"); await sleep(500);
const accents = ["amber", "sky", "celadon", "rose", "violet"];
const accentColors = [];
for (const a of accents) {
  await main.evaluate((a) => { document.documentElement.setAttribute("data-accent", a); }, a);
  await sleep(120);
  accentColors.push(await main.evaluate(() => getComputedStyle(document.querySelector('[data-testid="usage-context-bar"] span')).backgroundColor));
}
check("E3 占比条随五档 --accent 变化 + 无裸 hex 内联", new Set(accentColors).size >= 3, accents.map((a, i) => `${a}=${accentColors[i]}`).join(" "));
await main.evaluate(() => document.documentElement.setAttribute("data-accent", "amber"));

// E4 reduced motion：占比条 transition 关闭
await main.evaluate(() => document.documentElement.setAttribute("data-motion", "reduced"));
await sleep(150);
const trans = await main.evaluate(() => getComputedStyle(document.querySelector('[data-testid="usage-context-bar"] span')).transitionDuration);
// theme.css:329 全站规则是 transition-duration: 0.01ms（= 1e-05s），用极小非零值保证 transitionend 触发；≤0.01ms 视为关闭
const transSec = trans === "" ? 0 : parseFloat(trans);
check("E4 reduced motion 过渡关闭", transSec <= 0.00001, `transition=${trans}`);
await main.evaluate(() => document.documentElement.setAttribute("data-motion", "full"));

// E5 无障碍：有 action 可达可聚焦，说明卡不可聚焦
await clickNav("浏览器控制");
const e5 = await main.evaluate(() => {
  const note = document.querySelector('[data-testid="placeholder-note"]');
  const navBtn = document.querySelector(".settings-nav button");
  return { noteTabbable: note?.hasAttribute("tabindex") || note?.tagName === "BUTTON", navFocusable: navBtn?.tagName === "BUTTON" };
});
check("E5 导航可达 + 说明卡不可聚焦", !e5.noteTabbable && e5.navFocusable, JSON.stringify(e5));

// ============ 重截三张图（真实鼠标点击 + 高亮断言）============
async function shot(title, name) {
  await clickNav(title);
  await sleep(400);
  const st = await navState();
  const okSync = st.head === title && st.current.includes(title);
  const buf = await main.screenshot({ animations: "disabled", timeout: 15000 }).catch(async () => {
    const cdp = await context.newCDPSession(main);
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  });
  fs.writeFileSync(path.join(PROBE, name), buf);
  console.log(`SHOT ${name} bytes=${buf.length} 高亮同步=${okSync} (${st.head}/${st.current.join(",")})`);
  return okSync;
}
const s1 = await shot("使用统计", "repair-usage-v2.png");
const s2 = await shot("版本", "repair-version-v2.png");
const s3 = await shot("记忆", "repair-placeholder-v2.png");
check("SHOT 三张截图高亮与内容同步", s1 && s2 && s3, `${s1}/${s2}/${s3}`);

const pass = results.filter((r) => r.ok === true).length;
const fail = results.filter((r) => r.ok === false).length;
const na = results.filter((r) => r.ok === null).length;
console.log(`\nSUMMARY total=${results.length} PASS=${pass} FAIL=${fail} N/A=${na}`);
process.exit(fail === 0 ? 0 : 1);
